import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("Findings report receipt state wiring", () => {
  const source = readFileSync(resolve(__dirname, "..", "page.tsx"), "utf8");

  it("loads findings and recent reports independently", () => {
    expect(source).toContain("fetchRecentReports(licenseKey)");
    expect(source).toContain("Promise.all");
    expect(source).toContain("loadRecentReportsData");
    expect(source).toContain('<RecentScansTimeline unavailable />');
  });

  it("keeps missing license, authorization failure, and API failure distinct", () => {
    expect(source).toContain("if (!licenseKey)");
    expect(source).toContain('data.kind === "authorization"');
    expect(source).toContain('data.kind === "unavailable"');
    expect(source).toContain("License access needs attention");
    expect(source).toContain('<ServiceUnavailable surface="Findings" />');
  });

  it("uses report presence to separate a clean upload from no upload", () => {
    expect(source).toContain("if (reports.length > 0)");
    expect(source).toContain("<RecentScansTimeline scans={reports} />");
    expect(source).toContain("<RecentScansTimeline scans={[]} />");
  });

  it("does not claim an asynchronous processing state", () => {
    expect(source).not.toMatch(/processing spinner|still processing|processing your report/i);
  });
});
