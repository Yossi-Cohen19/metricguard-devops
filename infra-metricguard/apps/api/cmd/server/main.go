package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"sort"
	"strings"
	"syscall"
	"time"

	"github.com/go-chi/chi/v5"
	chimw "github.com/go-chi/chi/v5/middleware"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/prometheus/client_golang/prometheus/promhttp"
	"github.com/stripe/stripe-go/v82"

	"github.com/metricguard/api/internal/config"
	"github.com/metricguard/api/internal/handler"
	"github.com/metricguard/api/internal/integration"
	"github.com/metricguard/api/internal/license"
	// Side-effect import: registers all Prometheus collectors on the default
	// registry so promhttp.Handler() returns them on the :9090 listener.
	_ "github.com/metricguard/api/internal/metrics"
	"github.com/metricguard/api/internal/middleware"
)

// Version is the SaaS API release identifier, injected at build time via
// `go build -ldflags "-X main.Version=<vX.Y.Z>"` from the Dockerfile's
// MG_VERSION ARG (which deploy-api.yml derives from
// infra-metricguard/apps/api/VERSION). Reads as "dev" when built by hand
// without ldflags so local `go run ./cmd/server` still works (H4 audit
// Issue 8).
var Version = "dev"

func main() {
	jsonHandler := slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo})
	log := slog.New(middleware.NewMaskingHandler(jsonHandler))

	cfg, err := config.Load()
	if err != nil {
		log.Error("failed to load config", "error", err)
		os.Exit(1)
	}

	if err := cfg.Validate(log); err != nil {
		log.Error("config validation failed — refusing to start", "error", err)
		os.Exit(1)
	}

	// G2-Issue-18: stripe.Key is a package-level mutable global in
	// stripe-go. Setting it inside NewBillingHandler made every test
	// that constructed a handler silently mutate the same global; a
	// second handler with a different key would clobber the first.
	// Set it once here, at the top of main(), right after config load.
	if cfg.StripeSecretKey != "" {
		stripe.Key = cfg.StripeSecretKey
	}

	// Database connection pool
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	poolConfig, err := pgxpool.ParseConfig(cfg.DSN())
	if err != nil {
		log.Error("failed to parse database config", "error", err)
		os.Exit(1)
	}
	poolConfig.MaxConns = 25
	poolConfig.MinConns = 5
	poolConfig.MaxConnLifetime = 30 * time.Minute
	poolConfig.MaxConnIdleTime = 5 * time.Minute

	pool, err := pgxpool.NewWithConfig(ctx, poolConfig)
	if err != nil {
		log.Error("failed to connect to database", "error", err)
		os.Exit(1)
	}
	defer pool.Close()

	if err := pool.Ping(ctx); err != nil {
		log.Error("database ping failed", "error", err)
		os.Exit(1)
	}
	log.Info("database connected", "host", cfg.DBHost, "db", cfg.DBName)

	// --migrate: run SQL migrations and exit
	if len(os.Args) > 1 && os.Args[1] == "--migrate" {
		if err := runMigrations(ctx, pool, log); err != nil {
			log.Error("migration failed", "error", err)
			os.Exit(1)
		}
		log.Info("migrations completed successfully")
		os.Exit(0)
	}

	// Integration clients
	clerkClient := integration.NewClerkClient(cfg.ClerkSecretKey)
	jiraClient := integration.NewJiraClient(cfg.JiraBaseURL, cfg.JiraEmail, cfg.JiraToken, cfg.JiraProject)
	slackClient := integration.NewSlackClient(cfg.SlackWebhook)
	notifier := integration.NewNotifier(jiraClient, slackClient, log)
	founderAlerts := integration.NewFounderAlerts(cfg.FounderSlackWebhook, log)

	// License signer — Ed25519 PEM from env, or an ephemeral dev keypair
	// (with the matching public key logged so the CLI can verify locally).
	var signer *license.Signer
	if cfg.JWTPrivateKeyPEM != "" {
		signer, err = license.LoadSignerFromPEM([]byte(cfg.JWTPrivateKeyPEM))
		if err != nil {
			log.Error("failed to load JWT signer from MG_JWT_PRIVATE_KEY_PEM", "error", err)
			os.Exit(1)
		}
		log.Info("JWT signer loaded from MG_JWT_PRIVATE_KEY_PEM")
	} else {
		signer, err = license.GenerateDevSigner(log)
		if err != nil {
			log.Error("failed to generate dev JWT keypair", "error", err)
			os.Exit(1)
		}
	}
	if err := signer.ConfigureRevocationEnvironment(cfg.Env); err != nil {
		log.Error("failed to configure signed revocation issuer", "error", err)
		os.Exit(1)
	}

	// Envelope crypto for recoverable secrets at rest (B-1): license JWTs and
	// per-tenant integration secrets. Non-dev requires MG_CRYPTO_DEK (enforced
	// in config.Validate); dev falls back to an ephemeral key (warned) so local
	// runs work, mirroring the JWT signer. Fails closed on a malformed key.
	cryptoEngine, err := buildCrypto(cfg, log)
	if err != nil {
		log.Error("failed to initialise secrets crypto", "error", err)
		os.Exit(1)
	}

	// B-2 RLS: an optional second pool as the non-BYPASSRLS request role. When
	// MG_DB_APP_USER is set, tenant handlers run as this role with SET LOCAL
	// app.org_id so the database enforces tenant isolation; otherwise scoping is
	// inert and `scopedDB` is just the master pool (identical behavior to today).
	//
	// Audit batch rank=32 — the request-role pool now uses the same
	// ParseConfig + tuning + NewWithConfig pattern as the master pool above,
	// so the pgx default (MaxConns = max(4, NumCPU())) does not silently cap
	// tenant concurrency at 4 on a small node. Tenant traffic is the hot path
	// and should match the master pool's headroom (25 conns) with the same
	// lifetime ceilings.
	var appPool *pgxpool.Pool
	if cfg.AppDBUser != "" {
		appPoolConfig, perr := pgxpool.ParseConfig(cfg.AppDSN())
		if perr != nil {
			log.Error("failed to parse RLS request-role pool config", "error", perr)
			os.Exit(1)
		}
		appPoolConfig.MaxConns = 25
		appPoolConfig.MinConns = 5
		appPoolConfig.MaxConnLifetime = 30 * time.Minute
		appPoolConfig.MaxConnIdleTime = 5 * time.Minute
		appPool, err = pgxpool.NewWithConfig(ctx, appPoolConfig)
		if err != nil {
			log.Error("failed to connect RLS request-role pool", "error", err)
			os.Exit(1)
		}
		defer appPool.Close()
		log.Info("RLS request-role pool configured", "user", cfg.AppDBUser,
			"max_conns", appPoolConfig.MaxConns, "min_conns", appPoolConfig.MinConns)
	}
	// INFRA-004: when RLS enforcement is required, refuse to fall back to the
	// BYPASSRLS master pool for tenant handlers. config.Validate already gates
	// this in non-dev; this is the belt-and-suspenders startup check.
	if cfg.RequireRLS && appPool == nil {
		log.Error("MG_REQUIRE_RLS set but no RLS request-role pool (MG_DB_APP_USER) configured — refusing to serve tenant traffic on the BYPASSRLS master pool")
		os.Exit(1)
	}
	scopedDB := handler.NewScopedDB(appPool, pool)

	// Handlers. Purely org-scoped handlers (all routes behind LicenseAuth) use
	// scopedDB so RLS enforces; public/mixed/cross-org handlers (license, billing,
	// sarif, onboarding, admin) + the auth middleware use the master pool.
	// Audit batch rank=32 — Readiness now pings BOTH pools when RLS is
	// configured, so a credentials-rotation or pool-exhaustion event on
	// the request-role pool removes the pod from k8s rotation instead of
	// silently routing tenant traffic at a broken pool.
	healthH := handler.NewHealthHandler(pool, appPool)
	licenseH := handler.NewLicenseHandler(pool, log, signer, clerkClient, cryptoEngine)
	sarifH := handler.NewSARIFHandler(pool, scopedDB, log, notifier, cryptoEngine)
	billingH := handler.NewBillingHandler(cfg, pool, log, clerkClient, founderAlerts, signer, cryptoEngine)
	creditsH := handler.NewCreditsHandler(scopedDB, log)
	// couponsH stays on the master (bypass) pool: Redeem enforces a GLOBAL
	// max_redemptions cap (a cross-org COUNT over coupon_redemptions) and the
	// handler also serves the no-org-context admin /admin/coupons/{code}/stats
	// route — both break under per-org RLS. Redemption writes still set org_id
	// explicitly (app-layer correct).
	couponsH := handler.NewCouponsHandler(pool, log)
	findingsH := handler.NewFindingsHandler(scopedDB, log, jiraClient)
	onboardingH := handler.NewOnboardingHandler(
		pool, log, clerkClient, founderAlerts, signer, cryptoEngine,
		cfg.ClerkWebhookSecret, cfg.InternalProvisionToken, cfg.ClerkTestModeAllow,
	)
	integrationsH := handler.NewIntegrationsHandler(scopedDB, log, cryptoEngine, cfg.InternalProvisionToken)
	orgSettingsH := handler.NewOrgSettingsHandler(scopedDB, log, cfg.InternalProvisionToken)
	baselineH := handler.NewBaselineHandler(scopedDB, log)
	policyH := handler.NewPolicyHandler(scopedDB, log, cfg.InternalProvisionToken)
	adminH := handler.NewAdminHandlerWithLicenseSync(pool, log, clerkClient, signer, cryptoEngine)

	// Log integration status
	log.Info("integrations configured",
		"stripe", cfg.StripeSecretKey != "",
		"jira", jiraClient.Enabled(),
		"slack", slackClient.Enabled(),
	)

	// Router
	r := chi.NewRouter()

	// Global middleware
	r.Use(chimw.RequestID)
	r.Use(chimw.RealIP)
	// G1-22: MaskedRecoverer routes panics through the slog logger
	// (wrapped in MaskingHandler) so a stack frame carrying a Stripe
	// secret / license key / customer source-code excerpt never lands
	// in stderr un-redacted. Replaces chimw.Recoverer.
	r.Use(middleware.MaskedRecoverer(log))
	r.Use(chimw.Timeout(30 * time.Second))
	r.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			// G1-13: single-origin CORS for `cfg.FrontendURL`. Vary:
			// Origin keeps CDN caches from poisoning cross-origin
			// responses. Expose-Headers surfaces X-MG-Deprecated so a
			// future browser-direct call from the dashboard can read
			// the legacy-key warning.
			w.Header().Set("Access-Control-Allow-Origin", cfg.FrontendURL)
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type, X-License-Key, X-Admin-User-ID, X-Admin-Secret, X-MG-Reservation-Id")
			w.Header().Set("Access-Control-Expose-Headers", "X-MG-Deprecated, X-MG-Reservation-Id")
			w.Header().Set("Access-Control-Max-Age", "86400")
			w.Header().Add("Vary", "Origin")
			if r.Method == "OPTIONS" {
				w.WriteHeader(http.StatusNoContent)
				return
			}
			next.ServeHTTP(w, r)
		})
	})
	r.Use(middleware.AuditLog(log))

	// Health endpoints (unauthenticated)
	r.Get("/healthz", healthH.Liveness)
	r.Get("/readyz", healthH.Readiness)

	// /version returns the build-time-injected Version constant in
	// plaintext. SREs use this to confirm "is the new build live?"
	// without `kubectl describe pod` (H4 audit Issue 8). Public on
	// purpose — exposes the same string the OCI image label /
	// helm-history record carries; no secret material.
	r.Get("/version", handler.VersionHandler(Version))

	// Audit batch rank=13 — pre-auth probing limiter for the license endpoints.
	// 30 hits / minute / IP closes the surface against bulk key_hash / revoked_jwts
	// probing without affecting legitimate CLI usage (one JWT refresh per scan,
	// activate is one-shot, validate is rare).
	// Shared instance across the three key-bearing routes so a single attacker
	// IP cannot rotate endpoints to bypass the cap.
	licenseProbeLimiter := middleware.NewIPRateLimiter(30, time.Minute)
	// A first-run or repaired client may need up to 64 frozen-generation
	// pages. Keep the public signing/database surface bounded without letting
	// the lower shared probe budget interrupt one complete resync. Two maximum
	// resyncs per IP per minute also leave headroom for NATed clients.
	licenseRevocationLimiter := middleware.NewIPRateLimiter(128, time.Minute)

	// Audit batch rank=13 — per-org sliding-window limiters for the read-heavy
	// dashboard endpoints. 60/min covers a tab open + drill-down click pattern
	// comfortably; bulk-update gets a tighter 10/min cap because each PATCH can
	// touch 1000 findings.
	dashboardReadLimiter := middleware.NewOrgRateLimiter(60, time.Minute)
	bulkUpdateLimiter := middleware.NewOrgRateLimiter(10, time.Minute)

	// Audit batch rank=13 — per-org concurrency cap on /sarif/upload. Credits
	// gate the COUNT but not the CONCURRENCY: a single org could otherwise
	// open dozens of parallel uploads and starve the pgx pool / disk-I/O
	// across the fleet. Three concurrent uploads per org keeps a small CI
	// fleet productive while preventing pathological parallelism.
	sarifUploadConcurrency := middleware.NewOrgInflightSemaphore(3)

	// API v1
	r.Route("/api/v1", func(r chi.Router) {
		// Public: license validation + JWT refresh (CLI uses these — no
		// org-context middleware because the request itself carries the key).
		r.With(middleware.RateLimitByIP(licenseProbeLimiter)).Post("/license/validate", licenseH.Validate)
		r.With(middleware.RateLimitByIP(licenseProbeLimiter)).Post("/license/refresh", licenseH.Refresh)
		// /license/activate is the first-time-setup variant of /license/refresh.
		// The CLI's `metricguard activate <KEY>` (metricguard/core/license.py
		// `activate_license`) POSTs the license key here and caches the returned
		// JWT to ~/.metricguard/license.jwt. Pre-fix, this route didn't exist
		// and the CLI got HTTP 404 — `metricguard activate` was effectively
		// broken against the deployed SaaS. The handler is the same as
		// `/license/refresh` (look up the row, sign a JWT for the
		// org+tier, return {"token", "expires_at", "tier"}); the semantic
		// distinction is purely client-side ("I have no cached JWT" vs.
		// "my cached JWT is near expiry"). Alias so both spellings work.
		r.With(middleware.RateLimitByIP(licenseProbeLimiter)).Post("/license/activate", licenseH.Refresh)
		// Keep the released timestamp contract and the authenticated sequence
		// protocol on distinct routes: their `since` cursors are not interchangeable.
		// Both are public and share one bounded database/signing budget.
		r.With(middleware.RateLimitByIP(licenseRevocationLimiter)).
			Get("/license/revoked-jtis", licenseH.RevokedJTIs)
		r.With(middleware.RateLimitByIP(licenseRevocationLimiter)).
			Get("/license/revocation-snapshot", licenseH.RevocationSnapshot)

		// Public: Stripe webhook (uses Stripe signature verification, not license auth)
		r.Post("/webhooks/stripe", billingH.Webhook)

		// Public: org provisioning (called by Clerk webhook on first login).
		// Svix-signature-verified — no auth middleware below it because
		// the handler itself enforces signature verification. Wrapped
		// in an IP rate limit so an unauth attacker cannot mint
		// millions of license rows or burn Clerk API quota (G3-10).
		provisionLimiter := middleware.NewIPRateLimiter(10, time.Minute)
		r.With(middleware.RateLimitByIP(provisionLimiter)).
			Post("/orgs/provision", onboardingH.ProvisionOrg)

		// Public-ish: frontend Next.js proxy fallback when the Clerk
		// webhook didn't fire. Gated by a shared MG_INTERNAL_PROVISION_TOKEN
		// header that the proxy holds server-side — never reaches the
		// browser. Same rate limit applies.
		r.With(middleware.RateLimitByIP(provisionLimiter)).
			Post("/orgs/self-provision", onboardingH.SelfProvisionOrg)

		// Protected: requires valid license key + tier context
		r.Group(func(r chi.Router) {
			r.Use(middleware.LicenseAuth(pool, log))
			r.Use(middleware.ProGuard(pool, log))

			// SARIF upload — Pro/Enterprise pass through, credits-tier
			// reserves a credit which the handler then completes on success
			// or releases on failure. Audit batch rank=13 — per-org inflight
			// semaphore caps concurrent uploads at 3 so no single org can
			// saturate the pgx pool / disk-I/O across the fleet.
			r.With(middleware.InflightLimitByOrg(sarifUploadConcurrency)).
				With(middleware.RequireCreditOrPro(pool, log)).
				Post("/sarif/upload", sarifH.Upload)

			// Credits and Enterprise billing management
			r.Post("/billing/checkout", billingH.CreateCheckout)
			r.Post("/billing/portal", billingH.CreatePortal)
			r.Post("/billing/credits/checkout", billingH.CreateCreditCheckout)

			// Credits wallet
			r.Get("/credits/balance", creditsH.Balance)
			r.Post("/credits/reserve", creditsH.Reserve)
			r.Post("/credits/complete", creditsH.Complete)
			// E1 Issue 3: free a reserved-but-unused credit immediately on
			// scan abort (crash/Ctrl-C) instead of waiting for the 1-hour
			// expiry sweep. The CLI's release_credit already POSTs here.
			r.Post("/credits/release", creditsH.Release)
			// Audit batch rank=3 — Credits page wallet ledger.
			r.Get("/credits/reservations", creditsH.Reservations)
			r.Get("/credits/ledger", creditsH.Ledger)

			// License rotation — requires the current valid key, so it
			// lives under the authenticated group.
			r.Post("/license/regenerate", licenseH.Regenerate)

			// License summary for dashboard Settings (DB is source of truth;
			// Clerk metadata may lag for older orgs).
			r.Get("/license/info", licenseH.Info)
			r.With(middleware.RateLimitByOrg(dashboardReadLimiter)).Get("/org/settings", orgSettingsH.Get)
			r.With(middleware.RateLimitByOrg(bulkUpdateLimiter)).Patch("/org/settings", orgSettingsH.Patch)

			// Promotional coupon redemption — requires the user to be
			// signed in (have an active license) before they can redeem.
			r.Post("/coupons/redeem", couponsH.Redeem)
			// Audit batch rank=4 — pre-flight check for the CouponRedeemForm.
			r.Post("/coupons/validate", couponsH.Validate)

			// Credits and Enterprise findings access. Audit batch rank=13. Five
			// aggregation endpoints (overview/timeline/by-owner/by-repository/
			// hotspots) and the bulk PATCH share per-org sliding-window limits
			// so a runaway dashboard tab or scripted client cannot saturate
			// the DB. The non-aggregated GETs (list, by id) stay uncapped to
			// preserve existing pagination / detail-drawer UX.
			r.Get("/findings", findingsH.List)
			r.With(middleware.RateLimitByOrg(dashboardReadLimiter)).Get("/findings/recent-reports", findingsH.RecentReports)
			r.With(middleware.RateLimitByOrg(dashboardReadLimiter)).Get("/findings/overview", findingsH.Overview)
			r.With(middleware.RateLimitByOrg(dashboardReadLimiter)).Get("/findings/timeline", findingsH.Timeline)
			r.With(middleware.RateLimitByOrg(dashboardReadLimiter)).Get("/findings/by-owner", findingsH.ByOwner)
			// Plan 4 Phase 2 Task 8.7 — per-owner 4-week cost trend (drives the
			// PodiumSparkline strip on /teams). Same per-org read limiter as
			// the other dashboard aggregation endpoints.
			r.With(middleware.RateLimitByOrg(dashboardReadLimiter)).Get("/findings/by-owner/trend", findingsH.ByOwnerTrend)
			// Plan 4 Phase 2 Task 8.9 — historical dollars-eliminated +
			// median time-to-fix per team. Drives the WallOfFame card,
			// replacing the deriveResolved(teams) heuristic on /teams.
			r.With(middleware.RateLimitByOrg(dashboardReadLimiter)).Get("/findings/by-owner/resolved", findingsH.ByOwnerResolved)
			r.With(middleware.RateLimitByOrg(dashboardReadLimiter)).Get("/findings/by-repository", findingsH.ByRepository)
			r.With(middleware.RateLimitByOrg(bulkUpdateLimiter)).Patch("/findings/bulk", findingsH.BulkUpdate)
			r.Get("/findings/{id}", findingsH.GetByID)
			r.Post("/findings/{id}/jira", findingsH.CreateJiraIssue)
			// Audit batch rank=11 — Sprint Planner bulk-ship endpoint.
			// Creates one Jira epic + a child Task per finding (max 100).
			r.Post("/findings/jira/epic", findingsH.CreateJiraEpic)

			// Baselines
			r.Get("/baselines", baselineH.List)
			r.Post("/baselines", baselineH.Upload)

			// Policies
			r.Get("/policies/results", policyH.Results)
			r.With(middleware.RateLimitByOrg(bulkUpdateLimiter)).Delete("/policies/results", policyH.ClearHistory)
			r.Post("/policies/results", policyH.Upload)
			// Plan 2 Pre-flight #5 — PolicySourcePanel reads the active
			// policy YAML by hash (Spec 2 §6.2(d), Plan Inc 4 Task 4.7).
			r.Get("/policies/bodies/{policy_hash}", policyH.GetBody)

			// Integration config (admin toggles)
			r.Get("/integrations", integrationsH.List)
			r.Put("/integrations/{provider}", integrationsH.Toggle)
			// Audit batch rank=12 — Settings "Send test alert" endpoint.
			// Dispatches a synthetic [TEST]-prefixed finding through the
			// per-org webhook/Jira so users can verify config before relying on it.
			r.Post("/integrations/{provider}/test", integrationsH.Test)
			// Plan 4 Phase 3 Inc 11.5 — last-fired heartbeat. Powers the
			// Settings IntegrationLastFired SWR widget. Returns the most-
			// recent dispatch wall-clock for slack/jira, or null when the
			// integration is configured but has never fired, or 404 when
			// there is no integration_configs row for (org, provider).
			r.Get("/integrations/{provider}/last", integrationsH.Last)

			// Wave-3 LCFL: the scanner (metricguard scan) fetches the
			// per-tenant LCFL provider env-var map at scan start with its
			// X-License-Key and injects MG_<VENDOR>_* before LCFL runs, so
			// configuring providers once in the dashboard drives every CI
			// scan. RequirePro-gated (Enterprise plan) to match the
			// scanner's Enterprise-only cardinality-feedback gate; returns
			// the org's own decrypted creds to the org's own license key.
			r.With(middleware.RateLimitByOrg(dashboardReadLimiter)).
				With(middleware.RequirePro).
				Get("/integrations/lcfl/env", integrationsH.LcflEnv)

			// Enterprise-only: advanced analytics (deep scan, hotspots, DFA traces).
			// Audit batch rank=13 — same per-org dashboard read cap as the
			// other aggregation endpoints.
			r.With(middleware.RateLimitByOrg(dashboardReadLimiter)).
				With(middleware.RequirePro).
				Get("/findings/hotspots", findingsH.Hotspots)
		})

		// Admin-only: super admin metrics (protected by ADMIN_USER_ID check)
		r.With(middleware.AdminGuard(cfg.AdminUserID, cfg.AdminAPISecret)).Get("/admin/metrics", adminH.Metrics)
		r.With(middleware.AdminGuard(cfg.AdminUserID, cfg.AdminAPISecret)).Get("/admin/recent-orgs", adminH.RecentOrgs)
		r.With(middleware.AdminGuard(cfg.AdminUserID, cfg.AdminAPISecret)).Get("/admin/scan-errors", adminH.RecentScanErrors)
		r.With(middleware.AdminGuard(cfg.AdminUserID, cfg.AdminAPISecret)).Get("/admin/stripe-drift", adminH.StripeDrift)
		r.With(middleware.AdminGuard(cfg.AdminUserID, cfg.AdminAPISecret)).Get("/admin/lcfl-summary", adminH.LcflSummary)
		r.With(middleware.AdminGuard(cfg.AdminUserID, cfg.AdminAPISecret)).Get("/admin/webhook-activity", adminH.WebhookActivity)
		// Phase 5 Batch D — founder mutation audit log (read) + mutations (write).
		r.With(middleware.AdminGuard(cfg.AdminUserID, cfg.AdminAPISecret)).Get("/admin/audit-log", adminH.AuditLog)
		r.With(middleware.AdminGuard(cfg.AdminUserID, cfg.AdminAPISecret)).Post("/admin/orgs/{org_id}/set-active", adminH.SetOrgActive)
		r.With(middleware.AdminGuard(cfg.AdminUserID, cfg.AdminAPISecret)).Post("/admin/orgs/{org_id}/adjust-credits", adminH.AdjustOrgCredits)
		r.With(middleware.AdminGuard(cfg.AdminUserID, cfg.AdminAPISecret)).Post("/admin/orgs/{org_id}/grant-license", adminH.GrantLicense)
		r.With(middleware.AdminGuard(cfg.AdminUserID, cfg.AdminAPISecret)).Post("/admin/coupons", adminH.CreateCoupon)
		// Coupon revocation (BETA_PLAN v2 §2.3 G1): the only writer of
		// coupons.active. Both read paths (Redeem, Validate) already gate on it.
		r.With(middleware.AdminGuard(cfg.AdminUserID, cfg.AdminAPISecret)).Post("/admin/coupons/{code}/set-active", adminH.SetCouponActive)
		r.With(middleware.AdminGuard(cfg.AdminUserID, cfg.AdminAPISecret)).Get("/admin/orgs", adminH.ListOrgs)
		r.With(middleware.AdminGuard(cfg.AdminUserID, cfg.AdminAPISecret)).Get("/admin/orgs/{org_id}", adminH.OrgDetail)
		r.With(middleware.AdminGuard(cfg.AdminUserID, cfg.AdminAPISecret)).Get("/admin/reports/{report_id}/raw", adminH.RawReport)
		r.With(middleware.AdminGuard(cfg.AdminUserID, cfg.AdminAPISecret)).Get("/admin/coupons/{code}/stats", couponsH.AdminStats)
		// Plan 4 Phase 3 Inc 13.8 — Stripe webhook drought test trigger.
		// Admin-only diagnostic: creates a real test-mode SetupIntent
		// against Stripe; Stripe fires `setup_intent.created` back at
		// our webhook handler so the round-trip writes a processed_stripe_events
		// audit row the Settings drought widget can read. Frontend
		// proxy at apps/frontend/src/app/api/proxy/admin/test-stripe-webhook
		// graceful-degrades to 502 stripe_unreachable when this endpoint
		// is missing.
		r.With(middleware.AdminGuard(cfg.AdminUserID, cfg.AdminAPISecret)).Post("/admin/test-stripe-webhook", billingH.TestStripeWebhook)
	})

	// Server
	srv := &http.Server{
		Addr:         fmt.Sprintf(":%s", cfg.Port),
		Handler:      r,
		ReadTimeout:  10 * time.Second,
		WriteTimeout: 30 * time.Second,
		IdleTimeout:  120 * time.Second,
	}

	// Audit batch rank=28 — Prometheus /metrics on a separate listener.
	// Bound to a distinct port so the public Ingress (path `/` Prefix → API
	// service port 8080) cannot reach it; only in-cluster scrapers that
	// target the new metricguard-api-metrics ClusterIP Service can scrape.
	// CORS / AuditLog are not in this mux's middleware chain by
	// construction. MG_METRICS_PORT overrides the default for local dev.
	metricsAddr := ":9090"
	if v := os.Getenv("MG_METRICS_PORT"); v != "" {
		metricsAddr = ":" + v
	}
	metricsMux := http.NewServeMux()
	metricsMux.Handle("/metrics", promhttp.Handler())
	metricsSrv := &http.Server{
		Addr:         metricsAddr,
		Handler:      metricsMux,
		ReadTimeout:  5 * time.Second,
		WriteTimeout: 10 * time.Second,
		IdleTimeout:  120 * time.Second,
	}

	// B-1: one-shot backfill of legacy plaintext secrets into the encrypted
	// columns + key_hash, and removal of every plaintext value (idempotent —
	// only touches rows not yet migrated). Runs SYNCHRONOUSLY *before* the HTTP
	// listener starts so reads (which are encrypted-column-only, no plaintext
	// fallback) never race an unmigrated row. Outside dev a backfill error fails
	// closed: serving with half-migrated secrets surfaces empty integration
	// configs and can miss JTI revocations during rollout, so we refuse to
	// start. Migrations 019/020/020b/020c are applied by the `--migrate` job
	// before this image rolls out; 036 (plaintext-column drop) makes this a
	// clean no-op via the column-existence guards.
	bfCtx, bfCancel := context.WithTimeout(context.Background(), 2*time.Minute)
	secretBackfillErr := backfillEncryptedSecrets(
		bfCtx, pool, cryptoEngine, signer, log,
	)
	identityBackfillErr := backfillLicenseJWTJTIs(
		bfCtx, pool, cryptoEngine, signer, log,
	)
	bfErr := errors.Join(secretBackfillErr, identityBackfillErr)
	bfCancel()
	if bfErr != nil {
		if cfg.Env != "dev" {
			log.Error("secrets backfill failed — refusing to serve with half-migrated secrets at rest", "error", bfErr)
			os.Exit(1)
		}
		log.Warn("secrets backfill failed (dev mode — continuing)", "error", bfErr)
	}

	// Graceful shutdown
	done := make(chan os.Signal, 1)
	signal.Notify(done, os.Interrupt, syscall.SIGTERM)

	go func() {
		log.Info("server starting", "port", cfg.Port)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Error("server error", "error", err)
			os.Exit(1)
		}
	}()

	// Audit batch rank=28 — metrics listener. Non-fatal on error so a
	// port conflict during local dev does not bring down the public API.
	go func() {
		log.Info("metrics server starting", "addr", metricsSrv.Addr)
		if err := metricsSrv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Error("metrics server error", "error", err)
		}
	}()

	// Background: expire stale scan reservations every 15 minutes
	go func() {
		ticker := time.NewTicker(15 * time.Minute)
		defer ticker.Stop()
		for {
			select {
			case <-ticker.C:
				expireReservations(context.Background(), pool, log)
			case <-done:
				return
			}
		}
	}()

	// G4-09: daily sweep of expired SARIF reports. retain_until column
	// (migration 017) defaults to NOW() + 90 days; findings + policy
	// results CASCADE delete via existing FKs.
	go func() {
		// First sweep runs an hour after start so multiple replicas
		// don't slam the table at the same moment after a deploy.
		first := time.NewTimer(1 * time.Hour)
		defer first.Stop()
		select {
		case <-first.C:
		case <-done:
			return
		}
		sweepSarifRetention(context.Background(), pool, log)
		pruneRevokedJWTs(context.Background(), pool, log)
		pruneProcessedStripeEvents(context.Background(), pool, log)
		billingH.SweepExpiredGrace(context.Background())
		ticker := time.NewTicker(24 * time.Hour)
		defer ticker.Stop()
		for {
			select {
			case <-ticker.C:
				sweepSarifRetention(context.Background(), pool, log)
				// B-2 / G4 Issue 10: retain through the JWT's 30-day exp,
				// the CLI's 72-hour offline grace, and one safety day before
				// pruning, so signed resyncs cannot forget a usable token.
				pruneRevokedJWTs(context.Background(), pool, log)
				// G4 Issue 9: processed_stripe_events records one row per
				// Stripe event for webhook idempotency; prune past a 30-day
				// window (well beyond Stripe's retry horizon) so the table
				// does not grow unbounded.
				pruneProcessedStripeEvents(context.Background(), pool, log)
				// G2: demote orgs whose Enterprise grace window has elapsed.
				// grace_until is recorded on cancel-at-period-end but only
				// acted on here — without this sweep a cancelled org keeps
				// Enterprise at zero revenue until its JWT's 30-day exp.
				billingH.SweepExpiredGrace(context.Background())
			case <-done:
				return
			}
		}
	}()

	<-done
	log.Info("shutting down...")

	shutdownCtx, shutdownCancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer shutdownCancel()

	if err := srv.Shutdown(shutdownCtx); err != nil {
		log.Error("shutdown error", "error", err)
	}
	if err := metricsSrv.Shutdown(shutdownCtx); err != nil {
		log.Error("metrics shutdown error", "error", err)
	}

	log.Info("server stopped")
}

// expireReservations releases held credits for scan_reservations that never completed.
// Run on a 15-minute ticker. Safe to call concurrently.
// Both the row expiry and the reserved_credits decrement are wrapped in a single
// transaction so a mid-flight crash cannot leave reserved_credits permanently inflated.
func expireReservations(ctx context.Context, pool *pgxpool.Pool, log *slog.Logger) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()

	tx, err := pool.Begin(ctx)
	if err != nil {
		log.Error("failed to begin expiry transaction", "error", err)
		return
	}
	defer tx.Rollback(ctx)

	rows, err := tx.Query(ctx,
		`UPDATE scan_reservations
		 SET status = 'expired'
		 WHERE status = 'pending' AND expires_at < NOW()
		 RETURNING org_id`,
	)
	if err != nil {
		log.Error("failed to expire reservations", "error", err)
		return
	}
	defer rows.Close()

	// Count expired per org. rank=71: log the row-level Scan failures
	// instead of silently dropping them — pre-rank=71 a corrupt row would
	// be skipped without trace and the final "expired N reservations"
	// summary line would silently undercount.
	counts := map[string]int{}
	scanErrors := 0
	for rows.Next() {
		var orgID string
		if err := rows.Scan(&orgID); err == nil {
			counts[orgID]++
		} else {
			scanErrors++
			log.Warn("expireReservations: row scan failed", "error", err)
		}
	}
	// Must close rows before issuing further queries on the same transaction.
	rows.Close()

	if len(counts) == 0 {
		tx.Rollback(ctx)
		return
	}

	for orgID, n := range counts {
		_, err := tx.Exec(ctx,
			`UPDATE licenses
			 SET reserved_credits = GREATEST(0, reserved_credits - $1)
			 WHERE org_id = $2`,
			n, orgID,
		)
		if err != nil {
			log.Error("failed to release reserved credits", "error", err, "org_id", orgID)
			return
		}
	}

	if err := tx.Commit(ctx); err != nil {
		log.Error("failed to commit expiry transaction", "error", err)
		return
	}

	log.Info("expired stale reservations", "orgs_affected", len(counts), "scan_errors", scanErrors)
}

// sweepSarifRetention deletes sarif_reports rows whose retain_until
// timestamp has passed. The `findings.report_id ON DELETE CASCADE` +
// `policy_results.report_id ON DELETE CASCADE` FKs clean up the child
// rows automatically. Capped per sweep so a backlog cannot exhaust the
// connection pool's statement timeout.
//
// Run on a 24-hour ticker. Safe to call concurrently across replicas —
// the DELETE is single-statement-atomic and idempotent.
func sweepSarifRetention(ctx context.Context, pool *pgxpool.Pool, log *slog.Logger) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()

	const perSweepCap = 10000

	tag, err := pool.Exec(ctx,
		`DELETE FROM sarif_reports
		 WHERE id IN (
		     SELECT id FROM sarif_reports
		     WHERE retain_until < NOW()
		     LIMIT $1
		 )`,
		perSweepCap,
	)
	if err != nil {
		log.Error("sarif retention sweep failed", "error", err)
		return
	}
	if rows := tag.RowsAffected(); rows > 0 {
		log.Info("sarif retention sweep", "rows_deleted", rows)
	}
}

// runMigrations reads SQL files from /migrations/ (baked into the Docker image)
// and executes them in alphabetical order. Each migration runs in its own transaction.
// Uses a simple tracking table to ensure idempotency.
//
// Baseline detection: if the tracking table is new but the database already has
// tables from prior manual migrations (Sprint 17), we mark those migrations as
// already applied so they are skipped.
func runMigrations(ctx context.Context, pool *pgxpool.Pool, log *slog.Logger) error {
	// Create tracking table if it doesn't exist
	_, err := pool.Exec(ctx, `
		CREATE TABLE IF NOT EXISTS schema_migrations (
			filename TEXT PRIMARY KEY,
			applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
		)
	`)
	if err != nil {
		return fmt.Errorf("creating schema_migrations table: %w", err)
	}

	// Baseline detection: if the tracking table is empty but the database
	// already has tables from manually-applied migrations, record them as
	// already applied to prevent "relation already exists" errors.
	if err := detectBaseline(ctx, pool, log); err != nil {
		return fmt.Errorf("baseline detection: %w", err)
	}

	migrationsDir := "/migrations"
	if dir := os.Getenv("MG_MIGRATIONS_DIR"); dir != "" {
		migrationsDir = dir
	}

	files, err := filepath.Glob(filepath.Join(migrationsDir, "*.sql"))
	if err != nil {
		return fmt.Errorf("listing migration files: %w", err)
	}
	sort.Strings(files)

	if len(files) == 0 {
		log.Warn("no migration files found", "dir", migrationsDir)
		return nil
	}

	for _, f := range files {
		name := filepath.Base(f)

		// Check if already applied
		var exists bool
		err := pool.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM schema_migrations WHERE filename = $1)", name).Scan(&exists)
		if err != nil {
			return fmt.Errorf("checking migration %s: %w", name, err)
		}
		if exists {
			log.Info("migration already applied, skipping", "file", name)
			continue
		}

		sqlBytes, err := os.ReadFile(f)
		if err != nil {
			return fmt.Errorf("reading %s: %w", name, err)
		}

		// Audit batch rank=33 — NO TRANSACTION marker. `CREATE INDEX
		// CONCURRENTLY` cannot run inside a transaction; PostgreSQL
		// rejects it with `SQLSTATE 25001 — CREATE INDEX CONCURRENTLY
		// cannot run inside a transaction block`. Two opt-in shapes:
		//
		//   1. First line of the file is exactly the marker comment
		//      `-- metricguard:no-transaction` (case-insensitive).
		//   2. Filename ends in `_nontx.sql`.
		//
		// When detected, the runner bypasses pool.Begin / tx.Commit and
		// executes via pool.Exec, then records the bookkeeping row in a
		// separate single-statement Exec. After the migration body runs
		// successfully, a `pg_index.indisvalid` sweep flags any invalid
		// indexes loudly — the deploy log is the only place an operator
		// would see a half-built CONCURRENTLY index.
		if isNoTransactionMigration(name, sqlBytes) {
			if _, err := pool.Exec(ctx, string(sqlBytes)); err != nil {
				return fmt.Errorf("executing %s (no-tx): %w", name, err)
			}
			if _, err := pool.Exec(ctx, "INSERT INTO schema_migrations (filename) VALUES ($1)", name); err != nil {
				return fmt.Errorf("recording %s (no-tx): %w", name, err)
			}
			if err := checkInvalidIndexes(ctx, pool, log, name); err != nil {
				return fmt.Errorf("post-%s invalid index check: %w", name, err)
			}
			log.Info("migration applied (no-tx)", "file", name)
			continue
		}

		tx, err := pool.Begin(ctx)
		if err != nil {
			return fmt.Errorf("begin tx for %s: %w", name, err)
		}

		if _, err := tx.Exec(ctx, string(sqlBytes)); err != nil {
			tx.Rollback(ctx)
			return fmt.Errorf("executing %s: %w", name, err)
		}

		if _, err := tx.Exec(ctx, "INSERT INTO schema_migrations (filename) VALUES ($1)", name); err != nil {
			tx.Rollback(ctx)
			return fmt.Errorf("recording %s: %w", name, err)
		}

		if err := tx.Commit(ctx); err != nil {
			return fmt.Errorf("commit %s: %w", name, err)
		}

		log.Info("migration applied", "file", name)
	}

	return nil
}

// isNoTransactionMigration reports whether a migration file opts out of the
// runner's per-file transaction. Two shapes are accepted:
//
//   - filename suffix `_nontx.sql` (e.g. `025_metric_index_concurrently_nontx.sql`)
//   - first non-empty line equal to `-- metricguard:no-transaction` (case-insensitive)
//
// Anything else uses the default tx-wrapped path. A migration that mixes
// CREATE INDEX CONCURRENTLY with anything else must still opt in — the
// CONCURRENTLY statement bombs SQLSTATE 25001 the moment a tx is open.
func isNoTransactionMigration(filename string, body []byte) bool {
	if strings.HasSuffix(filename, "_nontx.sql") {
		return true
	}
	for _, line := range strings.SplitN(string(body), "\n", 8) {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			continue
		}
		return strings.EqualFold(trimmed, "-- metricguard:no-transaction")
	}
	return false
}

// checkInvalidIndexes runs after a no-transaction migration completes and
// flags any index in the current DB that pg_index marks `indisvalid = false`.
// A failed CREATE INDEX CONCURRENTLY leaves a half-built index in this state;
// without surfacing it loudly, query planners pick it up but readers see
// "row is missing from index" errors — the kind of failure that gets blamed
// on an unrelated deploy weeks later. We do not REINDEX automatically; the
// operator decides whether to retry or drop, both safe under live load.
func checkInvalidIndexes(ctx context.Context, pool *pgxpool.Pool, log *slog.Logger, migration string) error {
	rows, err := pool.Query(ctx, `
		SELECT
			c.relname AS index_name,
			t.relname AS table_name
		FROM pg_index i
		JOIN pg_class c ON c.oid = i.indexrelid
		JOIN pg_class t ON t.oid = i.indrelid
		JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE NOT i.indisvalid
		  AND n.nspname NOT IN ('pg_catalog', 'information_schema')
		ORDER BY c.relname
	`)
	if err != nil {
		return err
	}
	defer rows.Close()
	var invalid []string
	for rows.Next() {
		var idx, tbl string
		if err := rows.Scan(&idx, &tbl); err != nil {
			return err
		}
		invalid = append(invalid, tbl+"."+idx)
		log.Error("invalid index after no-tx migration",
			"migration", migration,
			"table", tbl,
			"index", idx,
		)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if len(invalid) > 0 {
		// Loud, but non-fatal. The operator must decide whether to
		// REINDEX (in-place, takes ACCESS EXCLUSIVE) or drop + re-run a
		// fresh CONCURRENTLY pass (no lock, but takes minutes). Failing
		// the migrate Job here would block every subsequent migration
		// behind it.
		log.Warn("post-migration invalid index sweep — manual remediation required",
			"migration", migration,
			"invalid_indexes", invalid,
		)
	}
	return nil
}

// detectBaseline checks if the database has tables from manually-applied migrations
// (Sprint 17) but no records in schema_migrations. If so, it marks those migrations
// as already applied. This is a one-time operation that bridges the gap between
// the manual migration era and the automated Helm hook era.
//
// Detection logic: each migration is mapped to a "sentinel" table it creates.
// If the sentinel table exists AND the migration is not in schema_migrations,
// we insert a record to mark it as applied.
func detectBaseline(ctx context.Context, pool *pgxpool.Pool, log *slog.Logger) error {
	// Check if tracking table has any records — if it does, baseline was already set
	var count int
	if err := pool.QueryRow(ctx, "SELECT COUNT(*) FROM schema_migrations").Scan(&count); err != nil {
		return fmt.Errorf("counting schema_migrations: %w", err)
	}
	if count > 0 {
		return nil // baseline already established
	}

	// Migration → sentinel table mapping
	// Each migration file creates at least one table we can check for existence
	// G4-19: extend the sentinel map so every migration that creates a
	// new table has an entry. A fresh image deployed against a database
	// where someone ran 001-N manually in psql would otherwise re-execute
	// migrations N+1.. and trip "relation already exists".
	// Migrations that only ALTER existing tables (006, 007, 009, 011,
	// 012, 013, 015, 016) cannot have a sentinel — the operator must
	// backfill schema_migrations manually for those; runbook documents
	// the procedure.
	baseline := []struct {
		filename string
		sentinel string // table created by this migration
	}{
		{"001_init.sql", "licenses"},
		{"002_billing.sql", "integration_configs"},
		{"003_v3_scorecard.sql", "findings"},
		{"004_enterprise_finops.sql", "teams"},
		{"005_credits.sql", "credit_purchases"},
		{"008_coupons.sql", "coupons"},
		{"010_scan_errors.sql", "scan_errors"},
		{"014_stripe_idempotency_credit_unique_grace.sql", "processed_stripe_events"},
	}

	for _, b := range baseline {
		var tableExists bool
		err := pool.QueryRow(ctx, `
			SELECT EXISTS (
				SELECT 1 FROM information_schema.tables
				WHERE table_schema = 'public' AND table_name = $1
			)
		`, b.sentinel).Scan(&tableExists)
		if err != nil {
			return fmt.Errorf("checking sentinel table %s: %w", b.sentinel, err)
		}

		if tableExists {
			_, err := pool.Exec(ctx,
				"INSERT INTO schema_migrations (filename) VALUES ($1) ON CONFLICT DO NOTHING",
				b.filename,
			)
			if err != nil {
				return fmt.Errorf("recording baseline %s: %w", b.filename, err)
			}
			log.Info("baseline: marked as already applied (table exists)", "file", b.filename, "sentinel", b.sentinel)
		}
	}

	return nil
}
