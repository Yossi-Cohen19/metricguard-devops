import { ROLES } from "./roles";

const clerkKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
const isClerkConfigured = clerkKey && clerkKey.startsWith("pk_") && clerkKey.length > 20;

interface AuthResult {
  orgId: string | null;
  orgRole: string | null;
  userId: string | null;
}

/**
 * Safe auth wrapper — returns Clerk auth when configured. Refuses to
 * fall back to the local-dev shim in production: a deploy that forgot
 * `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` (or set it to a CI placeholder)
 * must surface as a hard error, not silently render every visitor as
 * `org_local_dev`. G3-05.
 */
export async function safeAuth(): Promise<AuthResult> {
  if (!isClerkConfigured) {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "safeAuth: Clerk is not configured in production — refusing to fail open. " +
          "Set NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY (a Docker build arg, baked at build time).",
      );
    }
    return { orgId: "org_local_dev", orgRole: ROLES.VIEWER, userId: "user_local_dev" };
  }

  const { auth } = await import("@clerk/nextjs/server");
  const session = await auth();
  return {
    orgId: session.orgId ?? null,
    orgRole: session.orgRole ?? null,
    userId: session.userId ?? null,
  };
}
