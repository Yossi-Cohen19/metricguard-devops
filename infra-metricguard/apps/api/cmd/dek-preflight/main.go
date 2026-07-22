// dek-preflight is the mandatory READ-ONLY pre-deploy gate for the fail-closed
// license-JWT identity backfill introduced by migration 044 and
// cmd/server/secrets.go:backfillLicenseJWTJTIs.
//
// Why it exists. That backfill runs synchronously before the HTTP listener and
// `os.Exit(1)`s outside dev if ANY licenses row's jwt_token_enc fails to
// decrypt or verify (cmd/server/main.go, "secrets backfill failed — refusing to
// serve with half-migrated secrets at rest"). By the time pods report that, the
// API is already down: staging took a full outage on 2026-07-22 because one
// pre-existing row could not be decrypted under the current DEK. The failure is
// a property of DATA AT REST, so it is knowable before the deploy — but only if
// something actually attempts the decryption. This binary is that something.
//
// It deliberately reuses internal/crypto and internal/license rather than
// reimplementing the envelope or the verifier, so a preflight PASS cannot drift
// away from what the startup gate will do with the same rows.
//
// Safety properties, in priority order:
//
//  1. ZERO WRITES. Enforcement is Postgres session/transaction read-only on
//     whatever credentials the tool is handed — normally the API's own: the pool
//     forces `default_transaction_read_only = on` on every connection and every
//     statement runs inside an explicit pgx.ReadOnly transaction. That is a
//     server-side refusal, not a grant check. The tool additionally needs no
//     write grant of any kind, so pointing MG_PREFLIGHT_DSN at a read-only role
//     is supported and adds a third, independent layer.
//  2. NO SECRET EGRESS. Decrypted JWTs, ciphertext, and key material never reach
//     stdout, stderr, or the exit status. Per row the report carries the org id,
//     a pass/fail status, a failure class, and non-secret envelope metadata
//     (format version, dek_id, ciphertext byte length).
//  3. FAIL CLOSED. Any error the startup gate would treat as fatal makes this
//     binary exit non-zero, so it can gate a deploy from CI or a Helm hook.
//
// Exit codes: 0 = the startup gate would pass; 1 = it would fail closed
// (DO NOT DEPLOY); 2 = the preflight itself could not run (misconfiguration).
package main

import (
	"context"
	"encoding/base64"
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
	"github.com/metricguard/api/internal/license"
)

const (
	exitGateWouldPass = 0
	exitGateWouldFail = 1
	exitCannotRun     = 2
)

// Failure classes. These distinguish the remediation paths: a key mismatch
// needs the row re-issued or the predecessor key recovered, a mislabeled
// envelope is a code-path bug, and a malformed envelope is corruption.
const (
	classOK             = "ok"
	classNotEnvelope    = "not_an_envelope"
	classUnsupportedVer = "unsupported_envelope_version"
	classUnknownDEKID   = "unknown_dek_id"
	classAADMislabeled  = "aad_mislabeled"
	classKeyMismatch    = "key_mismatch_or_corrupt"
	classVerifyFailed   = "decrypts_but_jwt_verify_failed"
	classJTIWouldRebind = "ok_jti_would_be_rebound"
	classVerifySkipped  = "decrypts_verify_skipped_no_signer"
)

// envelopeMeta mirrors the non-secret header fields of the on-disk envelope
// written by internal/crypto. Only the format version and key id are read; the
// nonce and ciphertext are deliberately not surfaced.
type envelopeMeta struct {
	V     int    `json:"v"`
	DEKID string `json:"dek_id"`
	Nonce string `json:"nonce"`
	CT    string `json:"ct"`
}

type rowReport struct {
	OrgID        string `json:"org_id"`
	Status       string `json:"status"` // "pass" | "fail"
	Class        string `json:"class"`
	EnvelopeVer  int    `json:"envelope_version,omitempty"`
	DEKID        string `json:"dek_id,omitempty"`
	CTBytes      int    `json:"ciphertext_bytes,omitempty"`
	HasStoredJTI bool   `json:"has_stored_jti"`
	// Detail is a sanitized error class description. It never contains
	// plaintext, ciphertext, or key material.
	Detail string `json:"detail,omitempty"`
}

// intCfgReport names one integration_configs row that cannot be opened under
// the current DEK. org id and provider are ownership routing information, not
// secrets; the encrypted config payload itself is never read out.
type intCfgReport struct {
	OrgID     string `json:"org_id"`
	Provider  string `json:"provider"`
	Enabled   bool   `json:"enabled"`
	UpdatedAt string `json:"updated_at_utc"`
	Class     string `json:"class"`
	CTBytes   int    `json:"ciphertext_bytes,omitempty"`
}

type report struct {
	GeneratedAtUTC string `json:"generated_at_utc"`
	Environment    string `json:"environment"`
	DBHost         string `json:"db_host"`
	CurrentDEKID   string `json:"current_dek_id"`
	SignerLoaded   bool   `json:"signer_loaded"`

	// SchemaInitialized is false on a database that has never been migrated —
	// a legitimate fresh install, which the preflight passes rather than blocks.
	SchemaInitialized bool `json:"schema_initialized"`

	IdentityPairClosed bool `json:"identity_pair_constraint_validated"`
	// JTIColumnPresent is false before migration 044 is applied — the normal
	// state of the environment this preflight is meant to protect, since the
	// point is to run BEFORE the deploy that carries 044 and the gate.
	JTIColumnPresent bool `json:"jwt_jti_column_present"`

	PlaintextColumns struct {
		LicensesKey            bool  `json:"licenses_key_present"`
		LicensesJWTToken       bool  `json:"licenses_jwt_token_present"`
		IntegrationConfigsCfg  bool  `json:"integration_configs_config_present"`
		RemainingPlaintextJWTs int64 `json:"remaining_plaintext_jwts"`
	} `json:"plaintext_columns"`

	TotalLicenses      int64 `json:"total_licenses"`
	RowsWithCiphertext int64 `json:"rows_with_ciphertext"`
	RowsPassed         int   `json:"rows_passed"`
	RowsFailed         int   `json:"rows_failed"`
	RowsWouldRebindJTI int   `json:"rows_would_rebind_jti"`
	PairInconsistent   int64 `json:"pair_inconsistent_count"`

	// Advisory only — integration_configs.config_enc is not decrypted by the
	// startup gate, so an orphaned row here degrades LCFL/integrations
	// silently at runtime instead of failing the boot. Silent is the problem:
	// the failing rows are enumerated so the affected owners are knowable
	// rather than rediscovered when an integration mysteriously does nothing.
	IntegrationConfigsChecked int            `json:"integration_configs_checked"`
	IntegrationConfigsFailed  int            `json:"integration_configs_failed"`
	IntegrationConfigRows     []intCfgReport `json:"integration_config_failures,omitempty"`

	Rows []rowReport `json:"rows"`

	GateWouldPass bool     `json:"gate_would_pass"`
	BlockingItems []string `json:"blocking_items,omitempty"`
}

func main() {
	var (
		jsonOut = flag.String("json", "", "write the machine-readable report to this path (default: stdout only)")
		envName = flag.String("env", envOr("MG_PREFLIGHT_ENV", "unknown"), "environment label recorded in the report")
		timeout = flag.Duration("timeout", 2*time.Minute, "overall preflight deadline")
	)
	flag.Parse()

	if err := run(*jsonOut, *envName, *timeout); err != nil {
		var gateErr *gateFailure
		if errors.As(err, &gateErr) {
			fmt.Fprintf(os.Stderr, "\nPREFLIGHT FAIL — the startup gate WOULD fail closed. DO NOT DEPLOY.\n")
			os.Exit(exitGateWouldFail)
		}
		fmt.Fprintf(os.Stderr, "preflight could not run: %v\n", err)
		os.Exit(exitCannotRun)
	}
	os.Exit(exitGateWouldPass)
}

// gateFailure marks "the preflight ran fine and the answer is no".
type gateFailure struct{ n int }

func (g *gateFailure) Error() string {
	return fmt.Sprintf("%d blocking item(s)", g.n)
}

func envOr(k, def string) string {
	if v := strings.TrimSpace(os.Getenv(k)); v != "" {
		return v
	}
	return def
}

// dsn resolves the connection string. MG_PREFLIGHT_DSN wins so the tool can be
// pointed at a read-only role without touching the server's own DB env vars;
// otherwise it falls back to the same MG_DB_* variables internal/config reads,
// which is what makes it runnable unchanged inside an API pod.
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
		return nil, "", errors.New("MG_CRYPTO_DEK is empty — the preflight must use the SAME data key the API pod will use; an ephemeral key would prove nothing")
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

func run(jsonPath, envName string, timeout time.Duration) error {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()

	connStr, host, err := dsn()
	if err != nil {
		return err
	}
	cr, dekID, err := buildCrypto()
	if err != nil {
		return err
	}

	// The signer is what turns "decrypts" into "the gate accepts it": the
	// backfill also fails closed when VerifyStoredLicenseJWT rejects a
	// decrypted token. Without it the preflight is strictly weaker, and says so.
	var signer *license.Signer
	if pem := strings.TrimSpace(os.Getenv("MG_JWT_PRIVATE_KEY_PEM")); pem != "" {
		signer, err = license.LoadSignerFromPEM([]byte(pem))
		if err != nil {
			return fmt.Errorf("MG_JWT_PRIVATE_KEY_PEM did not load: %w", err)
		}
	}

	cfg, err := pgxpool.ParseConfig(connStr)
	if err != nil {
		return fmt.Errorf("parse DSN: %w", err)
	}
	cfg.MaxConns = 2
	// Read-only guarantee #1: every connection in this pool refuses writes at
	// the session level, independent of the role's grants.
	cfg.AfterConnect = func(ctx context.Context, c *pgx.Conn) error {
		_, err := c.Exec(ctx, "SET default_transaction_read_only = on")
		return err
	}
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return fmt.Errorf("connect: %w", err)
	}
	defer pool.Close()

	// Read-only guarantee #2: an explicit read-only transaction wrapping every
	// statement the preflight issues.
	tx, err := pool.BeginTx(ctx, pgx.TxOptions{AccessMode: pgx.ReadOnly})
	if err != nil {
		return fmt.Errorf("begin read-only tx: %w", err)
	}
	defer tx.Rollback(ctx)

	rep := report{
		GeneratedAtUTC: time.Now().UTC().Format(time.RFC3339),
		Environment:    envName,
		DBHost:         host,
		CurrentDEKID:   dekID,
		SignerLoaded:   signer != nil,
	}

	if err := collect(ctx, tx, cr, signer, &rep); err != nil {
		return err
	}

	rep.GateWouldPass = len(rep.BlockingItems) == 0
	if err := emit(&rep, jsonPath); err != nil {
		return err
	}
	if !rep.GateWouldPass {
		return &gateFailure{n: len(rep.BlockingItems)}
	}
	return nil
}

func collect(
	ctx context.Context,
	tx pgx.Tx,
	cr *crypto.Crypto,
	signer *license.Signer,
	rep *report,
) error {
	// A database that has never been migrated has no licenses table, so it holds
	// no encrypted rows and nothing can conflict with the DEK the new release
	// will run under. Answer that honestly and pass, rather than erroring into
	// exit 2 and blocking a legitimate first install. This lives here, not in
	// the Helm template, because the template is rendered both by `helm upgrade`
	// and by ArgoCD's `helm template` — and only the binary sees the truth.
	if err := tx.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM information_schema.tables
			WHERE table_schema='public' AND table_name='licenses'
		)`).Scan(&rep.SchemaInitialized); err != nil {
		return fmt.Errorf("probe licenses table: %w", err)
	}
	if !rep.SchemaInitialized {
		return nil
	}

	// Mirror of backfillLicenseJWTJTIs' closure probe. Once 045 is validated the
	// gate stops decrypting historical tokens entirely and only checks the pair
	// invariant — the preflight must model the same branch.
	if err := tx.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM pg_constraint
			WHERE conname = 'licenses_jwt_identity_pair'
			  AND conrelid = 'public.licenses'::regclass
			  AND convalidated
		)`).Scan(&rep.IdentityPairClosed); err != nil {
		return fmt.Errorf("probe identity-pair closure: %w", err)
	}

	for _, probe := range []struct {
		table, column string
		dst           *bool
	}{
		{"licenses", "key", &rep.PlaintextColumns.LicensesKey},
		{"licenses", "jwt_token", &rep.PlaintextColumns.LicensesJWTToken},
		{"integration_configs", "config", &rep.PlaintextColumns.IntegrationConfigsCfg},
		{"licenses", "jwt_jti", &rep.JTIColumnPresent},
	} {
		if err := tx.QueryRow(ctx, `
			SELECT EXISTS (
				SELECT 1 FROM information_schema.columns
				WHERE table_schema='public' AND table_name=$1 AND column_name=$2
			)`, probe.table, probe.column).Scan(probe.dst); err != nil {
			return fmt.Errorf("probe %s.%s: %w", probe.table, probe.column, err)
		}
	}
	if rep.PlaintextColumns.LicensesJWTToken {
		if err := tx.QueryRow(ctx,
			`SELECT COUNT(*) FROM licenses WHERE jwt_token <> ''`,
		).Scan(&rep.PlaintextColumns.RemainingPlaintextJWTs); err != nil {
			return fmt.Errorf("count plaintext jwts: %w", err)
		}
	}

	if err := tx.QueryRow(ctx,
		`SELECT COUNT(*), COUNT(jwt_token_enc) FROM licenses`,
	).Scan(&rep.TotalLicenses, &rep.RowsWithCiphertext); err != nil {
		return fmt.Errorf("count licenses: %w", err)
	}

	// The gate's own consistency count — the query whose non-zero result
	// produced the staging outage message. Before 044 the column does not
	// exist yet; every ciphertext row is then trivially "unpaired" and will be
	// paired by the very backfill this preflight is predicting, so the count is
	// not meaningful and is skipped rather than faked.
	rowQuery := `
		SELECT org_id, jwt_token_enc, ''
		FROM licenses
		WHERE jwt_token_enc IS NOT NULL
		ORDER BY org_id`
	if rep.JTIColumnPresent {
		if err := tx.QueryRow(ctx, `
			SELECT COUNT(*) FROM licenses
			WHERE (jwt_token_enc IS NULL) <> (jwt_jti IS NULL)`,
		).Scan(&rep.PairInconsistent); err != nil {
			return fmt.Errorf("count inconsistent pairs: %w", err)
		}
		rowQuery = `
			SELECT org_id, jwt_token_enc, COALESCE(jwt_jti, '')
			FROM licenses
			WHERE jwt_token_enc IS NOT NULL
			ORDER BY org_id`
	}

	rows, err := tx.Query(ctx, rowQuery)
	if err != nil {
		return fmt.Errorf("query ciphertext rows: %w", err)
	}
	type encRow struct {
		orgID string
		enc   []byte
		jti   string
	}
	var pending []encRow
	for rows.Next() {
		var r encRow
		if err := rows.Scan(&r.orgID, &r.enc, &r.jti); err != nil {
			rows.Close()
			return fmt.Errorf("scan ciphertext row: %w", err)
		}
		pending = append(pending, r)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return fmt.Errorf("iterate ciphertext rows: %w", err)
	}
	rows.Close()

	for _, r := range pending {
		rr := classifyRow(cr, signer, r.orgID, r.enc, r.jti)
		if rr.Status == "fail" {
			rep.RowsFailed++
		} else {
			rep.RowsPassed++
			if rr.Class == classJTIWouldRebind {
				rep.RowsWouldRebindJTI++
			}
		}
		rep.Rows = append(rep.Rows, rr)
	}

	if err := checkIntegrationConfigs(ctx, tx, cr, rep); err != nil {
		return err
	}

	// Blocking items = exactly what makes cmd/server exit(1).
	if rep.IdentityPairClosed {
		if rep.PairInconsistent != 0 {
			rep.BlockingItems = append(rep.BlockingItems, fmt.Sprintf(
				"closed identity invariant violated: %d inconsistent pair(s)", rep.PairInconsistent))
		}
	} else {
		if rep.RowsFailed > 0 {
			rep.BlockingItems = append(rep.BlockingItems, fmt.Sprintf(
				"%d license row(s) fail decrypt/verify under the current DEK", rep.RowsFailed))
		}
		// After a successful backfill every ciphertext row gets a JTI, so a
		// residual inconsistency can only come from rows that failed above.
		if rep.RowsFailed == 0 && rep.PairInconsistent != 0 && rep.RowsWouldRebindJTI == 0 {
			rep.BlockingItems = append(rep.BlockingItems, fmt.Sprintf(
				"%d ciphertext/JTI pair(s) inconsistent with no row able to repair them", rep.PairInconsistent))
		}
	}
	if rep.PlaintextColumns.RemainingPlaintextJWTs > 0 && signer == nil {
		rep.BlockingItems = append(rep.BlockingItems, fmt.Sprintf(
			"%d plaintext JWT(s) still require the signer-backed backfill",
			rep.PlaintextColumns.RemainingPlaintextJWTs))
	}
	if signer == nil && !rep.IdentityPairClosed {
		rep.BlockingItems = append(rep.BlockingItems,
			"MG_JWT_PRIVATE_KEY_PEM absent — the JWT-verify leg of the gate was NOT exercised; this preflight is inconclusive")
	}
	return nil
}

// classifyRow answers, for one row, the question the startup gate asks — and
// when the answer is no, which of the mutually exclusive causes it is.
func classifyRow(
	cr *crypto.Crypto,
	signer *license.Signer,
	orgID string,
	enc []byte,
	storedJTI string,
) rowReport {
	rr := rowReport{OrgID: orgID, HasStoredJTI: storedJTI != ""}

	var meta envelopeMeta
	if err := json.Unmarshal(enc, &meta); err != nil {
		rr.Status, rr.Class = "fail", classNotEnvelope
		rr.Detail = "stored bytes are not a crypto envelope"
		return rr
	}
	rr.EnvelopeVer, rr.DEKID = meta.V, meta.DEKID
	if ct, err := base64.StdEncoding.DecodeString(meta.CT); err == nil {
		rr.CTBytes = len(ct)
	}

	plaintext, err := cr.Decrypt(enc, handler.LabelJWT)
	if err != nil {
		rr.Status = "fail"
		switch {
		case strings.Contains(err.Error(), "unsupported envelope version"):
			rr.Class = classUnsupportedVer
			rr.Detail = "envelope format version is not supported by this build"
		case strings.Contains(err.Error(), "unknown dek_id"):
			rr.Class = classUnknownDEKID
			rr.Detail = "envelope names a dek_id absent from the loaded key set"
		default:
			// Distinguish a genuinely wrong key from an envelope sealed under a
			// different column label: the label is additional authenticated
			// data, so a mislabeled row fails GCM auth exactly like a wrong key
			// would. Trying the sibling label separates a code-path bug from a
			// key-lifecycle bug, and the plaintext is discarded either way.
			if _, aadErr := cr.Decrypt(enc, handler.LabelConfig); aadErr == nil {
				rr.Class = classAADMislabeled
				rr.Detail = "opens under the integration_config label — sealed with the wrong AAD"
			} else {
				rr.Class = classKeyMismatch
				rr.Detail = "GCM authentication failed under the current DEK — sealed with different key material, or corrupt"
			}
		}
		return rr
	}

	if signer == nil {
		rr.Status, rr.Class = "pass", classVerifySkipped
		rr.Detail = "decrypted; JWT signature/claims NOT checked (no signer supplied)"
		return rr
	}
	claims, err := signer.VerifyStoredLicenseJWT(string(plaintext), orgID)
	if err != nil {
		rr.Status, rr.Class = "fail", classVerifyFailed
		// Only the verifier's own sanitized message; it never echoes the token.
		rr.Detail = sanitize(err.Error())
		return rr
	}
	rr.Status = "pass"
	if claims.JTI != storedJTI {
		rr.Class = classJTIWouldRebind
		rr.Detail = "decrypts and verifies; the gate would persist/rebind its jwt_jti"
		return rr
	}
	rr.Class = classOK
	return rr
}

// sanitize keeps only the verifier's fixed message vocabulary. Every
// VerifyStoredLicenseJWT rejection is a constant string, so this is belt and
// braces against a future variant that interpolates token material.
func sanitize(msg string) string {
	if i := strings.Index(msg, "license/jwt: "); i >= 0 {
		msg = msg[i:]
	}
	if len(msg) > 120 {
		msg = msg[:120]
	}
	return msg
}

// checkIntegrationConfigs is advisory: the startup gate never decrypts
// config_enc, so an orphaned row here does not crash the API — it surfaces as
// an empty integration config at runtime. Reported so a DEK problem is
// discovered in one place rather than two.
func checkIntegrationConfigs(ctx context.Context, tx pgx.Tx, cr *crypto.Crypto, rep *report) error {
	var present bool
	if err := tx.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM information_schema.columns
			WHERE table_schema='public' AND table_name='integration_configs' AND column_name='config_enc'
		)`).Scan(&present); err != nil {
		return fmt.Errorf("probe integration_configs.config_enc: %w", err)
	}
	if !present {
		return nil
	}
	rows, err := tx.Query(ctx, `
		SELECT org_id, provider, enabled, updated_at, config_enc
		FROM integration_configs
		WHERE config_enc IS NOT NULL
		ORDER BY org_id, provider`)
	if err != nil {
		return fmt.Errorf("query integration configs: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var (
			orgID, provider string
			enabled         bool
			updatedAt       time.Time
			enc             []byte
		)
		if err := rows.Scan(&orgID, &provider, &enabled, &updatedAt, &enc); err != nil {
			return fmt.Errorf("scan integration config: %w", err)
		}
		rep.IntegrationConfigsChecked++
		if _, err := cr.Decrypt(enc, handler.LabelConfig); err != nil {
			rep.IntegrationConfigsFailed++
			rep.IntegrationConfigRows = append(rep.IntegrationConfigRows, intCfgReport{
				OrgID:     orgID,
				Provider:  provider,
				Enabled:   enabled,
				UpdatedAt: updatedAt.UTC().Format(time.RFC3339),
				Class:     classifyConfigFailure(cr, enc),
				CTBytes:   ciphertextLen(enc),
			})
		}
	}
	return rows.Err()
}

// classifyConfigFailure reuses the license-row reasoning for a config payload:
// the column label is AES-GCM additional authenticated data, so an envelope
// sealed under the sibling label fails identically to one sealed under a
// replaced key. Any decrypted plaintext is discarded without being inspected.
func classifyConfigFailure(cr *crypto.Crypto, enc []byte) string {
	var meta envelopeMeta
	if err := json.Unmarshal(enc, &meta); err != nil {
		return classNotEnvelope
	}
	if _, err := cr.Decrypt(enc, handler.LabelJWT); err == nil {
		return classAADMislabeled
	}
	return classKeyMismatch
}

// ciphertextLen reports the envelope's ciphertext size — a non-secret shape
// signal that distinguishes an empty-ish payload from a substantial one.
func ciphertextLen(enc []byte) int {
	var meta envelopeMeta
	if err := json.Unmarshal(enc, &meta); err != nil {
		return 0
	}
	ct, err := base64.StdEncoding.DecodeString(meta.CT)
	if err != nil {
		return 0
	}
	return len(ct)
}

func emit(rep *report, jsonPath string) error {
	blob, err := json.MarshalIndent(rep, "", "  ")
	if err != nil {
		return err
	}
	if jsonPath != "" {
		if err := os.WriteFile(jsonPath, append(blob, '\n'), 0o600); err != nil {
			return fmt.Errorf("write report: %w", err)
		}
	}
	fmt.Println(string(blob))

	w := os.Stderr
	fmt.Fprintf(w, "\n=== license DEK decrypt preflight — %s ===\n", rep.Environment)
	fmt.Fprintf(w, "db host              : %s\n", rep.DBHost)
	if !rep.SchemaInitialized {
		fmt.Fprintf(w, "schema               : NOT INITIALIZED — no licenses table\n")
		fmt.Fprintf(w, "\nPREFLIGHT PASS — nothing encrypted exists yet; a first install cannot\n")
		fmt.Fprintf(w, "conflict with the current DEK.\n")
		return nil
	}
	fmt.Fprintf(w, "current dek_id       : %s\n", rep.CurrentDEKID)
	fmt.Fprintf(w, "signer loaded        : %t%s\n", rep.SignerLoaded,
		map[bool]string{true: "", false: "   <-- verify leg NOT exercised"}[rep.SignerLoaded])
	fmt.Fprintf(w, "migration 044        : %s\n",
		map[bool]string{true: "applied (licenses.jwt_jti present)", false: "NOT applied — this deploy will apply it AND arm the gate"}[rep.JTIColumnPresent])
	fmt.Fprintf(w, "045 pair constraint  : %s\n",
		map[bool]string{true: "VALIDATED (gate skips decryption)", false: "not yet validated (gate decrypts every row)"}[rep.IdentityPairClosed])
	fmt.Fprintf(w, "licenses             : %d total, %d with ciphertext\n", rep.TotalLicenses, rep.RowsWithCiphertext)
	fmt.Fprintf(w, "decrypt+verify       : %d pass, %d FAIL\n", rep.RowsPassed, rep.RowsFailed)
	fmt.Fprintf(w, "would rebind jwt_jti : %d\n", rep.RowsWouldRebindJTI)
	fmt.Fprintf(w, "pair inconsistencies : %d\n", rep.PairInconsistent)
	fmt.Fprintf(w, "integration configs  : %d checked, %d undecryptable (advisory, non-gating)\n",
		rep.IntegrationConfigsChecked, rep.IntegrationConfigsFailed)
	if len(rep.IntegrationConfigRows) > 0 {
		fmt.Fprintf(w, "\nundecryptable integration configs (advisory — these fail SILENTLY at use time,\n")
		fmt.Fprintf(w, "deserializing as empty rather than erroring; owners must re-save the config):\n")
		for _, c := range rep.IntegrationConfigRows {
			fmt.Fprintf(w, "  %-40s %-8s enabled=%-5t %-22s %-26s %d ct bytes\n",
				c.OrgID, c.Provider, c.Enabled, c.UpdatedAt, c.Class, c.CTBytes)
		}
	}
	if rep.RowsFailed > 0 {
		fmt.Fprintf(w, "\nfailing rows:\n")
		for _, r := range rep.Rows {
			if r.Status == "fail" {
				fmt.Fprintf(w, "  %-40s %-26s %s\n", r.OrgID, r.Class, r.Detail)
			}
		}
	}
	for _, b := range rep.BlockingItems {
		fmt.Fprintf(w, "\nBLOCKING: %s\n", b)
	}
	if rep.GateWouldPass {
		fmt.Fprintf(w, "\nPREFLIGHT PASS — the startup gate would accept this database.\n")
	}
	return nil
}
