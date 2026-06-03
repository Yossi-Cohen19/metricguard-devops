// Audit batch rank=35 (R934-followup infra-metricguard audit, HIGH).
//
// One-shot backfill for findings.label_name. Replaces migration 012's
// inline UPDATE-JOIN, which paginated everything in a single statement
// that scaled with sarif_reports row count: on staging it took ~3 minutes,
// blowing past the migration Job's activeDeadlineSeconds=120 ceiling and
// failing every deploy after the row count crossed a threshold.
//
// This binary keyset-cursors over sarif_reports.id in 1 000-row batches,
// commits per batch (so a mid-run restart resumes near where it stopped),
// and sleeps 100 ms between batches to give other tenants' SARIF uploads
// pgxpool slots. The COALESCE(NULLIF(f.label_name,''))='' guard from the
// original migration is preserved so re-runs are idempotent.
//
// Invocation: rendered as a separate manually-applied K8s Job
// (deploy/charts/metricguard-api/templates/backfill-label-name-job.yaml),
// NOT a Helm pre-install/pre-upgrade hook — multi-minute runtime cannot
// fail a deploy that way. The migration-job's 120s ActiveDeadline never
// applies here.

package main

import (
	"context"
	"flag"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/metricguard/api/internal/config"
)

const (
	defaultBatchSize     = 1000
	defaultSleepDuration = 100 * time.Millisecond
	// Per-batch tx timeout. The UPDATE runs over the JSONB blobs of at
	// most batchSize sarif_reports rows; the JSONB blobs are 1 MiB-cap
	// (free) or 50 MiB-cap (Enterprise) each. 5 minutes is generous
	// even for an all-Enterprise batch.
	perBatchTimeout = 5 * time.Minute
)

// backfillUpdate is the per-batch UPDATE. The reports CTE walks a keyset
// cursor over sarif_reports.id; the LATERAL join extracts every result's
// fingerprint + label, and the outer UPDATE only touches findings whose
// label_name is still empty (idempotency guard preserved from
// migration 012). Returns the count of rows actually updated.
const backfillUpdate = `
WITH next_batch AS (
    SELECT id
    FROM sarif_reports
    WHERE id > $1::uuid
    ORDER BY id
    LIMIT $2
),
extracted AS (
    SELECT
        sr.id AS report_id,
        result -> 'fingerprints' ->> 'metricguardFingerprint/v1' AS fingerprint,
        COALESCE(
            result -> 'properties' -> 'metricguard' ->> 'label_name',
            result -> 'properties' -> 'metricguard' ->> 'label_or_tag_name'
        ) AS label
    FROM sarif_reports sr
    CROSS JOIN LATERAL jsonb_array_elements(sr.raw_report -> 'runs') AS run
    CROSS JOIN LATERAL jsonb_array_elements(run -> 'results') AS result
    WHERE sr.id IN (SELECT id FROM next_batch)
      AND sr.raw_report ? 'runs'
),
upd AS (
    UPDATE findings AS f
    SET label_name = COALESCE(NULLIF(extracted.label, ''), f.label_name)
    FROM extracted
    WHERE f.report_id = extracted.report_id
      AND f.fingerprint = extracted.fingerprint
      AND COALESCE(f.label_name, '') = ''
      AND extracted.label IS NOT NULL
      AND extracted.label <> ''
    RETURNING f.id
)
SELECT
    (SELECT MAX(id)::text FROM next_batch)               AS max_report_id,
    (SELECT COUNT(*) FROM next_batch)                    AS batch_size,
    (SELECT COUNT(*) FROM upd)                           AS rows_updated
`

func main() {
	jsonHandler := slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo})
	log := slog.New(jsonHandler)

	batchSize := flag.Int("batch", defaultBatchSize, "rows per batch (keyset cursor LIMIT)")
	sleep := flag.Duration("sleep", defaultSleepDuration, "sleep between batches")
	maxBatches := flag.Int("max-batches", 0, "stop after N batches (0 = no limit; used for canary runs)")
	startAfter := flag.String("start-after", "00000000-0000-0000-0000-000000000000", "resume from a known cursor (uuid)")
	flag.Parse()

	cfg, err := config.Load()
	if err != nil {
		log.Error("config load failed", "error", err)
		os.Exit(1)
	}

	// Honor SIGTERM so a K8s Job timeout / manual delete walks out
	// cleanly — the per-batch context is the cancellation surface; the
	// cursor advances per commit so a mid-run kill resumes from the
	// last committed batch.
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()

	// pgxpool keeps the connection footprint small for a one-shot Job —
	// we only ever issue one statement at a time, so MaxConns=2 is
	// enough for retries.
	poolCfg, err := pgxpool.ParseConfig(cfg.DSN())
	if err != nil {
		log.Error("parse dsn failed", "error", err)
		os.Exit(1)
	}
	poolCfg.MaxConns = 2
	poolCfg.MinConns = 1
	poolCfg.MaxConnLifetime = 30 * time.Minute
	poolCfg.MaxConnIdleTime = 5 * time.Minute

	pool, err := pgxpool.NewWithConfig(ctx, poolCfg)
	if err != nil {
		log.Error("db connect failed", "error", err)
		os.Exit(1)
	}
	defer pool.Close()

	if err := pool.Ping(ctx); err != nil {
		log.Error("db ping failed", "error", err)
		os.Exit(1)
	}
	log.Info("backfill starting",
		"host", cfg.DBHost,
		"db", cfg.DBName,
		"batch_size", *batchSize,
		"sleep", sleep.String(),
		"start_after", *startAfter,
	)

	cursor := *startAfter
	var totalBatches, totalReports, totalUpdates int
	start := time.Now()

	for {
		if ctx.Err() != nil {
			log.Warn("backfill interrupted", "cursor", cursor)
			break
		}
		if *maxBatches > 0 && totalBatches >= *maxBatches {
			log.Info("max-batches reached", "cursor", cursor)
			break
		}

		batchCtx, batchCancel := context.WithTimeout(ctx, perBatchTimeout)
		var (
			nextCursor any
			seen       int
			updated    int
		)
		err := pool.QueryRow(batchCtx, backfillUpdate, cursor, *batchSize).
			Scan(&nextCursor, &seen, &updated)
		batchCancel()
		if err != nil {
			log.Error("batch failed", "error", err, "cursor", cursor, "batches_done", totalBatches)
			os.Exit(1)
		}

		totalBatches++
		totalReports += seen
		totalUpdates += updated

		if seen == 0 {
			log.Info("backfill complete (cursor exhausted)",
				"batches", totalBatches,
				"reports_visited", totalReports,
				"rows_updated", totalUpdates,
				"elapsed", time.Since(start).String(),
			)
			break
		}

		// nextCursor is sql NULL when batch_size = 0, but we already
		// branched on seen==0 above. Coerce to string for the next
		// iteration; on the rare race where a batch returns rows but
		// max_report_id is NULL, treat as terminator.
		switch v := nextCursor.(type) {
		case string:
			cursor = v
		default:
			log.Info("cursor resolved to non-string — terminating", "type_value", v)
			return
		}

		log.Info("batch complete",
			"batch", totalBatches,
			"reports_visited", seen,
			"rows_updated", updated,
			"cursor", cursor,
		)

		// Give other tenants' SARIF uploads pgxpool slots between
		// batches. respect ctx so SIGTERM still walks out fast.
		select {
		case <-ctx.Done():
		case <-time.After(*sleep):
		}
	}

	log.Info("backfill finished",
		"batches", totalBatches,
		"reports_visited", totalReports,
		"rows_updated", totalUpdates,
		"elapsed", time.Since(start).String(),
	)
}
