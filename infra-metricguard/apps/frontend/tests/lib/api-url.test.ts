import { afterEach, describe, expect, it } from "vitest";

import { metricguardApiUrl } from "@/lib/api-url";

const ORIGINAL_ENV = {
  METRICGUARD_API_URL: process.env.METRICGUARD_API_URL,
  NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
};

afterEach(() => {
  if (ORIGINAL_ENV.METRICGUARD_API_URL === undefined) {
    delete process.env.METRICGUARD_API_URL;
  } else {
    process.env.METRICGUARD_API_URL = ORIGINAL_ENV.METRICGUARD_API_URL;
  }

  if (ORIGINAL_ENV.NEXT_PUBLIC_API_URL === undefined) {
    delete process.env.NEXT_PUBLIC_API_URL;
  } else {
    process.env.NEXT_PUBLIC_API_URL = ORIGINAL_ENV.NEXT_PUBLIC_API_URL;
  }
});

describe("metricguardApiUrl", () => {
  it("prefers the runtime private API URL over the build-time public URL", () => {
    process.env.METRICGUARD_API_URL = "http://metricguard-api:8080";
    process.env.NEXT_PUBLIC_API_URL = "https://staging-api.metricguard.io";

    expect(metricguardApiUrl()).toBe("http://metricguard-api:8080");
  });

  it("falls back to the public API URL when no private runtime URL is set", () => {
    delete process.env.METRICGUARD_API_URL;
    process.env.NEXT_PUBLIC_API_URL = "https://staging-api.metricguard.io";

    expect(metricguardApiUrl()).toBe("https://staging-api.metricguard.io");
  });

  it("defaults to production for local builds without API env", () => {
    delete process.env.METRICGUARD_API_URL;
    delete process.env.NEXT_PUBLIC_API_URL;

    expect(metricguardApiUrl()).toBe("https://api.metricguard.io");
  });
});
