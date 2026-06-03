'use client';

import { useEffect } from 'react';

import { reportClientError } from '@/lib/observability/report-client-error';

// global-error.tsx is Next 15's catch-all for errors thrown OUTSIDE the
// root layout — Clerk SDK init, headers(), ThemeProvider, etc. The
// regular app/error.tsx mounts inside RootLayout and never runs for
// those throws, so a Clerk auth() failure or a 500-renderering
// SsoCallback would render the default Next.js error chrome with no
// branding and no error.digest.
//
// Per Next 15 contract this file MUST render its own <html lang>+<body>.
//
// Mirrors app/error.tsx's visual structure so a user falling through
// either boundary sees the same shell.
//
// Audit batch rank=78 (R934-followup infra-metricguard audit, MEDIUM).
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // Same dev console + same observability sink as app/error.tsx so a
    // future wiring of reportClientError fans out automatically.
    // eslint-disable-next-line no-console
    console.error('Global error boundary caught:', error);
    reportClientError(error, 'global');
  }, [error]);

  return (
    <html lang="en">
      <body>
        <div
          style={{
            minHeight: '100vh',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '24px',
            fontFamily:
              "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
            background: '#fafafa',
            color: '#111',
          }}
        >
          <div style={{ maxWidth: '28rem', textAlign: 'center' }}>
            <div style={{ marginBottom: '16px', fontSize: '40px' }}>&#x26A0;</div>
            <h1 style={{ fontSize: '20px', fontWeight: 700 }}>
              Something went wrong
            </h1>
            <p style={{ marginTop: '8px', fontSize: '14px', color: '#444' }}>
              An unexpected error occurred. Please try again or contact support
              if the problem persists.
            </p>
            {error.digest ? (
              <p
                style={{
                  marginTop: '8px',
                  fontFamily: 'ui-monospace, monospace',
                  fontSize: '12px',
                  color: '#666',
                }}
              >
                Reference: {error.digest}
              </p>
            ) : null}
            <button
              onClick={reset}
              style={{
                marginTop: '24px',
                borderRadius: '8px',
                background: '#111',
                color: '#fff',
                padding: '8px 16px',
                fontSize: '14px',
                fontWeight: 500,
                border: 'none',
                cursor: 'pointer',
              }}
            >
              Try again
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}
