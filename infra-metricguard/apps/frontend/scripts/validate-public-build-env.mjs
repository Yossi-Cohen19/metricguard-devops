const buildEnv = process.env.METRICGUARD_BUILD_ENV || "production";
const clerkKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY || "";
const apiUrl = process.env.NEXT_PUBLIC_API_URL || "";

function fail(message) {
  console.error(message);
  process.exit(1);
}

if (!["production", "staging", "local"].includes(buildEnv)) {
  fail("METRICGUARD_BUILD_ENV must be production, staging, or local.");
}

if (buildEnv === "production" && !clerkKey.startsWith("pk_live_")) {
  fail("Production frontend builds require a live Clerk publishable key.");
}

if (buildEnv === "staging" && !clerkKey.startsWith("pk_test_")) {
  fail("Staging frontend builds require a test Clerk publishable key.");
}

if (buildEnv === "production" && apiUrl === "https://staging-api.metricguard.io") {
  fail("Production frontend builds must not target staging-api.metricguard.io.");
}

if (buildEnv === "staging" && apiUrl === "https://api.metricguard.io") {
  fail("Staging frontend builds must not target api.metricguard.io.");
}
