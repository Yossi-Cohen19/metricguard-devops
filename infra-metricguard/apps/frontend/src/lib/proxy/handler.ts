import { NextResponse } from 'next/server';

import { safeAuth } from '@/lib/auth-helper';

// withProxyLogging wraps a proxy Route handler with:
//   - one structured console.error per failure carrying
//     {route, orgId, status, errName, errMessage, requestId}
//   - a correlation id echoed back in the 502 JSON body + the
//     x-request-id response header so an operator can grep stdout for
//     the originating row.
//   - safeAuth() to scope the failure log to the org without ever
//     embedding the license key or raw upstream body (rank=29 contract
//     stays intact).
//
// The wrapper assumes the inner handler throws on failure or returns a
// NextResponse. A non-Response return from the inner handler is treated
// as a 502 with the request_id breadcrumb.
//
// Audit batch rank=55 (R934-followup infra-metricguard audit, MEDIUM).

export interface ProxyLoggingOpts {
  route: string;
}

function generateRequestId(): string {
  // 12 hex chars: enough for correlation across a few requests/sec
  // without pulling in a UUID dep. crypto.getRandomValues is available
  // in the Next.js edge + node runtimes.
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

type Handler = (req: Request, ctx?: unknown) => Promise<Response>;

export function withProxyLogging(opts: ProxyLoggingOpts, handler: Handler): Handler {
  return async (req, ctx) => {
    const requestId = generateRequestId();
    let orgId = '';
    try {
      orgId = (await safeAuth())?.orgId ?? '';
    } catch {
      // safeAuth itself failed — keep going with empty orgId; the inner
      // handler will return its own 401 or 5xx for unauthenticated calls.
    }
    try {
      const res = await handler(req, ctx);
      if (!(res instanceof Response)) {
        // eslint-disable-next-line no-console
        console.error('proxy_handler_non_response', { route: opts.route, orgId, requestId });
        const body = NextResponse.json(
          { error: 'proxy returned non-Response', request_id: requestId },
          { status: 502 },
        );
        body.headers.set('x-request-id', requestId);
        return body;
      }
      res.headers.set('x-request-id', requestId);
      return res;
    } catch (e) {
      const err = e as { name?: string; message?: string };
      // eslint-disable-next-line no-console
      console.error('proxy_handler_threw', {
        route: opts.route,
        orgId,
        requestId,
        errName: err?.name ?? 'UnknownError',
        // Truncate at 240 chars so an upstream stack trace cannot fill stdout.
        errMessage: (err?.message ?? '').slice(0, 240),
      });
      const body = NextResponse.json(
        { error: 'proxy_failed', request_id: requestId },
        { status: 502 },
      );
      body.headers.set('x-request-id', requestId);
      return body;
    }
  };
}
