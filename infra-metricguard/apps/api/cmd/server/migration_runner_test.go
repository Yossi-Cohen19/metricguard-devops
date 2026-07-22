// Audit batch rank=33 (R934-followup infra-metricguard audit, HIGH).
//
// Unit coverage for the NO TRANSACTION marker detector. The runner itself
// is exercised in the migrate Job at deploy time (and indirectly by every
// boot of the API in dev), but the detector's contract is the part that
// matters: filename suffix `_nontx.sql` or first non-empty line equal to
// `-- metricguard:no-transaction` (case-insensitive). Anything else stays
// on the tx-wrapped path.

package main

import (
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"testing"
)

func TestIsNoTransactionMigration(t *testing.T) {
	cases := []struct {
		name string
		file string
		body string
		want bool
	}{
		{
			name: "filename suffix _nontx.sql",
			file: "025_metric_index_concurrently_nontx.sql",
			body: "CREATE INDEX CONCURRENTLY foo ON bar(baz);",
			want: true,
		},
		{
			name: "exact marker, first line",
			file: "025_create_findings_index.sql",
			body: "-- metricguard:no-transaction\nCREATE INDEX CONCURRENTLY foo ON bar(baz);",
			want: true,
		},
		{
			name: "marker case-insensitive",
			file: "025_create_findings_index.sql",
			body: "-- METRICGUARD:NO-TRANSACTION\nCREATE INDEX CONCURRENTLY foo ON bar(baz);",
			want: true,
		},
		{
			name: "marker after blank line",
			file: "025_create_findings_index.sql",
			body: "\n\n-- metricguard:no-transaction\nCREATE INDEX CONCURRENTLY foo ON bar(baz);",
			want: true,
		},
		{
			name: "normal SQL file",
			file: "024_findings_label_name.sql",
			body: "ALTER TABLE findings ADD COLUMN label_name TEXT NOT NULL DEFAULT '';",
			want: false,
		},
		{
			name: "marker buried after real SQL line",
			file: "024_findings_label_name.sql",
			body: "ALTER TABLE findings ADD COLUMN label_name TEXT NOT NULL DEFAULT '';\n-- metricguard:no-transaction\n",
			want: false,
		},
		{
			name: "comment that isn't the marker",
			file: "024_findings_label_name.sql",
			body: "-- adds findings.label_name\nALTER TABLE findings ADD COLUMN label_name TEXT NOT NULL DEFAULT '';",
			want: false,
		},
		{
			name: "empty file",
			file: "024_findings_label_name.sql",
			body: "",
			want: false,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := isNoTransactionMigration(tc.file, []byte(tc.body))
			if got != tc.want {
				t.Fatalf("isNoTransactionMigration(%q, …)=%v, want %v", tc.file, got, tc.want)
			}
		})
	}
}

func TestAppliedMigrationsDropPlaintextSecretColumns(t *testing.T) {
	paths, err := filepath.Glob("../../migrations/[0-9]*.sql")
	if err != nil {
		t.Fatalf("glob migrations: %v", err)
	}
	sort.Strings(paths)

	type columnState struct {
		present bool
		lastOp  string
	}
	state := map[string]columnState{}
	touch := func(column string, present bool, file string) {
		state[column] = columnState{present: present, lastOp: file}
	}

	licenseKeyRe := regexp.MustCompile(`(?im)^\s*key\s+TEXT\b`)
	integrationConfigRe := regexp.MustCompile(`(?im)^\s*config\s+JSONB\b`)

	for _, path := range paths {
		base := filepath.Base(path)
		b, err := os.ReadFile(path)
		if err != nil {
			t.Fatalf("read %s: %v", base, err)
		}
		sql := string(b)
		flat := strings.Join(strings.Fields(sql), " ")

		if strings.Contains(sql, "CREATE TABLE IF NOT EXISTS licenses") && licenseKeyRe.MatchString(sql) {
			touch("licenses.key", true, base)
		}
		if strings.Contains(flat, "ADD COLUMN IF NOT EXISTS jwt_token TEXT") {
			touch("licenses.jwt_token", true, base)
		}
		if strings.Contains(sql, "CREATE TABLE IF NOT EXISTS integration_configs") && integrationConfigRe.MatchString(sql) {
			touch("integration_configs.config", true, base)
		}
		if strings.Contains(flat, "ALTER TABLE licenses DROP COLUMN IF EXISTS key") {
			touch("licenses.key", false, base)
		}
		if strings.Contains(flat, "ALTER TABLE licenses DROP COLUMN IF EXISTS jwt_token") {
			touch("licenses.jwt_token", false, base)
		}
		if strings.Contains(flat, "ALTER TABLE integration_configs DROP COLUMN IF EXISTS config") {
			touch("integration_configs.config", false, base)
		}
	}

	for _, column := range []string{"licenses.key", "licenses.jwt_token", "integration_configs.config"} {
		got, ok := state[column]
		if !ok {
			t.Fatalf("static migration tracker never saw %s", column)
		}
		if got.present || got.lastOp != "036_drop_plaintext_secrets.sql" {
			t.Fatalf("%s final state = present:%v lastOp:%s; want dropped by 036_drop_plaintext_secrets.sql",
				column, got.present, got.lastOp)
		}
	}
}

func TestDropPlaintextSecretsMigrationHasFailClosedPreconditions(t *testing.T) {
	b, err := os.ReadFile("../../migrations/036_drop_plaintext_secrets.sql")
	if err != nil {
		t.Fatalf("read 036_drop_plaintext_secrets.sql: %v", err)
	}
	sql := string(b)
	// Hard preconditions: any surviving plaintext value, or a missing lookup
	// hash, must abort the migration. These stay RAISE EXCEPTION.
	for _, want := range []string{
		"RAISE EXCEPTION '036_drop_plaintext_secrets: licenses.key still has",
		"RAISE EXCEPTION '036_drop_plaintext_secrets: licenses.key_hash missing",
		"RAISE EXCEPTION '036_drop_plaintext_secrets: licenses.jwt_token still has",
		"RAISE EXCEPTION '036_drop_plaintext_secrets: integration_configs.config still has",
	} {
		if !strings.Contains(sql, want) {
			t.Fatalf("036_drop_plaintext_secrets.sql missing precondition fragment %q", want)
		}
	}
	// Relaxed 2026-07-04 after the first staging run: 4 legacy license rows
	// legitimately have jwt_token_enc IS NULL (a JWT was never issued), and
	// the blanket NOT-NULL EXCEPTION failed the whole migration on them.
	// Data-loss safety is fully carried by the plaintext checks above (any
	// un-backfilled plaintext aborts before the DROP), so NULL-enc beside
	// verified-empty plaintext is reported as a NOTICE, not an error. This
	// test pins the NOTICE so the visibility is not silently deleted.
	for _, want := range []string{
		"RAISE NOTICE '036_drop_plaintext_secrets: % license row(s) have no jwt_token_enc",
		"RAISE NOTICE '036_drop_plaintext_secrets: % integration_configs row(s) have no config_enc",
	} {
		if !strings.Contains(sql, want) {
			t.Fatalf("036_drop_plaintext_secrets.sql missing visibility fragment %q", want)
		}
	}
}

func TestRevocationSnapshotMigrationProvidesMonotonicGeneration(t *testing.T) {
	upBytes, err := os.ReadFile("../../migrations/042_revocation_snapshot_sequence.sql")
	if err != nil {
		t.Fatalf("read revocation snapshot migration: %v", err)
	}
	downBytes, err := os.ReadFile("../../migrations/down/042_revocation_snapshot_sequence_down.sql")
	if err != nil {
		t.Fatalf("read revocation snapshot down migration: %v", err)
	}
	up := string(upBytes)
	down := string(downBytes)
	for _, want := range []string{
		"ADD COLUMN IF NOT EXISTS sequence BIGINT",
		"ADD CONSTRAINT revoked_jwts_jti_canonical_uuid",
		"^[0-9a-f]{8}-[0-9a-f]{4}",
		"row_number() OVER (ORDER BY revoked_at ASC, jti ASC)",
		"CREATE UNIQUE INDEX IF NOT EXISTS idx_revoked_jwts_sequence",
		"CREATE TABLE IF NOT EXISTS public.revocation_snapshot_state",
		"AFTER INSERT ON public.revoked_jwts",
		"GREATEST(",
		"SECURITY DEFINER",
		"REVOKE INSERT, UPDATE, DELETE ON TABLE public.revoked_jwts FROM metricguard_app",
		"REVOKE ALL ON TABLE public.revocation_snapshot_state FROM metricguard_app",
	} {
		if !strings.Contains(up, want) {
			t.Fatalf("042 migration missing monotonic-generation contract %q", want)
		}
	}
	for _, want := range []string{
		"DROP TRIGGER IF EXISTS revoked_jwts_advance_snapshot_generation",
		"DROP TABLE IF EXISTS public.revocation_snapshot_state",
		"DROP COLUMN IF EXISTS sequence",
		"DROP CONSTRAINT IF EXISTS revoked_jwts_jti_canonical_uuid",
		"GRANT INSERT, UPDATE, DELETE ON TABLE public.revoked_jwts TO metricguard_app",
		"DROP SEQUENCE IF EXISTS public.revoked_jwts_sequence_seq",
	} {
		if !strings.Contains(down, want) {
			t.Fatalf("042 down migration missing rollback contract %q", want)
		}
	}
}

// The canonical-UUID CHECK must not be able to abort a production deploy. Two
// independent properties are required, and BOTH were violated at some point:
//
//  1. NOT VALID — a plain ADD CONSTRAINT validates every pre-existing row
//     inside the ALTER, so one legacy non-canonical jti aborts the whole
//     transactional migration.
//  2. Ordering — NOT VALID constraints are still enforced on UPDATE, so if the
//     constraint is added BEFORE the sequence backfill, the backfill's own
//     UPDATE of the legacy row trips it and the deploy aborts anyway, just one
//     statement later. Adding NOT VALID without moving the constraint after
//     the backfill therefore fixes nothing. Verified empirically against
//     PostgreSQL 16.14.
func TestRevocationCanonicalJTIConstraintCannotAbortDeploy(t *testing.T) {
	upBytes, err := os.ReadFile("../../migrations/042_revocation_snapshot_sequence.sql")
	if err != nil {
		t.Fatalf("read revocation snapshot migration: %v", err)
	}
	up := string(upBytes)

	addConstraint := strings.Index(up, "ADD CONSTRAINT revoked_jwts_jti_canonical_uuid")
	if addConstraint < 0 {
		t.Fatal("042 must still add the canonical-UUID constraint")
	}
	// Search from the DDL onward: the prose above it also says "NOT VALID",
	// and matching that would assert nothing about the statement itself.
	ddl := up[addConstraint:]
	terminator := strings.Index(ddl, ";")
	if terminator < 0 {
		t.Fatal("canonical-UUID ADD CONSTRAINT statement is unterminated")
	}
	if !strings.Contains(ddl[:terminator], "NOT VALID") {
		t.Fatal("042 must add the canonical-UUID CHECK as NOT VALID so a legacy " +
			"row cannot abort the transactional deploy")
	}

	backfill := strings.Index(up, "UPDATE public.revoked_jwts AS revoked")
	if backfill < 0 {
		t.Fatal("042 must still backfill the sequence column")
	}
	if addConstraint < backfill {
		t.Fatal("the canonical-UUID constraint must be added AFTER the sequence " +
			"backfill: NOT VALID is still enforced on UPDATE, so a constraint " +
			"added first makes the backfill abort on a legacy row")
	}

	// The historical rows are validated by a deliberate, separately-applied
	// step. It must live in pending/ — the runner globs migrations/*.sql in
	// filename order in one pass, so a numbered 043 would execute immediately
	// after 042 and reintroduce the very abort this design removes.
	validateBytes, err := os.ReadFile(
		"../../migrations/pending/043_validate_revoked_jwts_jti_canonical.sql")
	if err != nil {
		t.Fatalf("read pending validate migration: %v", err)
	}
	if !strings.Contains(string(validateBytes),
		"VALIDATE CONSTRAINT revoked_jwts_jti_canonical_uuid") {
		t.Fatal("pending/043 must validate the canonical-UUID constraint")
	}
	if _, err := os.Stat(
		"../../migrations/043_validate_revoked_jwts_jti_canonical.sql"); err == nil {
		t.Fatal("the VALIDATE step must NOT be an auto-applied migration")
	}
}

func TestRevocationSnapshotPublicRouteIsProbeRateLimitedWithoutLicenseAuth(t *testing.T) {
	body, err := os.ReadFile("main.go")
	if err != nil {
		t.Fatalf("read main.go: %v", err)
	}
	source := string(body)
	limitedRoute := "r.With(middleware.RateLimitByIP(licenseRevocationLimiter)).\n" +
		"\t\t\tGet(\"/license/revoked-jtis\", licenseH.RevokedJTIs)"
	if !strings.Contains(source, limitedRoute) {
		t.Fatal("public revoked-jtis route must use its bounded resync-capable IP limiter")
	}
	if !strings.Contains(source,
		"licenseRevocationLimiter := middleware.NewIPRateLimiter(128, time.Minute)") {
		t.Fatal("revocation limiter must permit two complete 64-page resyncs per minute")
	}
	if strings.Contains(source,
		"With(middleware.LicenseAuth(auth)).Get(\"/license/revoked-jtis\"") {
		t.Fatal("revoked-jtis route must remain public; authenticity comes from its signed envelope")
	}
}
