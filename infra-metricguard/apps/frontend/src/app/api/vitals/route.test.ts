import { describe, expect, it } from "vitest";

import { POST } from "./route";

function request(body: unknown): Request {
  return new Request("https://dashboard.metricguard.io/api/vitals", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

describe("/api/vitals", () => {
  it("accepts a valid opt-in RUM metric without returning a body", async () => {
    const res = await POST(
      request({
        name: "LCP",
        value: 1234,
        rating: "good",
        delta: 1234,
        id: "v3-1700000000000-1234567890",
        navigationType: "navigate",
        href: "/pricing",
        ts: 1_700_000_000_000,
      }),
    );

    expect(res.status).toBe(204);
    expect(await res.text()).toBe("");
  });

  it("rejects malformed payloads", async () => {
    const badJson = await POST(request("{not-json"));
    expect(badJson.status).toBe(400);

    const badMetric = await POST(request({ name: "LCP", value: "1234", id: "x" }));
    expect(badMetric.status).toBe(400);

    const nonObject = await POST(request("null"));
    expect(nonObject.status).toBe(400);
  });

  it("rejects oversized payloads", async () => {
    const res = await POST(request("x".repeat(4097)));
    expect(res.status).toBe(413);
  });
});
