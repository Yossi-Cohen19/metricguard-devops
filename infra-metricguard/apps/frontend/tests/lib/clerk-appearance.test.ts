import { describe, expect, it } from "vitest";
import {
  clerkAuthAppearance,
  clerkThemeModeFromResolvedTheme,
  createClerkAppearance,
} from "@/lib/clerk-appearance";

describe("clerk appearance", () => {
  it("uses readable light and dark color variables", () => {
    const dark = createClerkAppearance("dark");
    const light = createClerkAppearance("light");

    expect(dark.variables.colorBackground).toBe("#0b1120");
    expect(dark.variables.colorForeground).toBe("#e5e7eb");
    expect(dark.variables.colorInput).toBe("#0f172a");
    expect(dark.variables.colorInputForeground).toBe("#e5e7eb");
    expect(dark.variables.colorText).toBe("#e5e7eb");
    expect(light.variables.colorBackground).toBe("#ffffff");
    expect(light.variables.colorForeground).toBe("#0f172a");
    expect(light.variables.colorInput).toBe("#f8fafc");
    expect(light.variables.colorInputForeground).toBe("#0f172a");
    expect(light.variables.colorText).toBe("#0f172a");
  });

  it("merges component-specific element overrides into the shared theme", () => {
    const appearance = createClerkAppearance("dark", {
      elements: { rootBox: "w-full min-w-0" },
    });

    expect(appearance.elements.rootBox).toContain("w-full min-w-0");
    expect(appearance.elements.rootBox).toContain("mg-clerk-theme-dark");
    expect(appearance.elements.organizationSwitcherPopoverCard).toContain("bg-popover");
    expect(appearance.elements.userButtonPopoverCard).toContain("text-popover-foreground");
  });

  it("keeps auth forms on the dark auth-shell palette", () => {
    expect(clerkAuthAppearance.variables.colorInputForeground).toBe("#e5e7eb");
    expect(clerkAuthAppearance.variables.colorText).toBe("#e5e7eb");
    expect(clerkAuthAppearance.elements.card).toContain("bg-slate-950/85");
  });

  it("defaults unresolved themes to dark to match the app default", () => {
    expect(clerkThemeModeFromResolvedTheme(undefined)).toBe("dark");
    expect(clerkThemeModeFromResolvedTheme("system")).toBe("dark");
    expect(clerkThemeModeFromResolvedTheme("light")).toBe("light");
  });
});
