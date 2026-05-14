const ADMIN_USER_ID = process.env.ADMIN_USER_ID;

/**
 * Single source of truth for the admin gate. Returns the Clerk user id
 * when the caller is authenticated as the configured admin, or `null`
 * otherwise. Production deploys MUST set `ADMIN_USER_ID` to a real
 * Clerk user id (`user_*`); the `"dev"` short-circuit is dev-only and
 * is hard-refused when `NODE_ENV === "production"`.
 */
export async function getAdminUserId(): Promise<string | null> {
  if (process.env.NODE_ENV === "production" && ADMIN_USER_ID === "dev") {
    throw new Error(
      "admin-auth: ADMIN_USER_ID=\"dev\" is a development-only short-circuit and is refused in production. " +
        "Set ADMIN_USER_ID to a real Clerk user id (user_*) for prod deploys.",
    );
  }

  const clerkKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
  const isClerkConfigured = !!clerkKey && clerkKey.startsWith("pk_") && clerkKey.length > 20;

  if (!isClerkConfigured) {
    if (process.env.NODE_ENV !== "production" && ADMIN_USER_ID === "dev") {
      return "dev";
    }
    return null;
  }

  const { auth } = await import("@clerk/nextjs/server");
  const session = await auth();
  const userId = session.userId ?? null;
  if (!userId || !ADMIN_USER_ID || userId !== ADMIN_USER_ID) {
    return null;
  }
  return userId;
}
