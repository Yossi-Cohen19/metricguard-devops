package main

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/go-chi/chi/v5"
	chimw "github.com/go-chi/chi/v5/middleware"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/metricguard/api/internal/config"
	"github.com/metricguard/api/internal/handler"
	"github.com/metricguard/api/internal/integration"
	"github.com/metricguard/api/internal/middleware"
)

func main() {
	log := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))

	cfg, err := config.Load()
	if err != nil {
		log.Error("failed to load config", "error", err)
		os.Exit(1)
	}

	// Database connection pool
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	pool, err := pgxpool.New(ctx, cfg.DSN())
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

	// Integration clients
	clerkClient := integration.NewClerkClient(cfg.ClerkSecretKey)
	jiraClient := integration.NewJiraClient(cfg.JiraBaseURL, cfg.JiraEmail, cfg.JiraToken, cfg.JiraProject)
	slackClient := integration.NewSlackClient(cfg.SlackWebhook)
	notifier := integration.NewNotifier(jiraClient, slackClient, log)

	// Handlers
	healthH := handler.NewHealthHandler(pool)
	licenseH := handler.NewLicenseHandler(pool, log)
	sarifH := handler.NewSARIFHandler(pool, log, notifier)
	billingH := handler.NewBillingHandler(cfg, log, clerkClient)
	findingsH := handler.NewFindingsHandler(pool, log, jiraClient)
	onboardingH := handler.NewOnboardingHandler(pool, log)
	integrationsH := handler.NewIntegrationsHandler(pool, log)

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
	r.Use(chimw.Recoverer)
	r.Use(chimw.Timeout(30 * time.Second))
	r.Use(middleware.AuditLog(log))

	// Health endpoints (unauthenticated)
	r.Get("/healthz", healthH.Liveness)
	r.Get("/readyz", healthH.Readiness)

	// API v1
	r.Route("/api/v1", func(r chi.Router) {
		// Public: license validation
		r.Post("/license/validate", licenseH.Validate)

		// Public: Stripe webhook (uses Stripe signature verification, not license auth)
		r.Post("/webhooks/stripe", billingH.Webhook)

		// Public: org provisioning (called by Clerk webhook on first login)
		r.Post("/orgs/provision", onboardingH.ProvisionOrg)

		// Protected: requires valid license key + tier context
		r.Group(func(r chi.Router) {
			r.Use(middleware.LicenseAuth(pool, log))
			r.Use(middleware.ProGuard(pool, log))

			// Free + PRO: basic scan upload (rate-limited for free tier)
			r.With(middleware.CheckScanLimit).Post("/sarif/upload", sarifH.Upload)

			// Free + PRO: billing management
			r.Post("/billing/checkout", billingH.CreateCheckout)
			r.Post("/billing/portal", billingH.CreatePortal)

			// Free + PRO: basic findings access
			r.Get("/findings", findingsH.List)
			r.Get("/findings/overview", findingsH.Overview)
			r.Get("/findings/{id}", findingsH.GetByID)
			r.Post("/findings/{id}/jira", findingsH.CreateJiraIssue)

			// Integration config (admin toggles)
			r.Get("/integrations", integrationsH.List)
			r.Put("/integrations/{provider}", integrationsH.Toggle)

			// PRO-only: advanced analytics (deep scan, hotspots, DFA traces)
			r.With(middleware.RequirePro).Get("/findings/hotspots", findingsH.Hotspots)
		})
	})

	// Server
	srv := &http.Server{
		Addr:         fmt.Sprintf(":%s", cfg.Port),
		Handler:      r,
		ReadTimeout:  10 * time.Second,
		WriteTimeout: 30 * time.Second,
		IdleTimeout:  120 * time.Second,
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

	<-done
	log.Info("shutting down...")

	shutdownCtx, shutdownCancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer shutdownCancel()

	if err := srv.Shutdown(shutdownCtx); err != nil {
		log.Error("shutdown error", "error", err)
	}

	log.Info("server stopped")
}
