import type { NextConfig } from "next";

import { version as appVersion } from "./package.json";

const nextConfig: NextConfig = {
  output: "standalone",
  env: {
    // H4-6: surface the build version to the client bundle so operators
    // can read the live build in the UI footer. Baked at `next build`
    // time from package.json — like NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY this
    // is a build-time value, not a runtime env var.
    NEXT_PUBLIC_APP_VERSION: appVersion,
  },
  experimental: {
    serverActions: {
      bodySizeLimit: "2mb",
    },
  },
  async headers() {
    // CSP is set per-request in middleware.ts so it can include a fresh
    // nonce on every response. The headers here are the static
    // defense-in-depth set that applies to all routes (including static
    // assets that bypass middleware).
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
