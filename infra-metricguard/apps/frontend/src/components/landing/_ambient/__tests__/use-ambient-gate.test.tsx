// src/components/landing/_ambient/__tests__/use-ambient-gate.test.tsx
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useAmbientGate } from "../use-ambient-gate";

function setSearch(search: string) {
  const url = new URL(`http://localhost/${search}`);
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...window.location, search: url.search },
  });
}
function setReducedMotion(matches: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query.includes("prefers-reduced-motion") ? matches : false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

afterEach(() => {
  setSearch("");
  setReducedMotion(false);
});

describe("useAmbientGate", () => {
  it("defaults to playable (no gate)", () => {
    setSearch("");
    setReducedMotion(false);
    const { result } = renderHook(() => useAmbientGate());
    expect(result.current).toEqual({ ambientOff: false, posterOnly: false });
  });
  it("ambientOff on ?ambient=off", () => {
    setSearch("?ambient=off");
    const { result } = renderHook(() => useAmbientGate());
    expect(result.current.ambientOff).toBe(true);
  });
  it("posterOnly on ?snapshot=true", () => {
    setSearch("?snapshot=true");
    const { result } = renderHook(() => useAmbientGate());
    expect(result.current.posterOnly).toBe(true);
  });
  it("posterOnly on prefers-reduced-motion", () => {
    setReducedMotion(true);
    const { result } = renderHook(() => useAmbientGate());
    expect(result.current.posterOnly).toBe(true);
  });
});
