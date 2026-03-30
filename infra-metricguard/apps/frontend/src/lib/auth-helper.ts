import { ROLES } from "./roles";

const clerkKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
const isClerkConfigured = clerkKey && clerkKey.startsWith("pk_") && clerkKey.length > 20;

interface AuthResult {
  orgId: string | null;
  orgRole: string | null;
}

/**
 * Safe auth wrapper — returns Clerk auth when configured,
 * falls back to local dev defaults when Clerk is not available.
 */
export async function safeAuth(): Promise<AuthResult> {
  if (!isClerkConfigured) {
    return { orgId: "org_local_dev", orgRole: ROLES.VIEWER };
  }

  const { auth } = await import("@clerk/nextjs/server");
  const session = await auth();
  return {
    orgId: session.orgId ?? null,
    orgRole: session.orgRole ?? null,
  };
}
