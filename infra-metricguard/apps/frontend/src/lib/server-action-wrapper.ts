// Audit batch rank=29 — withServerAction: structured server-side logging +
// generic user-facing error mapping for Next.js Server Actions.
//
// Server Actions that bubble a raw fetch error message to the client expose
// internal hostnames and stack traces (e.g.
// "getaddrinfo ENOTFOUND api.metricguard.io") that leak topology and look
// alarming in browser DevTools. This wrapper catches the throw, emits a
// structured stdout JSON line (CloudWatch / Loki / Vector can index it
// without parsing free-form text), and returns a fixed user-facing string
// in its place. The original error stays in the structured log.
//
// When Sentry is wired (separate batch — rank=30 surfaces the hook), this
// is also where captureException(err, {tags:{action, orgId}}) should land.

import { safeAuth } from "@/lib/auth-helper";

export interface ServerActionContext {
  action: string;
  orgId: string | null;
  userId: string | null;
  /** Optional collection size — e.g. bulk action's ids.length. */
  ids_count?: number;
}

// Default user-facing error string when an action throws. Generic enough
// to avoid leaking infra topology, specific enough to be actionable
// (the user can tell something went wrong and retry).
const DEFAULT_USER_ERROR =
  "Action failed. Please retry — if the issue persists, contact support.";

interface LogEntry extends ServerActionContext {
  msg: "server_action_error";
  status: "error";
  err_message: string;
  err_name: string;
  ts: string;
}

/**
 * Wraps a Server Action body. The wrapped fn receives the same auth-resolved
 * context the wrapper computed (so it doesn't have to call safeAuth again),
 * and a list of input ids (if applicable) to record in the structured log.
 *
 * On throw: emits one stdout JSON line with the structured envelope, and
 * returns DEFAULT_USER_ERROR (or the per-call userErrorMessage override) as
 * an Error so the caller's `try { … } catch` reads cleanly.
 *
 * Usage:
 *
 *   export const bulkUpdateFindingsAction = (ids, status) =>
 *     withServerAction("bulkUpdateFindingsAction", { idsCount: ids.length }, async (ctx) => {
 *       // … real body; throws bubble through the wrapper.
 *     });
 */
export async function withServerAction<T>(
  name: string,
  opts: { idsCount?: number },
  fn: (ctx: ServerActionContext) => Promise<T>,
): Promise<T | { __serverActionError: string }> {
  let ctx: ServerActionContext;
  try {
    const auth = await safeAuth();
    ctx = {
      action: name,
      orgId: auth.orgId,
      userId: auth.userId,
      ids_count: opts.idsCount,
    };
  } catch (authErr) {
    emit({
      msg: "server_action_error",
      status: "error",
      action: name,
      orgId: null,
      userId: null,
      ids_count: opts.idsCount,
      err_message: authErr instanceof Error ? authErr.message : String(authErr),
      err_name: authErr instanceof Error ? authErr.name : "AuthResolveError",
      ts: new Date().toISOString(),
    });
    return { __serverActionError: DEFAULT_USER_ERROR };
  }

  try {
    return await fn(ctx);
  } catch (err) {
    emit({
      msg: "server_action_error",
      status: "error",
      ...ctx,
      err_message: err instanceof Error ? err.message : String(err),
      err_name: err instanceof Error ? err.name : "UnknownError",
      ts: new Date().toISOString(),
    });
    return { __serverActionError: DEFAULT_USER_ERROR };
  }
}

function emit(entry: LogEntry): void {
  // One structured JSON line per error — pod logs are ingested as JSON
  // already (audit middleware on the API uses the same shape).
  // eslint-disable-next-line no-console
  console.error(JSON.stringify(entry));
}

/**
 * Type guard for the wrapper's user-facing error envelope. Server Actions
 * that consume withServerAction unwrap its result with this so the caller
 * sees the existing `{ success, error }` shape rather than a raw exception.
 */
export function isServerActionError<T>(
  v: T | { __serverActionError: string },
): v is { __serverActionError: string } {
  return (
    typeof v === "object" &&
    v !== null &&
    "__serverActionError" in (v as object)
  );
}
