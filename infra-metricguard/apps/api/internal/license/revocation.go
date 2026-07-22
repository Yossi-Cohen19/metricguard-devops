package license

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"time"

	"github.com/google/uuid"
)

const (
	revocationSnapshotType              = "revocation_snapshot"
	revocationSnapshotSchema            = 1
	revocationSnapshotProductionIssuer  = "https://api.metricguard.io"
	revocationSnapshotStagingIssuer     = "https://staging-api.metricguard.io"
	revocationSnapshotDevelopmentIssuer = "http://localhost"
	revocationSnapshotAudience          = "metricguard-license-revocations"
	// Match the client's maximum connected-JWT grace. Online scans still pull
	// every time; this TTL only prevents a transient revocation-endpoint outage
	// from false-blocking an otherwise valid cached connected entitlement.
	defaultRevocationSnapshotTTL = 72 * time.Hour
)

// RevocationEntry is one retained revoked-JTI row in a signed snapshot page.
// Sequence is the database-assigned monotonic cursor; timestamps are
// intentionally excluded because equal timestamps cannot form a safe cursor.
type RevocationEntry struct {
	JTI      string `json:"jti"`
	Sequence int64  `json:"sequence"`
}

// RevocationSnapshot is the strict JWT payload published by the revocation
// endpoint. Keep this schema additive only with a schema-version bump: clients
// reject unknown or missing fields before trusting the snapshot.
type RevocationSnapshot struct {
	Type          string            `json:"type"`
	SchemaVersion int               `json:"schema_version"`
	Issuer        string            `json:"iss"`
	Audience      string            `json:"aud"`
	IssuedAt      int64             `json:"iat"`
	ExpiresAt     int64             `json:"exp"`
	SignerKeyID   string            `json:"signer_key_id"`
	FromCursor    int64             `json:"from_cursor"`
	Generation    int64             `json:"generation"`
	Cursor        int64             `json:"cursor"`
	Complete      bool              `json:"complete"`
	EntryCount    int               `json:"entry_count"`
	ContentSHA256 string            `json:"content_sha256"`
	RevokedJTIs   []RevocationEntry `json:"revoked_jtis"`
}

// revocationSnapshotContent is declared in lexicographic JSON-key order. Go's
// encoding/json preserves struct-field order, yielding the same canonical
// bytes as clients' sort_keys=True, separators=(",", ":") encoding. Entry
// fields follow the same rule.
type revocationSnapshotContent struct {
	Complete    bool              `json:"complete"`
	Cursor      int64             `json:"cursor"`
	FromCursor  int64             `json:"from_cursor"`
	Generation  int64             `json:"generation"`
	RevokedJTIs []RevocationEntry `json:"revoked_jtis"`
}

func keyIDForPublicKey(pub ed25519.PublicKey) string {
	digest := sha256.Sum256(pub)
	return hex.EncodeToString(digest[:])[:16]
}

func validRevocationJTI(jti string) bool {
	// Every license/deep-scan JWT is minted with uuid.NewString(), and every
	// revoked row is copied from one of those signature-verified JWTs. Requiring
	// the exact canonical spelling gives the wire-size proof a hard source-bound
	// input instead of permitting arbitrarily large legacy strings.
	parsed, err := uuid.Parse(jti)
	return err == nil && parsed.String() == jti
}

// ConfigureRevocationEnvironment binds signed snapshot issuance to the
// deployment's allowlisted authority. It must be called before the HTTP server
// starts. The issuer is never derived from Host, Origin, or another caller-
// controlled header, preventing a request from obtaining a signature over an
// attacker-selected authority.
func (s *Signer) ConfigureRevocationEnvironment(environment string) error {
	if s == nil {
		return errors.New("license/revocation: signer is not initialized")
	}
	switch environment {
	case "production":
		s.revocationIssuer = revocationSnapshotProductionIssuer
	case "staging":
		s.revocationIssuer = revocationSnapshotStagingIssuer
	case "dev":
		s.revocationIssuer = revocationSnapshotDevelopmentIssuer
	default:
		return fmt.Errorf("license/revocation: unsupported deployment environment %q", environment)
	}
	return nil
}

func canonicalRevocationContentSHA256(
	fromCursor, generation, cursor int64,
	complete bool,
	entries []RevocationEntry,
) (string, error) {
	canonical, err := json.Marshal(revocationSnapshotContent{
		Complete:    complete,
		Cursor:      cursor,
		FromCursor:  fromCursor,
		Generation:  generation,
		RevokedJTIs: entries,
	})
	if err != nil {
		return "", fmt.Errorf("license/revocation: marshal canonical content: %w", err)
	}
	digest := sha256.Sum256(canonical)
	return hex.EncodeToString(digest[:]), nil
}

// SignRevocationSnapshot validates, canonicalizes, hashes, and signs one
// frozen-generation revocation page with the existing license Ed25519 key.
// The caller determines page completeness from a page-size+1 database read.
func (s *Signer) SignRevocationSnapshot(
	fromCursor, generation, cursor int64,
	complete bool,
	entries []RevocationEntry,
	validFor time.Duration,
) (string, error) {
	if s == nil || len(s.priv) != ed25519.PrivateKeySize || s.keyID == "" ||
		s.revocationIssuer == "" {
		return "", errors.New("license/revocation: signer is not initialized")
	}
	if fromCursor < 0 || generation < 0 || cursor < fromCursor || cursor > generation {
		return "", errors.New("license/revocation: invalid cursor bounds")
	}
	if complete {
		if cursor != generation {
			return "", errors.New("license/revocation: complete snapshot cursor must equal generation")
		}
	} else if cursor <= fromCursor {
		return "", errors.New("license/revocation: incomplete snapshot must advance its cursor")
	}

	ordered := make([]RevocationEntry, len(entries))
	copy(ordered, entries)
	sort.Slice(ordered, func(i, j int) bool {
		if ordered[i].Sequence == ordered[j].Sequence {
			return ordered[i].JTI < ordered[j].JTI
		}
		return ordered[i].Sequence < ordered[j].Sequence
	})
	for i, entry := range ordered {
		if !validRevocationJTI(entry.JTI) || entry.Sequence <= fromCursor ||
			entry.Sequence > generation {
			return "", errors.New("license/revocation: invalid revocation entry")
		}
		if i > 0 && entry.Sequence <= ordered[i-1].Sequence {
			return "", errors.New("license/revocation: entry sequences must be unique and increasing")
		}
	}
	if !complete {
		if len(ordered) == 0 || ordered[len(ordered)-1].Sequence != cursor {
			return "", errors.New("license/revocation: incomplete cursor must name the final entry")
		}
	} else if len(ordered) > 0 && ordered[len(ordered)-1].Sequence > cursor {
		return "", errors.New("license/revocation: entry exceeds complete cursor")
	}

	contentSHA256, err := canonicalRevocationContentSHA256(
		fromCursor, generation, cursor, complete, ordered,
	)
	if err != nil {
		return "", err
	}
	if validFor <= 0 {
		validFor = defaultRevocationSnapshotTTL
	}
	now := time.Now().UTC()
	payload := RevocationSnapshot{
		Type:          revocationSnapshotType,
		SchemaVersion: revocationSnapshotSchema,
		Issuer:        s.revocationIssuer,
		Audience:      revocationSnapshotAudience,
		IssuedAt:      now.Unix(),
		ExpiresAt:     now.Add(validFor).Unix(),
		SignerKeyID:   s.keyID,
		FromCursor:    fromCursor,
		Generation:    generation,
		Cursor:        cursor,
		Complete:      complete,
		EntryCount:    len(ordered),
		ContentSHA256: contentSHA256,
		RevokedJTIs:   ordered,
	}
	return s.signPayload(payload, true)
}
