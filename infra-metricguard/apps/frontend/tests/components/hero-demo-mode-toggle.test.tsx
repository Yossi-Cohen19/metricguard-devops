import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi } from "vitest";
import { HeroDemoModeToggle } from "@/components/hero/hero-demo-mode-toggle.client";

describe("HeroDemoModeToggle", () => {
  it("renders with the given initial state", () => {
    render(<HeroDemoModeToggle initialEnabled={false} action={vi.fn()} />);
    const sw = screen.getByRole("switch", { name: /demo mode/i });
    expect(sw).toHaveAttribute("aria-checked", "false");
  });

  it("flips immediately via useOptimistic before the server action resolves", async () => {
    const user = userEvent.setup();
    let resolveAction: (v: { enabled: boolean }) => void = () => {};
    const action = vi.fn(
      () => new Promise<{ enabled: boolean }>((r) => { resolveAction = r; })
    );
    render(<HeroDemoModeToggle initialEnabled={false} action={action} />);
    const sw = screen.getByRole("switch", { name: /demo mode/i });
    await user.click(sw);
    expect(sw).toHaveAttribute("aria-checked", "true");
    resolveAction({ enabled: true });
  });

  it("reverts the optimistic flip if the action rejects", async () => {
    const user = userEvent.setup();
    const action = vi.fn(() => Promise.reject(new Error("server down")));
    render(<HeroDemoModeToggle initialEnabled={false} action={action} />);
    const sw = screen.getByRole("switch", { name: /demo mode/i });
    await user.click(sw);
    await vi.waitFor(() => expect(sw).toHaveAttribute("aria-checked", "false"));
  });
});
