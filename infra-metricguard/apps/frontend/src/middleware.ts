import { NextResponse, NextFetchEvent } from "next/server";
import type { NextRequest } from "next/server";

const CLERK_KEY = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
const isClerkConfigured = CLERK_KEY && CLERK_KEY.startsWith("pk_") && CLERK_KEY.length > 20;
const ADMIN_USER_ID = process.env.ADMIN_USER_ID;

if (process.env.NODE_ENV === "production" && ADMIN_USER_ID === "dev") {
  throw new Error(
    "middleware: ADMIN_USER_ID=\"dev\" is a development-only short-circuit and is refused in production. " +
      "Set ADMIN_USER_ID to a real Clerk user id (user_*) for prod deploys.",
  );
}

// Dynamic import to avoid Clerk validation when key is not configured
async function getClerkMiddleware() {
  const { clerkMiddleware, createRouteMatcher } = await import("@clerk/nextjs/server");

  const isPublicRoute = createRouteMatcher([
    "/",
    "/docs",
    "/faq",
    "/preview(.*)",
    "/sign-in(.*)",
    "/sign-up(.*)",
    "/api/health",
  ]);

  const isAdminRoute = createRouteMatcher(["/admin(.*)"]);

  return clerkMiddleware(async (auth, request) => {
    if (!isPublicRoute(request)) {
      await auth.protect();
    }
    if (isAdminRoute(request)) {
      const session = await auth();
      if (!session.userId || !ADMIN_USER_ID || session.userId !== ADMIN_USER_ID) {
        return new NextResponse(null, { status: 404 });
      }
    }
  });
}

export default async function middleware(request: NextRequest) {
  // When Clerk is not configured: fail-closed in production, pass-through in dev
  if (!isClerkConfigured) {
    if (process.env.NODE_ENV === "production") {
      return NextResponse.json(
        { error: "Auth not configured" },
        { status: 503 }
      );
    }
    return NextResponse.next();
  }

  const handler = await getClerkMiddleware();
  return handler(request, {} as NextFetchEvent);
}

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
