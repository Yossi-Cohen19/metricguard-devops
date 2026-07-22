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
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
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
		"ALTER COLUMN sequence DROP DEFAULT",
		"ADD CONSTRAINT revoked_jwts_jti_canonical_uuid",
		"CREATE TABLE IF NOT EXISTS public.revoked_jwts_legacy_archive",
		"REVOKE ALL ON TABLE public.revoked_jwts_legacy_archive FROM metricguard_app",
		"legacy revocation archive differs from the live tombstone",
		"^[0-9a-f]{8}-[0-9a-f]{4}",
		"DROP CONSTRAINT IF EXISTS revoked_jwts_org_id_fkey",
		"Immutable revocation-owner attribution retained after org/license deletion",
		"row_number() OVER (ORDER BY revoked_at ASC, jti ASC)",
		"CREATE UNIQUE INDEX IF NOT EXISTS idx_revoked_jwts_sequence",
		"CREATE TABLE IF NOT EXISTS public.revocation_snapshot_state",
		"CREATE OR REPLACE FUNCTION public.assign_revocation_snapshot_sequence()",
		"FROM public.licenses",
		"WHERE org_id = NEW.org_id",
		"MESSAGE = 'revocation owner license row is missing'",
		"FOR UPDATE",
		"NEW.sequence := nextval('public.revoked_jwts_sequence_seq')",
		"BEFORE INSERT ON public.revoked_jwts",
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
		"migration 042 is irreversible after activation",
		"monotonic security floor",
		"roll back the API binary only",
		"leave schema migration 042 installed",
	} {
		if !strings.Contains(down, want) {
			t.Fatalf("042 down migration missing fail-closed contract %q", want)
		}
	}
	for _, forbidden := range []string{
		"DROP TRIGGER",
		"DROP FUNCTION",
		"DROP TABLE",
		"DROP COLUMN",
		"DROP SEQUENCE",
		"GRANT INSERT",
	} {
		if strings.Contains(down, forbidden) {
			t.Fatalf("042 irreversible down migration contains destructive SQL %q", forbidden)
		}
	}
}

func seedRevocationOwners(
	t *testing.T, pool *pgxpool.Pool, ctx context.Context, orgIDs ...string,
) {
	t.Helper()
	for _, orgID := range orgIDs {
		if _, err := pool.Exec(ctx,
			`INSERT INTO orgs (org_id) VALUES ($1)`, orgID,
		); err != nil {
			t.Fatalf("seed revocation-owner org %q: %v", orgID, err)
		}
		if _, err := pool.Exec(ctx,
			`INSERT INTO licenses (key_hash, org_id, tier, expires_at, active)
			 VALUES (digest('revocation-owner:' || $1::text, 'sha256'), $1, 'credits',
			         NOW() + INTERVAL '30 days', TRUE)`, orgID,
		); err != nil {
			t.Fatalf("seed revocation-owner license %q: %v", orgID, err)
		}
	}
}

func TestRevocationSnapshotDownRefusesWithoutChangingFloorAndLegacyInsertWorks(t *testing.T) {
	pool := ephemeralMigratedDB(t)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	seedRevocationOwners(t, pool, ctx, "org_irreversible_down")
	for value := 1; value <= 3; value++ {
		jti := "10000000-0000-4000-8000-" + fmt.Sprintf("%012x", value)
		if _, err := pool.Exec(ctx,
			`INSERT INTO revoked_jwts (jti, org_id, reason)
			 VALUES ($1, 'org_irreversible_down', 'pre_down')`, jti,
		); err != nil {
			t.Fatalf("seed revocation %d: %v", value, err)
		}
	}

	var before int64
	if err := pool.QueryRow(ctx,
		`SELECT generation FROM revocation_snapshot_state WHERE singleton = TRUE`,
	).Scan(&before); err != nil {
		t.Fatalf("read generation before refused down: %v", err)
	}
	downBytes, err := os.ReadFile("../../migrations/down/042_revocation_snapshot_sequence_down.sql")
	if err != nil {
		t.Fatalf("read down migration: %v", err)
	}
	if _, err := pool.Exec(ctx, string(downBytes)); err == nil {
		t.Fatal("irreversible migration 042 down unexpectedly succeeded")
	} else {
		var pgErr *pgconn.PgError
		if !errors.As(err, &pgErr) || pgErr.Code != "0A000" ||
			!strings.Contains(pgErr.Message, "irreversible") ||
			!strings.Contains(pgErr.Hint, "roll back the API binary only") {
			t.Fatalf("down refusal was not actionable feature_not_supported: %v", err)
		}
	}

	var after int64
	if err := pool.QueryRow(ctx,
		`SELECT generation FROM revocation_snapshot_state WHERE singleton = TRUE`,
	).Scan(&after); err != nil {
		t.Fatalf("read generation after refused down: %v", err)
	}
	if after != before {
		t.Fatalf("refused down changed generation from %d to %d", before, after)
	}

	// A pre-042 binary omits the sequence column. The forward-compatible
	// trigger must keep this insert shape working after a binary-only rollback.
	var legacySequence int64
	if err := pool.QueryRow(ctx,
		`INSERT INTO revoked_jwts (jti, org_id, reason)
		 VALUES ('10000000-0000-4000-8000-000000000004', 'org_irreversible_down', 'legacy_binary')
		 RETURNING sequence`,
	).Scan(&legacySequence); err != nil {
		t.Fatalf("old-style revocation insert through schema 042: %v", err)
	}
	if legacySequence <= before {
		t.Fatalf("old-style insert sequence=%d did not advance floor=%d", legacySequence, before)
	}
}

func TestRevocationSnapshotMigrationReapplyPreservesPrunedFloor(t *testing.T) {
	pool := ephemeralMigratedDB(t)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	seedRevocationOwners(t, pool, ctx, "org_reapply_floor")
	for value := 1; value <= 3; value++ {
		jti := "20000000-0000-4000-8000-" + fmt.Sprintf("%012x", value)
		if _, err := pool.Exec(ctx,
			`INSERT INTO revoked_jwts (jti, org_id, reason)
			 VALUES ($1, 'org_reapply_floor', 'pre_reapply')`, jti,
		); err != nil {
			t.Fatalf("seed revocation %d: %v", value, err)
		}
	}
	var floor int64
	if err := pool.QueryRow(ctx,
		`SELECT generation FROM revocation_snapshot_state WHERE singleton = TRUE`,
	).Scan(&floor); err != nil {
		t.Fatalf("read floor before reapply: %v", err)
	}
	if _, err := pool.Exec(ctx,
		`DELETE FROM revoked_jwts WHERE org_id = 'org_reapply_floor'`,
	); err != nil {
		t.Fatalf("simulate retained-row pruning: %v", err)
	}
	upBytes, err := os.ReadFile("../../migrations/042_revocation_snapshot_sequence.sql")
	if err != nil {
		t.Fatalf("read up migration: %v", err)
	}
	if _, err := pool.Exec(ctx, string(upBytes)); err != nil {
		t.Fatalf("idempotent migration 042 reapply: %v", err)
	}
	var after int64
	if err := pool.QueryRow(ctx,
		`SELECT generation FROM revocation_snapshot_state WHERE singleton = TRUE`,
	).Scan(&after); err != nil {
		t.Fatalf("read floor after reapply: %v", err)
	}
	if after != floor {
		t.Fatalf("idempotent reapply changed pruned floor from %d to %d", floor, after)
	}
	var nextSequence int64
	if err := pool.QueryRow(ctx,
		`INSERT INTO revoked_jwts (jti, org_id, reason)
		 VALUES ('20000000-0000-4000-8000-000000000004', 'org_reapply_floor', 'post_reapply')
		 RETURNING sequence`,
	).Scan(&nextSequence); err != nil {
		t.Fatalf("insert after migration reapply: %v", err)
	}
	if nextSequence <= floor {
		t.Fatalf("post-reapply sequence=%d did not preserve floor=%d", nextSequence, floor)
	}
}

func TestRevocationSnapshotRejectsOwnerWithoutLicenseBeforeConsumingCursor(t *testing.T) {
	pool := ephemeralMigratedDB(t)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := pool.Exec(ctx,
		`INSERT INTO orgs (org_id) VALUES ('org_revocation_without_license')`,
	); err != nil {
		t.Fatalf("seed org without license: %v", err)
	}

	var beforeGeneration, beforeSequence int64
	var beforeCalled bool
	if err := pool.QueryRow(ctx,
		`SELECT generation FROM revocation_snapshot_state WHERE singleton = TRUE`,
	).Scan(&beforeGeneration); err != nil {
		t.Fatalf("read generation before rejected revocation: %v", err)
	}
	if err := pool.QueryRow(ctx,
		`SELECT last_value, is_called FROM revoked_jwts_sequence_seq`,
	).Scan(&beforeSequence, &beforeCalled); err != nil {
		t.Fatalf("read cursor before rejected revocation: %v", err)
	}

	_, err := pool.Exec(ctx,
		`INSERT INTO revoked_jwts (jti, org_id, reason)
		 VALUES ('21000000-0000-4000-8000-000000000001',
		         'org_revocation_without_license', 'invalid_owner')`,
	)
	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) || pgErr.Code != "23503" ||
		!strings.Contains(pgErr.Message, "license row is missing") ||
		!strings.Contains(pgErr.Hint, "create or restore the license row") {
		t.Fatalf("missing-license revocation did not fail closed with actionable 23503: %v", err)
	}

	var afterGeneration, afterSequence int64
	var afterCalled bool
	if err := pool.QueryRow(ctx,
		`SELECT generation FROM revocation_snapshot_state WHERE singleton = TRUE`,
	).Scan(&afterGeneration); err != nil {
		t.Fatalf("read generation after rejected revocation: %v", err)
	}
	if err := pool.QueryRow(ctx,
		`SELECT last_value, is_called FROM revoked_jwts_sequence_seq`,
	).Scan(&afterSequence, &afterCalled); err != nil {
		t.Fatalf("read cursor after rejected revocation: %v", err)
	}
	if afterGeneration != beforeGeneration || afterSequence != beforeSequence || afterCalled != beforeCalled {
		t.Fatalf(
			"rejected revocation changed floor/cursor: generation %d->%d sequence (%d,%v)->(%d,%v)",
			beforeGeneration, afterGeneration,
			beforeSequence, beforeCalled, afterSequence, afterCalled,
		)
	}
}

func TestRevocationSnapshotMigrationPreservesLeastPrivilegeBoundary(t *testing.T) {
	pool := ephemeralMigratedDB(t)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	var (
		canSelectLicense    bool
		canInsertRevocation bool
		canReadState        bool
		canUseSequence      bool
		canExecuteTrigger   bool
		securityDefiner     bool
		hasCascadingOrgFK   bool
		orgAttributionNote  string
	)
	if err := pool.QueryRow(ctx, `
		SELECT
		  has_table_privilege('metricguard_app', 'public.licenses', 'SELECT'),
		  has_table_privilege('metricguard_app', 'public.revoked_jwts', 'INSERT'),
		  has_table_privilege('metricguard_app', 'public.revocation_snapshot_state', 'SELECT'),
		  has_sequence_privilege('metricguard_app', 'public.revoked_jwts_sequence_seq', 'USAGE'),
		  has_function_privilege(
		    'metricguard_app', 'public.assign_revocation_snapshot_sequence()', 'EXECUTE'
		  ),
		  (SELECT prosecdef
		   FROM pg_proc
		   WHERE oid = 'public.assign_revocation_snapshot_sequence()'::regprocedure),
		  EXISTS (
		    SELECT 1 FROM pg_constraint
		    WHERE conrelid = 'public.revoked_jwts'::regclass
		      AND conname = 'revoked_jwts_org_id_fkey'
		  ),
		  COALESCE(
		    col_description(
		      'public.revoked_jwts'::regclass,
		      (SELECT attnum FROM pg_attribute
		       WHERE attrelid = 'public.revoked_jwts'::regclass AND attname = 'org_id')
		    ),
		    ''
		  )
	`).Scan(
		&canSelectLicense,
		&canInsertRevocation,
		&canReadState,
		&canUseSequence,
		&canExecuteTrigger,
		&securityDefiner,
		&hasCascadingOrgFK,
		&orgAttributionNote,
	); err != nil {
		t.Fatalf("read revocation privilege boundary: %v", err)
	}
	if !canSelectLicense || canInsertRevocation || canReadState || canUseSequence ||
		canExecuteTrigger || !securityDefiner || hasCascadingOrgFK ||
		!strings.Contains(orgAttributionNote, "retained after org/license deletion") {
		t.Fatalf(
			"unexpected revocation privileges: license_select=%v revoked_insert=%v state_select=%v "+
				"sequence_usage=%v trigger_execute=%v security_definer=%v cascading_org_fk=%v note=%q",
			canSelectLicense, canInsertRevocation, canReadState, canUseSequence,
			canExecuteTrigger, securityDefiner, hasCascadingOrgFK, orgAttributionNote,
		)
	}
}

func waitForPostgresLock(
	t *testing.T, pool *pgxpool.Pool, ctx context.Context, backendPID int32,
) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for {
		var waitType string
		if err := pool.QueryRow(ctx,
			`SELECT COALESCE(wait_event_type, '')
			 FROM pg_stat_activity
			 WHERE pid = $1`, backendPID,
		).Scan(&waitType); err != nil {
			t.Fatalf("inspect backend %d wait state: %v", backendPID, err)
		}
		if waitType == "Lock" {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("backend %d did not reach a lock wait; wait_type=%q", backendPID, waitType)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestRevocationTriggerNormalizesLegacyWriterShapes(t *testing.T) {
	type writerCase struct {
		name            string
		orgID           string
		legacyJTI       string
		forwardJTI      string
		initialTier     string
		legacyReason    string
		legacyUpdateSQL string
		wantTier        string
		wantRotated     bool
	}
	cases := []writerCase{
		{
			name:         "old regenerate insert then license update",
			orgID:        "org_legacy_regenerate_order",
			legacyJTI:    "31000000-0000-4000-8000-000000000001",
			forwardJTI:   "31000000-0000-4000-8000-000000000002",
			initialTier:  "enterprise",
			legacyReason: "license_rotation",
			wantTier:     "enterprise",
			wantRotated:  true,
			legacyUpdateSQL: `UPDATE licenses
				SET key_hash = digest('legacy-regenerate-new-key', 'sha256'),
				    last_rotated_at = NOW()
				WHERE org_id = $1 AND active = TRUE`,
		},
		{
			name:         "old upgrade insert then tier update",
			orgID:        "org_legacy_upgrade_order",
			legacyJTI:    "32000000-0000-4000-8000-000000000001",
			forwardJTI:   "32000000-0000-4000-8000-000000000002",
			initialTier:  "credits",
			legacyReason: "reupgrade_rotation",
			wantTier:     "enterprise",
			wantRotated:  false,
			legacyUpdateSQL: `UPDATE licenses
				SET tier = 'enterprise', payment_status = 'active'
				WHERE org_id = $1`,
		},
		{
			name:         "old downgrade insert then tier update",
			orgID:        "org_legacy_downgrade_order",
			legacyJTI:    "33000000-0000-4000-8000-000000000001",
			forwardJTI:   "33000000-0000-4000-8000-000000000002",
			initialTier:  "enterprise",
			legacyReason: "subscription_canceled",
			wantTier:     "credits",
			wantRotated:  false,
			legacyUpdateSQL: `UPDATE licenses
				SET tier = 'credits', grace_until = NULL
				WHERE org_id = $1`,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			pool := ephemeralMigratedDB(t)
			ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
			defer cancel()
			seedRevocationOwners(t, pool, ctx, tc.orgID)
			if _, err := pool.Exec(ctx,
				`UPDATE licenses SET tier = $1 WHERE org_id = $2`, tc.initialTier, tc.orgID,
			); err != nil {
				t.Fatalf("set initial tier: %v", err)
			}

			// This is the pre-042 source order: INSERT the revocation first, then
			// update the license. Migration 042 must acquire the license lock from
			// inside the INSERT trigger before it touches the singleton.
			legacy, err := pool.Begin(ctx)
			if err != nil {
				t.Fatalf("begin legacy writer: %v", err)
			}
			defer func() { _ = legacy.Rollback(context.Background()) }()
			var legacySequence int64
			if err := legacy.QueryRow(ctx,
				`INSERT INTO revoked_jwts (jti, org_id, reason)
				 VALUES ($1, $2, $3)
				 ON CONFLICT (jti) DO NOTHING
				 RETURNING sequence`,
				tc.legacyJTI, tc.orgID, tc.legacyReason,
			).Scan(&legacySequence); err != nil {
				t.Fatalf("legacy insert-first revocation: %v", err)
			}

			// A forward writer follows licenses -> singleton in source. It must
			// wait on the license already acquired by the legacy INSERT trigger;
			// if the trigger still acquired singleton first, the legacy UPDATE
			// below would recreate the verifier's 40P01 cycle.
			forward, err := pool.Begin(ctx)
			if err != nil {
				t.Fatalf("begin forward writer: %v", err)
			}
			defer func() { _ = forward.Rollback(context.Background()) }()
			var forwardPID int32
			if err := forward.QueryRow(ctx, `SELECT pg_backend_pid()`).Scan(&forwardPID); err != nil {
				t.Fatalf("read forward writer pid: %v", err)
			}
			type forwardResult struct {
				sequence int64
				err      error
			}
			result := make(chan forwardResult, 1)
			go func() {
				var lockedOrg string
				opErr := forward.QueryRow(ctx,
					`SELECT org_id FROM licenses WHERE org_id = $1 FOR UPDATE`, tc.orgID,
				).Scan(&lockedOrg)
				if opErr == nil {
					_, opErr = forward.Exec(ctx,
						`UPDATE licenses SET active = active WHERE org_id = $1`, tc.orgID,
					)
				}
				var sequence int64
				if opErr == nil {
					opErr = forward.QueryRow(ctx,
						`INSERT INTO revoked_jwts (jti, org_id, reason)
						 VALUES ($1, $2, 'forward_lock_order_probe')
						 RETURNING sequence`, tc.forwardJTI, tc.orgID,
					).Scan(&sequence)
				}
				if opErr == nil {
					opErr = forward.Commit(ctx)
				} else {
					_ = forward.Rollback(context.Background())
				}
				result <- forwardResult{sequence: sequence, err: opErr}
			}()
			waitForPostgresLock(t, pool, ctx, forwardPID)
			select {
			case early := <-result:
				t.Fatalf("forward writer bypassed legacy trigger's license lock: %+v", early)
			default:
			}

			if _, err := legacy.Exec(ctx, tc.legacyUpdateSQL, tc.orgID); err != nil {
				t.Fatalf("legacy license update (40P01 is forbidden): %v", err)
			}
			if err := legacy.Commit(ctx); err != nil {
				t.Fatalf("commit legacy writer: %v", err)
			}
			var committed forwardResult
			select {
			case committed = <-result:
			case <-ctx.Done():
				t.Fatalf("forward writer did not complete after legacy commit: %v", ctx.Err())
			}
			if committed.err != nil {
				t.Fatalf("forward writer failed; zero 40P01 required: %v", committed.err)
			}
			if committed.sequence <= legacySequence {
				t.Fatalf("legacy/forward cursors=%d/%d, want increasing commit order",
					legacySequence, committed.sequence)
			}

			var gotTier string
			var gotRotated bool
			if err := pool.QueryRow(ctx,
				`SELECT tier, last_rotated_at IS NOT NULL FROM licenses WHERE org_id = $1`,
				tc.orgID,
			).Scan(&gotTier, &gotRotated); err != nil {
				t.Fatalf("read committed legacy update: %v", err)
			}
			if gotTier != tc.wantTier || gotRotated != tc.wantRotated {
				t.Fatalf("legacy update tier/rotated=%q/%v, want %q/%v",
					gotTier, gotRotated, tc.wantTier, tc.wantRotated)
			}
		})
	}
}

func TestRevocationWritersUseOneCrossTableLockOrder(t *testing.T) {
	pool := ephemeralMigratedDB(t)
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	const orgID = "org_revocation_lock_order"
	seedRevocationOwners(t, pool, ctx, orgID)

	// Both forward writers acquire/update licenses before inserting the old
	// JTI. Transaction D waits at the first lock and cannot form a cycle.
	orderedC, err := pool.Begin(ctx)
	if err != nil {
		t.Fatalf("begin ordered transaction C: %v", err)
	}
	defer func() { _ = orderedC.Rollback(context.Background()) }()
	orderedD, err := pool.Begin(ctx)
	if err != nil {
		t.Fatalf("begin ordered transaction D: %v", err)
	}
	defer func() { _ = orderedD.Rollback(context.Background()) }()
	var orderedDPID int32
	if err := orderedD.QueryRow(ctx, `SELECT pg_backend_pid()`).Scan(&orderedDPID); err != nil {
		t.Fatalf("read ordered D pid: %v", err)
	}
	var lockedOrg string
	if err := orderedC.QueryRow(ctx,
		`SELECT org_id FROM licenses WHERE org_id = $1 FOR UPDATE`, orgID,
	).Scan(&lockedOrg); err != nil {
		t.Fatalf("ordered C lock license: %v", err)
	}
	if _, err := orderedC.Exec(ctx,
		`UPDATE licenses SET active = active WHERE org_id = $1`, orgID,
	); err != nil {
		t.Fatalf("ordered C update license: %v", err)
	}
	if _, err := orderedC.Exec(ctx,
		`INSERT INTO revoked_jwts (jti, org_id, reason)
		 VALUES ('30000000-0000-4000-8000-000000000003', $1, 'ordered_c')`, orgID,
	); err != nil {
		t.Fatalf("ordered C insert revocation: %v", err)
	}
	orderedResult := make(chan error, 1)
	go func() {
		var locked string
		opErr := orderedD.QueryRow(ctx,
			`SELECT org_id FROM licenses WHERE org_id = $1 FOR UPDATE`, orgID,
		).Scan(&locked)
		if opErr == nil {
			_, opErr = orderedD.Exec(ctx,
				`UPDATE licenses SET active = active WHERE org_id = $1`, orgID,
			)
		}
		if opErr == nil {
			_, opErr = orderedD.Exec(ctx,
				`INSERT INTO revoked_jwts (jti, org_id, reason)
				 VALUES ('30000000-0000-4000-8000-000000000004', $1, 'ordered_d')`, orgID,
			)
		}
		if opErr == nil {
			opErr = orderedD.Commit(ctx)
		} else {
			_ = orderedD.Rollback(context.Background())
		}
		orderedResult <- opErr
	}()
	waitForPostgresLock(t, pool, ctx, orderedDPID)
	select {
	case early := <-orderedResult:
		t.Fatalf("ordered D bypassed C's license lock: %v", early)
	default:
	}
	if err := orderedC.Commit(ctx); err != nil {
		t.Fatalf("commit ordered C: %v", err)
	}
	select {
	case err := <-orderedResult:
		if err != nil {
			t.Fatalf("same-order writer D failed after C committed: %v", err)
		}
	case <-ctx.Done():
		t.Fatalf("same-order writers did not complete: %v", ctx.Err())
	}

	rows, err := pool.Query(ctx,
		`SELECT sequence FROM revoked_jwts
		 WHERE jti IN (
		   '30000000-0000-4000-8000-000000000003',
		   '30000000-0000-4000-8000-000000000004'
		 ) ORDER BY sequence`,
	)
	if err != nil {
		t.Fatalf("read ordered revocations: %v", err)
	}
	defer rows.Close()
	var sequences []int64
	for rows.Next() {
		var sequence int64
		if err := rows.Scan(&sequence); err != nil {
			t.Fatalf("scan ordered revocation: %v", err)
		}
		sequences = append(sequences, sequence)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("iterate ordered revocations: %v", err)
	}
	if len(sequences) != 2 || sequences[0] >= sequences[1] {
		t.Fatalf("same-order committed sequences=%v, want two increasing cursors", sequences)
	}
}

func TestRevocationTombstonesSurviveConcurrentOwnerDeletionWithoutDeadlock(t *testing.T) {
	pool := ephemeralMigratedDB(t)
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	const orgID = "org_revocation_delete_race"
	seedRevocationOwners(t, pool, ctx, orgID)

	var priorSequence int64
	if err := pool.QueryRow(ctx,
		`INSERT INTO revoked_jwts (jti, org_id, reason)
		 VALUES ('34000000-0000-4000-8000-000000000001', $1, 'prior_tombstone')
		 RETURNING sequence`, orgID,
	).Scan(&priorSequence); err != nil {
		t.Fatalf("insert prior revocation tombstone: %v", err)
	}

	// The writer takes the canonical first lock. A concurrent parent DELETE
	// locks orgs and then waits while cascading to licenses. With the old child
	// FK, the following revoked_jwts INSERT then waited back on orgs and formed
	// a 40P01 cycle. Migration 042 deliberately detaches this security
	// tombstone from the parent cascade, so the writer can commit first.
	writer, err := pool.Begin(ctx)
	if err != nil {
		t.Fatalf("begin revocation writer: %v", err)
	}
	defer func() { _ = writer.Rollback(context.Background()) }()
	var lockedOrg string
	if err := writer.QueryRow(ctx,
		`SELECT org_id FROM licenses WHERE org_id = $1 FOR UPDATE`, orgID,
	).Scan(&lockedOrg); err != nil {
		t.Fatalf("lock license before revocation: %v", err)
	}

	deleter, err := pool.Begin(ctx)
	if err != nil {
		t.Fatalf("begin org deleter: %v", err)
	}
	defer func() { _ = deleter.Rollback(context.Background()) }()
	var deleterPID int32
	if err := deleter.QueryRow(ctx, `SELECT pg_backend_pid()`).Scan(&deleterPID); err != nil {
		t.Fatalf("read org deleter pid: %v", err)
	}
	deleteResult := make(chan error, 1)
	go func() {
		_, deleteErr := deleter.Exec(ctx, `DELETE FROM orgs WHERE org_id = $1`, orgID)
		if deleteErr == nil {
			deleteErr = deleter.Commit(ctx)
		} else {
			_ = deleter.Rollback(context.Background())
		}
		deleteResult <- deleteErr
	}()
	waitForPostgresLock(t, pool, ctx, deleterPID)

	var concurrentSequence int64
	if err := writer.QueryRow(ctx,
		`INSERT INTO revoked_jwts (jti, org_id, reason)
		 VALUES ('34000000-0000-4000-8000-000000000002', $1, 'concurrent_tombstone')
		 RETURNING sequence`, orgID,
	).Scan(&concurrentSequence); err != nil {
		t.Fatalf("insert during owner deletion; 40P01 is forbidden: %v", err)
	}
	if err := writer.Commit(ctx); err != nil {
		t.Fatalf("commit revocation writer: %v", err)
	}
	select {
	case err := <-deleteResult:
		if err != nil {
			t.Fatalf("owner deletion failed after revocation commit: %v", err)
		}
	case <-ctx.Done():
		t.Fatalf("owner deletion did not finish after writer commit: %v", ctx.Err())
	}
	if concurrentSequence <= priorSequence {
		t.Fatalf("tombstone cursors prior/concurrent=%d/%d, want increasing order",
			priorSequence, concurrentSequence)
	}

	var orgCount, licenseCount, tombstoneCount int
	var generation int64
	if err := pool.QueryRow(ctx, `SELECT COUNT(*) FROM orgs WHERE org_id = $1`, orgID).Scan(&orgCount); err != nil {
		t.Fatalf("count deleted org: %v", err)
	}
	if err := pool.QueryRow(ctx, `SELECT COUNT(*) FROM licenses WHERE org_id = $1`, orgID).Scan(&licenseCount); err != nil {
		t.Fatalf("count deleted license: %v", err)
	}
	if err := pool.QueryRow(ctx,
		`SELECT COUNT(*) FROM revoked_jwts WHERE org_id = $1`, orgID,
	).Scan(&tombstoneCount); err != nil {
		t.Fatalf("count retained revocation tombstones: %v", err)
	}
	if err := pool.QueryRow(ctx,
		`SELECT generation FROM revocation_snapshot_state WHERE singleton = TRUE`,
	).Scan(&generation); err != nil {
		t.Fatalf("read generation after owner deletion: %v", err)
	}
	if orgCount != 0 || licenseCount != 0 || tombstoneCount != 2 || generation != concurrentSequence {
		t.Fatalf(
			"post-delete org/license/tombstones/generation=%d/%d/%d/%d, want 0/0/2/%d",
			orgCount, licenseCount, tombstoneCount, generation, concurrentSequence,
		)
	}

	// The public endpoint uses the master pool, and tenant RLS remains a simple
	// immutable org_id comparison. Both read paths must still see retained rows
	// after the mutable parent record is gone.
	var publicSnapshotCount int
	if err := pool.QueryRow(ctx,
		`SELECT COUNT(*) FROM revoked_jwts
		 WHERE org_id = $1 AND sequence <= $2`, orgID, generation,
	).Scan(&publicSnapshotCount); err != nil {
		t.Fatalf("read retained rows through public snapshot query shape: %v", err)
	}
	rlsRead, err := pool.Begin(ctx)
	if err != nil {
		t.Fatalf("begin tenant RLS read: %v", err)
	}
	defer func() { _ = rlsRead.Rollback(context.Background()) }()
	if _, err := rlsRead.Exec(ctx, `SET LOCAL ROLE metricguard_app`); err != nil {
		t.Fatalf("set tenant role: %v", err)
	}
	if _, err := rlsRead.Exec(ctx,
		`SELECT set_config('app.org_id', $1, true)`, orgID,
	); err != nil {
		t.Fatalf("set tenant RLS org: %v", err)
	}
	var rlsSnapshotCount int
	if err := rlsRead.QueryRow(ctx,
		`SELECT COUNT(*) FROM revoked_jwts WHERE sequence <= $1`, generation,
	).Scan(&rlsSnapshotCount); err != nil {
		t.Fatalf("read retained rows through tenant RLS: %v", err)
	}
	if publicSnapshotCount != 2 || rlsSnapshotCount != 2 {
		t.Fatalf("post-delete snapshot counts public/RLS=%d/%d, want 2/2",
			publicSnapshotCount, rlsSnapshotCount)
	}
}

func TestRevocationTombstoneCannotBeDirectlyOrCascadeDeletedByTenantRole(t *testing.T) {
	pool := ephemeralMigratedDB(t)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	const orgID = "org_tenant_revocation_delete"
	seedRevocationOwners(t, pool, ctx, orgID)
	if _, err := pool.Exec(ctx,
		`INSERT INTO revoked_jwts (jti, org_id, reason)
		 VALUES ('35000000-0000-4000-8000-000000000001', $1, 'tenant_delete_probe')`,
		orgID,
	); err != nil {
		t.Fatalf("seed protected tombstone: %v", err)
	}

	// Direct child DELETE remains denied by migration 042.
	direct, err := pool.Begin(ctx)
	if err != nil {
		t.Fatalf("begin direct-delete probe: %v", err)
	}
	if _, err := direct.Exec(ctx, `SET LOCAL ROLE metricguard_app`); err != nil {
		_ = direct.Rollback(context.Background())
		t.Fatalf("set tenant role for direct-delete probe: %v", err)
	}
	if _, err := direct.Exec(ctx,
		`SELECT set_config('app.org_id', $1, true)`, orgID,
	); err != nil {
		_ = direct.Rollback(context.Background())
		t.Fatalf("set tenant org for direct-delete probe: %v", err)
	}
	_, directErr := direct.Exec(ctx, `DELETE FROM revoked_jwts WHERE org_id = $1`, orgID)
	var directPGErr *pgconn.PgError
	if !errors.As(directErr, &directPGErr) || directPGErr.Code != "42501" {
		_ = direct.Rollback(context.Background())
		t.Fatalf("tenant direct tombstone DELETE was not denied with 42501: %v", directErr)
	}
	_ = direct.Rollback(context.Background())

	// 037 intentionally lets a tenant delete its RLS-visible org row. That
	// parent delete may cascade ordinary tenant data, but migration 042 must no
	// longer let it bypass the revoked_jwts DELETE denial.
	parent, err := pool.Begin(ctx)
	if err != nil {
		t.Fatalf("begin parent-delete probe: %v", err)
	}
	defer func() { _ = parent.Rollback(context.Background()) }()
	if _, err := parent.Exec(ctx, `SET LOCAL ROLE metricguard_app`); err != nil {
		t.Fatalf("set tenant role for parent-delete probe: %v", err)
	}
	if _, err := parent.Exec(ctx,
		`SELECT set_config('app.org_id', $1, true)`, orgID,
	); err != nil {
		t.Fatalf("set tenant org for parent-delete probe: %v", err)
	}
	if _, err := parent.Exec(ctx, `DELETE FROM orgs WHERE org_id = $1`, orgID); err != nil {
		t.Fatalf("delete tenant-visible parent org: %v", err)
	}
	if err := parent.Commit(ctx); err != nil {
		t.Fatalf("commit tenant parent deletion: %v", err)
	}

	var tombstones int
	if err := pool.QueryRow(ctx,
		`SELECT COUNT(*) FROM revoked_jwts WHERE org_id = $1`, orgID,
	).Scan(&tombstones); err != nil {
		t.Fatalf("count tombstone after tenant parent deletion: %v", err)
	}
	if tombstones != 1 {
		t.Fatalf("tenant parent deletion retained %d tombstones, want 1", tombstones)
	}
}

func TestRevocationSnapshotSequenceIsAllocatedInCommitOrder(t *testing.T) {
	pool := ephemeralMigratedDB(t)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	seedRevocationOwners(t, pool, ctx, "org_commit_a", "org_commit_b")

	txA, err := pool.Begin(ctx)
	if err != nil {
		t.Fatalf("begin transaction A: %v", err)
	}
	defer func() { _ = txA.Rollback(context.Background()) }()

	var sequenceA int64
	if err := txA.QueryRow(ctx,
		`INSERT INTO revoked_jwts (jti, org_id, reason)
		 VALUES ('00000000-0000-4000-8000-000000000001', 'org_commit_a', 'test')
		 RETURNING sequence`,
	).Scan(&sequenceA); err != nil {
		t.Fatalf("insert transaction A revocation: %v", err)
	}

	txB, err := pool.Begin(ctx)
	if err != nil {
		t.Fatalf("begin transaction B: %v", err)
	}
	defer func() { _ = txB.Rollback(context.Background()) }()
	var backendB int32
	if err := txB.QueryRow(ctx, `SELECT pg_backend_pid()`).Scan(&backendB); err != nil {
		t.Fatalf("read transaction B backend pid: %v", err)
	}

	type insertResult struct {
		sequence int64
		err      error
	}
	started := make(chan struct{})
	result := make(chan insertResult, 1)
	go func() {
		close(started)
		var sequence int64
		err := txB.QueryRow(ctx,
			`INSERT INTO revoked_jwts (jti, org_id, reason)
			 VALUES ('00000000-0000-4000-8000-000000000002', 'org_commit_b', 'test')
			 RETURNING sequence`,
		).Scan(&sequence)
		if err == nil {
			err = txB.Commit(ctx)
		}
		result <- insertResult{sequence: sequence, err: err}
	}()
	<-started

	// These are different orgs, so transaction B can lock its own license row
	// while A remains open. It must then block on the global singleton before
	// consuming nextval(), preserving cross-org commit order.
	deadline := time.Now().Add(5 * time.Second)
	for {
		select {
		case early := <-result:
			t.Fatalf("transaction B completed before A committed: %+v", early)
		default:
		}
		var waitType string
		if err := pool.QueryRow(ctx,
			`SELECT COALESCE(wait_event_type, '')
			 FROM pg_stat_activity
			 WHERE pid = $1`, backendB,
		).Scan(&waitType); err != nil {
			t.Fatalf("inspect transaction B wait state: %v", err)
		}
		if waitType == "Lock" {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("transaction B did not reach the singleton lock; wait_type=%q", waitType)
		}
		time.Sleep(10 * time.Millisecond)
	}

	var lastAllocated int64
	if err := pool.QueryRow(ctx,
		`SELECT last_value FROM revoked_jwts_sequence_seq`,
	).Scan(&lastAllocated); err != nil {
		t.Fatalf("read sequence while transaction B waits: %v", err)
	}
	if lastAllocated != sequenceA {
		t.Fatalf("transaction B consumed sequence before lock: last=%d sequenceA=%d",
			lastAllocated, sequenceA)
	}

	if err := txA.Commit(ctx); err != nil {
		t.Fatalf("commit transaction A: %v", err)
	}
	var committedB insertResult
	select {
	case committedB = <-result:
	case <-ctx.Done():
		t.Fatalf("transaction B did not complete after A committed: %v", ctx.Err())
	}
	if committedB.err != nil {
		t.Fatalf("insert/commit transaction B: %v", committedB.err)
	}
	if committedB.sequence <= sequenceA {
		t.Fatalf("commit-ordered sequences A=%d B=%d", sequenceA, committedB.sequence)
	}

	var generation int64
	if err := pool.QueryRow(ctx,
		`SELECT generation FROM revocation_snapshot_state WHERE singleton = TRUE`,
	).Scan(&generation); err != nil {
		t.Fatalf("read committed generation: %v", err)
	}
	if generation != committedB.sequence {
		t.Fatalf("generation=%d, want latest committed sequence=%d",
			generation, committedB.sequence)
	}

	rows, err := pool.Query(ctx,
		`SELECT sequence FROM revoked_jwts
		 WHERE sequence <= $1 ORDER BY sequence`, generation,
	)
	if err != nil {
		t.Fatalf("read committed snapshot rows: %v", err)
	}
	defer rows.Close()
	var got []int64
	for rows.Next() {
		var sequence int64
		if err := rows.Scan(&sequence); err != nil {
			t.Fatalf("scan committed snapshot row: %v", err)
		}
		got = append(got, sequence)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("iterate committed snapshot rows: %v", err)
	}
	if len(got) != 2 || got[0] != sequenceA || got[1] != committedB.sequence {
		t.Fatalf("complete generation %d contains sequences %v", generation, got)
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
	validate := string(validateBytes)
	for _, forbidden := range []string{"delete the legacy row", "re-derive its jti"} {
		if strings.Contains(validate, forbidden) {
			t.Fatalf("pending/043 contains unsafe legacy-tombstone advice %q", forbidden)
		}
	}
	for _, required := range []string{
		"revoked_jwts_legacy_archive",
		"at least 38 days old",
		"do not delete or rewrite it",
		"legacy non-canonical revocation tombstones remain",
	} {
		if !strings.Contains(validate, required) {
			t.Fatalf("pending/043 lacks safe legacy-tombstone procedure %q", required)
		}
	}
	if _, err := os.Stat(
		"../../migrations/043_validate_revoked_jwts_jti_canonical.sql"); err == nil {
		t.Fatal("the VALIDATE step must NOT be an auto-applied migration")
	}
}

func TestRevocationMigrationPreservesAndArchivesLegacyTombstone(t *testing.T) {
	pool := ephemeralMigratedDBWithSkippedMigrations(t, map[string]bool{
		"042_revocation_snapshot_sequence.sql": true,
	})
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	const (
		orgID  = "org_legacy_jti_archive"
		jti    = "legacy:jti:must-remain-byte-exact"
		reason = "pre-hardening revocation"
	)
	revokedAt := time.Date(2026, time.June, 1, 2, 3, 4, 5000, time.UTC)
	seedRevocationOwners(t, pool, ctx, orgID)
	if _, err := pool.Exec(ctx,
		`INSERT INTO revoked_jwts (jti, org_id, revoked_at, reason)
		 VALUES ($1, $2, $3, $4)`, jti, orgID, revokedAt, reason,
	); err != nil {
		t.Fatalf("seed legacy revocation: %v", err)
	}

	upBytes, err := os.ReadFile("../../migrations/042_revocation_snapshot_sequence.sql")
	if err != nil {
		t.Fatalf("read migration 042: %v", err)
	}
	if _, err := pool.Exec(ctx, string(upBytes)); err != nil {
		t.Fatalf("apply migration 042 with legacy JTI: %v", err)
	}

	var (
		liveOrg, liveReason, archivedOrg, archivedReason string
		liveRevokedAt, archivedRevokedAt, archivedAt     time.Time
		liveSequence, archivedSequence                   int64
	)
	if err := pool.QueryRow(ctx,
		`SELECT org_id, revoked_at, reason, sequence
		 FROM revoked_jwts WHERE jti = $1`, jti,
	).Scan(&liveOrg, &liveRevokedAt, &liveReason, &liveSequence); err != nil {
		t.Fatalf("read preserved legacy tombstone: %v", err)
	}
	if err := pool.QueryRow(ctx,
		`SELECT org_id, revoked_at, reason, sequence, archived_at
		 FROM revoked_jwts_legacy_archive WHERE jti = $1`, jti,
	).Scan(
		&archivedOrg, &archivedRevokedAt, &archivedReason, &archivedSequence, &archivedAt,
	); err != nil {
		t.Fatalf("read archived legacy tombstone: %v", err)
	}
	if liveOrg != orgID || liveReason != reason || !liveRevokedAt.Equal(revokedAt) ||
		liveSequence <= 0 || archivedOrg != liveOrg || archivedReason != liveReason ||
		!archivedRevokedAt.Equal(liveRevokedAt) || archivedSequence != liveSequence ||
		archivedAt.IsZero() {
		t.Fatalf(
			"legacy source/archive mismatch live=%q/%v/%q/%d archived=%q/%v/%q/%d/%v",
			liveOrg, liveRevokedAt, liveReason, liveSequence,
			archivedOrg, archivedRevokedAt, archivedReason, archivedSequence, archivedAt,
		)
	}

	var validated bool
	if err := pool.QueryRow(ctx,
		`SELECT convalidated FROM pg_constraint
		 WHERE conname = 'revoked_jwts_jti_canonical_uuid'
		   AND conrelid = 'public.revoked_jwts'::regclass`,
	).Scan(&validated); err != nil {
		t.Fatalf("read canonical constraint status: %v", err)
	}
	if validated {
		t.Fatal("canonical constraint unexpectedly validated with a legacy row present")
	}

	_, badInsertErr := pool.Exec(ctx,
		`INSERT INTO revoked_jwts (jti, org_id, reason)
		 VALUES ('another:legacy:jti', $1, 'must_fail')`, orgID,
	)
	var badInsertPG *pgconn.PgError
	if !errors.As(badInsertErr, &badInsertPG) || badInsertPG.Code != "23514" {
		t.Fatalf("new non-canonical JTI was not rejected with 23514: %v", badInsertErr)
	}
	if _, err := pool.Exec(ctx,
		`INSERT INTO revoked_jwts (jti, org_id, reason)
		 VALUES ('36000000-0000-4000-8000-000000000001', $1, 'canonical')`, orgID,
	); err != nil {
		t.Fatalf("new canonical JTI was rejected: %v", err)
	}

	validateBytes, err := os.ReadFile(
		"../../migrations/pending/043_validate_revoked_jwts_jti_canonical.sql")
	if err != nil {
		t.Fatalf("read pending migration 043: %v", err)
	}
	_, validateErr := pool.Exec(ctx, string(validateBytes))
	var validatePG *pgconn.PgError
	if !errors.As(validateErr, &validatePG) || validatePG.Code != "23514" ||
		!strings.Contains(validatePG.Message, "legacy non-canonical revocation tombstones remain") {
		t.Fatalf("pending 043 did not fail closed on the preserved row: %v", validateErr)
	}

	restricted, err := pool.Begin(ctx)
	if err != nil {
		t.Fatalf("begin archive privilege probe: %v", err)
	}
	defer func() { _ = restricted.Rollback(context.Background()) }()
	if _, err := restricted.Exec(ctx, `SET LOCAL ROLE metricguard_app`); err != nil {
		t.Fatalf("set tenant role for archive probe: %v", err)
	}
	var ignored string
	archiveReadErr := restricted.QueryRow(ctx,
		`SELECT jti FROM revoked_jwts_legacy_archive LIMIT 1`,
	).Scan(&ignored)
	var archiveReadPG *pgconn.PgError
	if !errors.As(archiveReadErr, &archiveReadPG) || archiveReadPG.Code != "42501" {
		t.Fatalf("tenant role could read master-only legacy archive: %v", archiveReadErr)
	}
}

func TestLicenseJWTIdentityMigrationRequiresExplicitClosure(t *testing.T) {
	rolloutBytes, err := os.ReadFile("../../migrations/044_license_jwt_identity.sql")
	if err != nil {
		t.Fatalf("read migration 044: %v", err)
	}
	closureBytes, err := os.ReadFile(
		"../../migrations/pending/045_validate_license_jwt_identity.sql",
	)
	if err != nil {
		t.Fatalf("read pending migration 045: %v", err)
	}
	rollout := string(rolloutBytes)
	closure := string(closureBytes)
	for _, required := range []string{
		"ADD COLUMN IF NOT EXISTS jwt_jti TEXT",
		"licenses_jwt_jti_canonical_uuid",
		"CREATE UNIQUE INDEX IF NOT EXISTS idx_licenses_jwt_jti",
		"CREATE TABLE IF NOT EXISTS public.license_revocation_gaps",
		"REVOKE ALL ON TABLE public.license_revocation_gaps FROM metricguard_app",
	} {
		if !strings.Contains(rollout, required) {
			t.Fatalf("044 migration missing rollout contract %q", required)
		}
	}
	if strings.Contains(rollout, "licenses_jwt_identity_pair") {
		t.Fatal("044 must remain rolling-deploy compatible; pair enforcement belongs in pending/045")
	}
	for _, required := range []string{
		"WHERE (jwt_token_enc IS NULL) <> (jwt_jti IS NULL)",
		"license JWT ciphertext/JTI backfill is incomplete",
		"ADD CONSTRAINT licenses_jwt_identity_pair",
		"VALIDATE CONSTRAINT licenses_jwt_identity_pair",
		"CREATE OR REPLACE FUNCTION public.enforce_license_jwt_identity_rotation()",
		"CREATE TRIGGER licenses_jwt_identity_rotation_guard",
		"license JWT ciphertext and canonical JTI must change together",
		"verify its signature/subject with the issuing signer",
		"Do not invent a JTI",
	} {
		if !strings.Contains(closure, required) {
			t.Fatalf("pending/045 migration missing closure contract %q", required)
		}
	}
	if _, err := os.Stat("../../migrations/045_validate_license_jwt_identity.sql"); err == nil {
		t.Fatal("045 closure must NOT be auto-applied before the backfill preflight")
	}
}

func TestLicenseJWTIdentityMigrationBackfillsBeforePairEnforcement_DB(t *testing.T) {
	pool := ephemeralMigratedDBWithSkippedMigrations(t, map[string]bool{
		"044_license_jwt_identity.sql": true,
	})
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	const (
		legacyOrg = "org_jti_migration_legacy"
		secondOrg = "org_jti_migration_second"
		firstJTI  = "44000000-0000-4000-8000-000000000001"
		secondJTI = "44000000-0000-4000-8000-000000000002"
		thirdJTI  = "44000000-0000-4000-8000-000000000003"
	)
	for _, orgID := range []string{legacyOrg, secondOrg} {
		if _, err := pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1)`, orgID); err != nil {
			t.Fatalf("seed org %s: %v", orgID, err)
		}
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO licenses (
			key_hash, org_id, tier, expires_at, active, jwt_token_enc
		) VALUES (digest('migration-legacy', 'sha256'), $1, 'enterprise',
			NOW() + INTERVAL '30 days', TRUE, $2)`, legacyOrg, []byte("legacy-ciphertext"),
	); err != nil {
		t.Fatalf("seed pre-044 encrypted license: %v", err)
	}

	rolloutBytes, err := os.ReadFile("../../migrations/044_license_jwt_identity.sql")
	if err != nil {
		t.Fatalf("read migration 044: %v", err)
	}
	if _, err := pool.Exec(ctx, string(rolloutBytes)); err != nil {
		t.Fatalf("044 must accept legacy ciphertext pending backfill: %v", err)
	}

	closureBytes, err := os.ReadFile(
		"../../migrations/pending/045_validate_license_jwt_identity.sql",
	)
	if err != nil {
		t.Fatalf("read pending migration 045: %v", err)
	}
	_, closureErr := pool.Exec(ctx, string(closureBytes))
	var closurePG *pgconn.PgError
	if !errors.As(closureErr, &closurePG) || closurePG.Code != "23514" ||
		!strings.Contains(closurePG.Message, "backfill is incomplete") {
		t.Fatalf("045 did not fail closed on legacy ciphertext without identity: %v", closureErr)
	}

	_, invalidErr := pool.Exec(ctx,
		`UPDATE licenses SET jwt_jti = 'NOT-A-CANONICAL-JTI' WHERE org_id = $1`, legacyOrg,
	)
	var invalidPG *pgconn.PgError
	if !errors.As(invalidErr, &invalidPG) || invalidPG.Code != "23514" {
		t.Fatalf("044 accepted non-canonical persisted JTI: %v", invalidErr)
	}
	if _, err := pool.Exec(ctx,
		`UPDATE licenses SET jwt_jti = $1 WHERE org_id = $2`, firstJTI, legacyOrg,
	); err != nil {
		t.Fatalf("persist verified legacy identity: %v", err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO licenses (
			key_hash, org_id, tier, expires_at, active, jwt_token_enc, jwt_jti
		) VALUES (digest('migration-second', 'sha256'), $1, 'enterprise',
			NOW() + INTERVAL '30 days', TRUE, $2, $3)`,
		secondOrg, []byte("second-ciphertext"), secondJTI,
	); err != nil {
		t.Fatalf("seed second identity: %v", err)
	}
	_, duplicateErr := pool.Exec(ctx,
		`UPDATE licenses SET jwt_jti = $1 WHERE org_id = $2`, firstJTI, secondOrg,
	)
	var duplicatePG *pgconn.PgError
	if !errors.As(duplicateErr, &duplicatePG) || duplicatePG.Code != "23505" {
		t.Fatalf("044 accepted duplicate persisted JTI: %v", duplicateErr)
	}

	if _, err := pool.Exec(ctx, string(closureBytes)); err != nil {
		t.Fatalf("apply 045 after zero-row pair preflight: %v", err)
	}
	var validated bool
	if err := pool.QueryRow(ctx, `
		SELECT convalidated
		FROM pg_constraint
		WHERE conname = 'licenses_jwt_identity_pair'
		  AND conrelid = 'public.licenses'::regclass`,
	).Scan(&validated); err != nil {
		t.Fatalf("read pair constraint state: %v", err)
	}
	if !validated {
		t.Fatal("045 left licenses_jwt_identity_pair unvalidated")
	}
	_, mismatchedUpdateErr := pool.Exec(ctx,
		`UPDATE licenses SET jwt_token_enc = NULL WHERE org_id = $1`, legacyOrg,
	)
	var mismatchPG *pgconn.PgError
	if !errors.As(mismatchedUpdateErr, &mismatchPG) || mismatchPG.Code != "23514" {
		t.Fatalf("validated pair constraint accepted ciphertext/JTI mismatch: %v", mismatchedUpdateErr)
	}
	_, staleWriterErr := pool.Exec(ctx,
		`UPDATE licenses SET jwt_token_enc = $1 WHERE org_id = $2`,
		[]byte("old-writer-replacement"), secondOrg,
	)
	var staleWriterPG *pgconn.PgError
	if !errors.As(staleWriterErr, &staleWriterPG) || staleWriterPG.Code != "23514" ||
		!strings.Contains(staleWriterPG.Message, "must change together") {
		t.Fatalf("045 accepted ciphertext-only stale-writer rotation: %v", staleWriterErr)
	}
	_, identityOnlyErr := pool.Exec(ctx,
		`UPDATE licenses SET jwt_jti = $1 WHERE org_id = $2`, thirdJTI, secondOrg,
	)
	var identityOnlyPG *pgconn.PgError
	if !errors.As(identityOnlyErr, &identityOnlyPG) || identityOnlyPG.Code != "23514" {
		t.Fatalf("045 accepted identity-only mutation: %v", identityOnlyErr)
	}
	if _, err := pool.Exec(ctx, `
		UPDATE licenses
		SET jwt_token_enc = $1, jwt_jti = $2
		WHERE org_id = $3`, []byte("supported-joint-rotation"), thirdJTI, secondOrg,
	); err != nil {
		t.Fatalf("045 rejected supported joint ciphertext/JTI rotation: %v", err)
	}
}

func TestRevocationRoutesShareProbeLimiterWithoutLicenseAuth(t *testing.T) {
	body, err := os.ReadFile("main.go")
	if err != nil {
		t.Fatalf("read main.go: %v", err)
	}
	source := string(body)
	legacyRoute := "r.With(middleware.RateLimitByIP(licenseRevocationLimiter)).\n" +
		"\t\t\tGet(\"/license/revoked-jtis\", licenseH.RevokedJTIs)"
	signedRoute := "r.With(middleware.RateLimitByIP(licenseRevocationLimiter)).\n" +
		"\t\t\tGet(\"/license/revocation-snapshot\", licenseH.RevocationSnapshot)"
	if !strings.Contains(source, legacyRoute) || !strings.Contains(source, signedRoute) {
		t.Fatal("both public revocation routes must share the bounded IP limiter")
	}
	if !strings.Contains(source,
		"licenseRevocationLimiter := middleware.NewIPRateLimiter(128, time.Minute)") {
		t.Fatal("revocation limiter must permit two complete 64-page resyncs per minute")
	}
	for _, path := range []string{"/license/revoked-jtis", "/license/revocation-snapshot"} {
		if strings.Contains(source,
			"With(middleware.LicenseAuth(auth)).Get(\""+path+"\"") {
			t.Fatalf("%s must remain public", path)
		}
	}
}
