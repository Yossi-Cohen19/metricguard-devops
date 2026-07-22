// dek-repair clears a licenses row whose jwt_token_enc was sealed under key
// material that no longer exists, so the fail-closed migration-044 startup gate
// can boot again.
//
// Why a purpose-built binary instead of a psql session. The remediation ruled
// by D-24 (2026-07-22) is a direct SQL write against a launch-critical table,
// performed outside the admin API because the admin API is served by the very
// process the bad row prevents from starting. A hand-typed UPDATE is
// unreviewable, unrepeatable, and — most importantly — cannot check the one
// thing that makes the write safe. This binary can:
//
//   - It REFUSES to clear a row that still decrypts. The clear is authorized by
//     a proof, taken at the instant of the write under the same DEK the API
//     pod holds, that the ciphertext is unopenable and therefore that no
//     recoverable plaintext is being destroyed. An operator's belief that a row
//     is orphaned is not sufficient; the ciphertext's own behaviour is.
//   - It clears jwt_token_enc and jwt_jti TOGETHER. cmd/server and pending
//     migration 045 both encode `(jwt_token_enc IS NULL) = (jwt_jti IS NULL)`;
//     clearing one column alone converts a boot failure into a permanently
//     unclosable migration. Both-NULL is exactly the state the application's own
//     /license/refresh path already produces when it meets a decrypt failure at
//     request time, so this restores a state the system knows how to leave.
//   - It records the access-reduction gap. Removing ciphertext for a row with no
//     persisted JTI means the predecessor token can never be named in a
//     revocation tombstone. Migration 044 created license_revocation_gaps for
//     precisely that situation; the writer at
//     internal/handler/license_revocation_storage.go records it in-band, and
//     an out-of-band repair that skipped it would leave a quieter hole than the
//     in-band path it is standing in for.
//   - It emits a machine-readable before/after record with ciphertext DIGESTS
//     (never ciphertext), so the mutation is auditable after the fact.
//
// Everything happens in ONE transaction holding the same
// `LOCK TABLE licenses IN SHARE ROW EXCLUSIVE MODE` that backfillLicenseJWTJTIs
// takes, so a racing writer cannot interleave. Any failed invariant rolls the
// whole thing back.
//
// Exit codes: 0 = repaired (or already clean under -dry-run); 1 = refused, an
// invariant did not hold and nothing was written; 2 = could not run.
package main

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/metricguard/api/internal/crypto"
	"github.com/metricguard/api/internal/handler"
)

const (
	exitRepaired = 0
	exitRefused  = 1
	exitCannot   = 2
)

// gapOperation labels this repair in license_revocation_gaps.operation. It must
// satisfy the table's `^[a-z][a-z0-9_]{0,63}$` CHECK.
const gapOperation = "operator_dek_orphan_clear"

// gapReason mirrors the constant the in-band writer uses
// (internal/handler/license_revocation_storage.go), because the situation is
// identical: ciphertext existed, no persisted JTI, so no tombstone can name the
// predecessor token.
const gapReason = "missing_persisted_jti"

type rowState struct {
	OrgID                   string `json:"org_id"`
	Tier                    string `json:"tier"`
	CiphertextPresent       bool   `json:"ciphertext_present"`
	CiphertextSHA256        string `json:"ciphertext_sha256,omitempty"`
	CiphertextBytes         int    `json:"ciphertext_bytes,omitempty"`
	EnvelopeVer             int    `json:"envelope_version,omitempty"`
	DEKID                   string `json:"dek_id,omitempty"`
	JTIPresent              bool   `json:"jwt_jti_present"`
	JWTExpiresAtUTC         string `json:"jwt_expires_at_utc,omitempty"`
	LastRotatedAtUTC        string `json:"last_rotated_at_utc,omitempty"`
	UpdatedAtUTC            string `json:"updated_at_utc,omitempty"`
	DecryptsUnderCurrentDEK bool   `json:"decrypts_under_current_dek"`
}

type record struct {
	GeneratedAtUTC string `json:"generated_at_utc"`
	Ruling         string `json:"ruling"`
	Operator       string `json:"operator"`
	Environment    string `json:"environment"`
	DBHost         string `json:"db_host"`
	CurrentDEKID   string `json:"current_dek_id"`
	DryRun         bool   `json:"dry_run"`

	Before rowState `json:"before"`
	After  rowState `json:"after"`

	LicensesRowsAffected   int64  `json:"licenses_rows_affected"`
	GapRowRecorded         bool   `json:"revocation_gap_row_recorded"`
	GapOperation           string `json:"revocation_gap_operation,omitempty"`
	GapReasonCode          string `json:"revocation_gap_reason_code,omitempty"`
	PairInconsistentBefore int64  `json:"pair_inconsistent_before"`
	PairInconsistentAfter  int64  `json:"pair_inconsistent_after"`

	Committed bool `json:"committed"`
}

func main() {
	var (
		org        = flag.String("org", "", "org_id of the licenses row to clear (required)")
		expectHost = flag.String("expect-db-host", "", "substring the resolved DB host MUST contain (required; the interlock against pointing this at the wrong environment)")
		operator   = flag.String("operator", "", "who is running this, recorded in the evidence record (required)")
		ruling     = flag.String("ruling", "D-24", "decision reference recorded in the evidence record")
		envName    = flag.String("env", envOr("MG_PREFLIGHT_ENV", "unknown"), "environment label recorded in the evidence record")
		confirm    = flag.Bool("confirm", false, "actually write; without it the tool performs every check and rolls back")
		jsonOut    = flag.String("json", "", "write the machine-readable evidence record to this path")
		timeout    = flag.Duration("timeout", 2*time.Minute, "overall deadline")
	)
	flag.Parse()

	if err := run(*org, *expectHost, *operator, *ruling, *envName, *confirm, *jsonOut, *timeout); err != nil {
		var refusal *refused
		if errors.As(err, &refusal) {
			fmt.Fprintf(os.Stderr, "\nREFUSED — %s\nNothing was written; the transaction was rolled back.\n", refusal.why)
			os.Exit(exitRefused)
		}
		fmt.Fprintf(os.Stderr, "dek-repair could not run: %v\n", err)
		os.Exit(exitCannot)
	}
	os.Exit(exitRepaired)
}

type refused struct{ why string }

func (r *refused) Error() string { return r.why }

func envOr(k, def string) string {
	if v := strings.TrimSpace(os.Getenv(k)); v != "" {
		return v
	}
	return def
}

// dsn mirrors cmd/dek-preflight so the repair runs against exactly the database
// the preflight reported on, using the same in-cluster secret wiring.
func dsn() (string, string, error) {
	if v := strings.TrimSpace(os.Getenv("MG_PREFLIGHT_DSN")); v != "" {
		host := "(from MG_PREFLIGHT_DSN)"
		if u, err := url.Parse(v); err == nil && u.Host != "" {
			host = u.Hostname()
		}
		return v, host, nil
	}
	host := os.Getenv("MG_DB_HOST")
	port := envOr("MG_DB_PORT", "5432")
	user := os.Getenv("MG_DB_USER")
	pass := os.Getenv("MG_DB_PASSWORD")
	name := os.Getenv("MG_DB_NAME")
	ssl := envOr("MG_DB_SSLMODE", "require")
	if host == "" || user == "" || name == "" {
		return "", "", errors.New("no MG_PREFLIGHT_DSN and MG_DB_HOST/MG_DB_USER/MG_DB_NAME are not all set")
	}
	return fmt.Sprintf("postgres://%s:%s@%s:%s/%s?sslmode=%s",
		user, url.QueryEscape(pass), host, port, name, ssl), host, nil
}

func buildCrypto() (*crypto.Crypto, string, error) {
	dekID := envOr("MG_CRYPTO_DEK_ID", "v1")
	raw := strings.TrimSpace(os.Getenv("MG_CRYPTO_DEK"))
	if raw == "" {
		return nil, "", errors.New("MG_CRYPTO_DEK is empty — the repair must prove undecryptability under the SAME data key the API pod will use")
	}
	key, err := base64.StdEncoding.DecodeString(raw)
	if err != nil {
		return nil, "", fmt.Errorf("MG_CRYPTO_DEK is not valid base64: %w", err)
	}
	c, err := crypto.New(map[string][]byte{dekID: key}, dekID)
	if err != nil {
		return nil, "", err
	}
	return c, dekID, nil
}

func run(org, expectHost, operator, ruling, envName string, confirm bool, jsonPath string, timeout time.Duration) error {
	if strings.TrimSpace(org) == "" {
		return errors.New("-org is required")
	}
	if strings.TrimSpace(expectHost) == "" {
		return errors.New("-expect-db-host is required: name the database you believe you are repairing")
	}
	if strings.TrimSpace(operator) == "" {
		return errors.New("-operator is required: the evidence record must say who ran this")
	}

	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()

	connStr, host, err := dsn()
	if err != nil {
		return err
	}
	// Environment interlock. Checked before a connection is opened.
	if !strings.Contains(host, expectHost) {
		return fmt.Errorf("refusing to touch %q: it does not contain the expected host substring %q", host, expectHost)
	}
	cr, dekID, err := buildCrypto()
	if err != nil {
		return err
	}

	cfg, err := pgxpool.ParseConfig(connStr)
	if err != nil {
		return fmt.Errorf("parse DSN: %w", err)
	}
	cfg.MaxConns = 2
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return fmt.Errorf("connect: %w", err)
	}
	defer pool.Close()

	rec := record{
		GeneratedAtUTC: time.Now().UTC().Format(time.RFC3339),
		Ruling:         ruling,
		Operator:       operator,
		Environment:    envName,
		DBHost:         host,
		CurrentDEKID:   dekID,
		DryRun:         !confirm,
		GapOperation:   gapOperation,
		GapReasonCode:  gapReason,
	}

	tx, err := pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin: %w", err)
	}
	// Rollback is the default outcome. Only an explicit Commit below changes it,
	// and a rollback after a successful commit is a documented no-op.
	defer tx.Rollback(ctx)

	if err := repairInTx(ctx, tx, cr, org, &rec); err != nil {
		return err
	}

	if confirm {
		if err := tx.Commit(ctx); err != nil {
			return fmt.Errorf("commit: %w", err)
		}
		rec.Committed = true
	}

	return emit(&rec, jsonPath)
}

// repairInTx holds every check and the write itself, so the decision logic can
// be exercised against a real transaction in tests without a pool, a DSN, or a
// commit. Whether the transaction is committed is deliberately NOT its business
// — the caller owns that, which is what makes a dry run a genuine rehearsal of
// this exact code path rather than a separate one.
func repairInTx(ctx context.Context, tx pgx.Tx, cr *crypto.Crypto, org string, rec *record) error {
	// A crash-looping API deployment takes this same lock on every boot attempt,
	// so the repair can find it held. Bounding the wait turns that into a clean,
	// retryable refusal instead of a transaction parked on the table.
	if _, err := tx.Exec(ctx, `SET LOCAL lock_timeout = '15s'`); err != nil {
		return fmt.Errorf("set lock_timeout: %w", err)
	}
	if _, err := tx.Exec(ctx, `SET LOCAL statement_timeout = '30s'`); err != nil {
		return fmt.Errorf("set statement_timeout: %w", err)
	}

	// Same lock the startup backfill takes, so no writer can interleave between
	// the undecryptability proof and the clear that proof authorizes. Holding it
	// for the whole read-verify-write-verify sequence is what makes draining the
	// old writers a convenience rather than a correctness precondition.
	if _, err := tx.Exec(ctx, `LOCK TABLE licenses IN SHARE ROW EXCLUSIVE MODE`); err != nil {
		return fmt.Errorf("lock licenses (a booting API pod may hold it; retry): %w", err)
	}

	// Refuse if the pair invariant is already closed: past that point migration
	// 045's trigger requires ciphertext and identity to change together and a
	// bare clear is no longer the supported operation.
	var pairClosed bool
	if err := tx.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM pg_constraint
			WHERE conname = 'licenses_jwt_identity_pair'
			  AND conrelid = 'public.licenses'::regclass
			  AND convalidated
		)`).Scan(&pairClosed); err != nil {
		return fmt.Errorf("probe identity-pair closure: %w", err)
	}
	if pairClosed {
		return &refused{why: "migration 045 is validated — the ciphertext/JTI rotation trigger governs this table; re-issue through the admin API instead of clearing"}
	}

	if err := tx.QueryRow(ctx, `
		SELECT COUNT(*) FROM licenses
		WHERE (jwt_token_enc IS NULL) <> (jwt_jti IS NULL)`,
	).Scan(&rec.PairInconsistentBefore); err != nil {
		return fmt.Errorf("count inconsistent pairs (before): %w", err)
	}

	before, enc, err := readRow(ctx, tx, cr, org)
	if err != nil {
		return err
	}
	rec.Before = before

	if !before.CiphertextPresent {
		return &refused{why: fmt.Sprintf("org %s already has NULL jwt_token_enc — there is nothing to clear", org)}
	}
	// THE authorization check.
	if before.DecryptsUnderCurrentDEK {
		return &refused{why: fmt.Sprintf(
			"org %s DECRYPTS under the current DEK — its plaintext is recoverable and clearing it would destroy live data", org)}
	}

	tag, err := tx.Exec(ctx, `
		UPDATE licenses
		SET jwt_token_enc = NULL, jwt_jti = NULL
		WHERE org_id = $1 AND jwt_token_enc = $2`, org, enc)
	if err != nil {
		return fmt.Errorf("clear orphaned ciphertext: %w", err)
	}
	rec.LicensesRowsAffected = tag.RowsAffected()
	if rec.LicensesRowsAffected != 1 {
		return &refused{why: fmt.Sprintf(
			"UPDATE matched %d row(s), expected exactly 1", rec.LicensesRowsAffected)}
	}

	// The access-reduction gap. Only meaningful when there was no persisted
	// identity to tombstone — which is the whole reason this row was orphaned.
	if !before.JTIPresent {
		gapTag, err := tx.Exec(ctx, `
			INSERT INTO license_revocation_gaps (org_id, operation, reason_code)
			VALUES ($1, $2, $3)
			ON CONFLICT (org_id, operation, reason_code) DO UPDATE
			SET last_seen_at = NOW(),
			    occurrence_count = license_revocation_gaps.occurrence_count + 1,
			    resolved_at = NULL,
			    resolution = NULL`,
			org, gapOperation, gapReason)
		if err != nil {
			return fmt.Errorf("record license revocation gap: %w", err)
		}
		if gapTag.RowsAffected() != 1 {
			return &refused{why: "revocation gap insert affected an unexpected row count"}
		}
		rec.GapRowRecorded = true
	}

	after, _, err := readRow(ctx, tx, cr, org)
	if err != nil {
		return err
	}
	rec.After = after
	if after.CiphertextPresent || after.JTIPresent {
		return &refused{why: "post-clear read still shows ciphertext or a persisted JTI"}
	}

	if err := tx.QueryRow(ctx, `
		SELECT COUNT(*) FROM licenses
		WHERE (jwt_token_enc IS NULL) <> (jwt_jti IS NULL)`,
	).Scan(&rec.PairInconsistentAfter); err != nil {
		return fmt.Errorf("count inconsistent pairs (after): %w", err)
	}
	if rec.PairInconsistentAfter >= rec.PairInconsistentBefore {
		return &refused{why: fmt.Sprintf(
			"pair inconsistency did not improve (%d -> %d)", rec.PairInconsistentBefore, rec.PairInconsistentAfter)}
	}

	return nil
}

// readRow returns the non-secret state of one licenses row plus its raw
// ciphertext for the guarded UPDATE predicate. The ciphertext is returned for
// use as a compare-and-set token only; it is never emitted.
func readRow(ctx context.Context, tx pgx.Tx, cr *crypto.Crypto, org string) (rowState, []byte, error) {
	var (
		st          rowState
		tier        string
		enc         []byte
		jti         *string
		expiresAt   *time.Time
		lastRotated *time.Time
		updatedAt   *time.Time
	)
	err := tx.QueryRow(ctx, `
		SELECT tier, jwt_token_enc, jwt_jti, jwt_expires_at, last_rotated_at, updated_at
		FROM licenses WHERE org_id = $1`, org,
	).Scan(&tier, &enc, &jti, &expiresAt, &lastRotated, &updatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return st, nil, &refused{why: fmt.Sprintf("no licenses row for org %s", org)}
	}
	if err != nil {
		return st, nil, fmt.Errorf("read licenses row: %w", err)
	}

	st.OrgID = org
	st.Tier = tier
	st.JTIPresent = jti != nil && *jti != ""
	st.CiphertextPresent = len(enc) > 0
	if expiresAt != nil {
		st.JWTExpiresAtUTC = expiresAt.UTC().Format(time.RFC3339)
	}
	if lastRotated != nil {
		st.LastRotatedAtUTC = lastRotated.UTC().Format(time.RFC3339)
	}
	if updatedAt != nil {
		st.UpdatedAtUTC = updatedAt.UTC().Format(time.RFC3339)
	}
	if !st.CiphertextPresent {
		return st, nil, nil
	}

	// A digest, not the bytes: enough to prove which ciphertext was destroyed
	// and to detect a substitution between capture and write, while remaining
	// safe to commit to the evidence tree.
	sum := sha256.Sum256(enc)
	st.CiphertextSHA256 = hex.EncodeToString(sum[:])

	var meta struct {
		V     int    `json:"v"`
		DEKID string `json:"dek_id"`
		CT    string `json:"ct"`
	}
	if json.Unmarshal(enc, &meta) == nil {
		st.EnvelopeVer, st.DEKID = meta.V, meta.DEKID
		if ct, decErr := base64.StdEncoding.DecodeString(meta.CT); decErr == nil {
			st.CiphertextBytes = len(ct)
		}
	}
	_, decErr := cr.Decrypt(enc, handler.LabelJWT)
	st.DecryptsUnderCurrentDEK = decErr == nil

	return st, enc, nil
}

func emit(rec *record, jsonPath string) error {
	blob, err := json.MarshalIndent(rec, "", "  ")
	if err != nil {
		return err
	}
	if jsonPath != "" {
		if err := os.WriteFile(jsonPath, append(blob, '\n'), 0o600); err != nil {
			return fmt.Errorf("write record: %w", err)
		}
	}
	fmt.Println(string(blob))

	w := os.Stderr
	fmt.Fprintf(w, "\n=== orphaned-ciphertext repair — %s (%s) ===\n", rec.Environment, rec.DBHost)
	fmt.Fprintf(w, "ruling / operator    : %s / %s\n", rec.Ruling, rec.Operator)
	fmt.Fprintf(w, "org                  : %s (tier %s)\n", rec.Before.OrgID, rec.Before.Tier)
	fmt.Fprintf(w, "ciphertext before    : %d bytes, sha256 %s\n", rec.Before.CiphertextBytes, rec.Before.CiphertextSHA256)
	fmt.Fprintf(w, "                       envelope v%d, dek_id %s, decrypts=%t\n",
		rec.Before.EnvelopeVer, rec.Before.DEKID, rec.Before.DecryptsUnderCurrentDEK)
	fmt.Fprintf(w, "jwt expired at       : %s\n", rec.Before.JWTExpiresAtUTC)
	fmt.Fprintf(w, "rows affected        : %d\n", rec.LicensesRowsAffected)
	fmt.Fprintf(w, "after                : ciphertext=%t jti=%t\n", rec.After.CiphertextPresent, rec.After.JTIPresent)
	fmt.Fprintf(w, "pair inconsistencies : %d -> %d\n", rec.PairInconsistentBefore, rec.PairInconsistentAfter)
	fmt.Fprintf(w, "revocation gap row   : recorded=%t (%s / %s)\n", rec.GapRowRecorded, rec.GapOperation, rec.GapReasonCode)
	if rec.Committed {
		fmt.Fprintf(w, "\nCOMMITTED.\n")
	} else {
		fmt.Fprintf(w, "\nDRY RUN — every check above passed and the transaction was ROLLED BACK.\nRe-run with -confirm to apply.\n")
	}
	return nil
}
