import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";

const LEGACY_RIGHT_CLOSE_CLASSES =
  "absolute right-4 top-4 rounded-sm opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring";

function getOpenOverlay() {
  return document.querySelector<HTMLElement>(
    '[data-state="open"][class*="fixed inset-0"]',
  );
}

function SheetHarness({ side }: { side?: "right" | "bottom" }) {
  return (
    <Sheet>
      <SheetTrigger>Open settings</SheetTrigger>
      <SheetContent side={side} data-testid="sheet-content">
        <SheetHeader>
          <SheetTitle>Scan settings</SheetTitle>
          <SheetDescription>Choose how MetricGuard scans this repository.</SheetDescription>
        </SheetHeader>
        <p>Sheet body</p>
      </SheetContent>
    </Sheet>
  );
}

async function openSheet(side?: "right" | "bottom") {
  const user = userEvent.setup();
  render(<SheetHarness side={side} />);
  const trigger = screen.getByRole("button", { name: "Open settings" });
  await user.click(trigger);
  const dialog = await screen.findByRole("dialog", { name: "Scan settings" });
  return { dialog, trigger, user };
}

describe("Sheet", () => {
  it.each([
    ["default", undefined],
    ["explicit right", "right" as const],
  ])("preserves the %s right-side container contract", async (_label, side) => {
    const { dialog } = await openSheet(side);

    expect(dialog).toHaveClass(
      "inset-y-0",
      "right-0",
      "h-full",
      "w-3/4",
      "border-l",
      "data-[state=closed]:slide-out-to-right",
      "data-[state=open]:slide-in-from-right",
      "sm:max-w-xl",
    );
    expect(dialog).not.toHaveClass("bottom-0", "rounded-t-2xl");
    expect(getOpenOverlay()).not.toHaveClass(
      "motion-reduce:data-[state=closed]:animate-none",
      "motion-reduce:data-[state=open]:animate-none",
    );
  });

  it.each([
    ["default", undefined],
    ["explicit right", "right" as const],
  ])("preserves the exact legacy close classes for %s", async (_label, side) => {
    await openSheet(side);
    const close = screen.getByRole("button", { name: "Close" });

    expect(close).toHaveAttribute("class", LEGACY_RIGHT_CLOSE_CLASSES);
    expect(close).not.toHaveClass("flex", "h-11", "w-11", "rounded-md");
  });

  it("renders a bounded, bottom-anchored sheet with open-only scrolling and reduced motion", async () => {
    const { dialog } = await openSheet("bottom");

    expect(dialog).toHaveClass(
      "inset-x-0",
      "bottom-0",
      "w-full",
      "max-h-[85dvh]",
      "overflow-y-hidden",
      "rounded-t-2xl",
      "border-t",
      "data-[state=open]:overflow-y-auto",
      "data-[state=closed]:slide-out-to-bottom",
      "data-[state=open]:slide-in-from-bottom",
      "motion-reduce:transition-none",
      "motion-reduce:data-[state=closed]:animate-none",
      "motion-reduce:data-[state=open]:animate-none",
    );
    expect(dialog).not.toHaveClass("inset-y-0", "right-0", "border-l");
    expect(getOpenOverlay()).toHaveClass(
      "motion-reduce:data-[state=closed]:animate-none",
      "motion-reduce:data-[state=open]:animate-none",
    );
  });

  it("exposes its title, description, and a 44px close target accessibly", async () => {
    const { dialog } = await openSheet("bottom");

    expect(dialog).toHaveAccessibleName("Scan settings");
    expect(dialog).toHaveAccessibleDescription(
      "Choose how MetricGuard scans this repository.",
    );
    expect(screen.getByRole("button", { name: "Close" })).toHaveClass(
      "flex",
      "h-11",
      "w-11",
      "rounded-md",
    );
    expect(screen.getByRole("button", { name: "Close" })).not.toHaveClass("rounded-sm");
  });

  it("closes on Escape and restores focus to the exact trigger", async () => {
    const { trigger, user } = await openSheet("bottom");

    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
    await user.keyboard("{Escape}");

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });

  it("closes from the backdrop and restores focus to the exact trigger", async () => {
    const { trigger } = await openSheet("bottom");
    const overlay = getOpenOverlay();
    expect(overlay).not.toBeNull();

    fireEvent.pointerDown(overlay as HTMLElement, { button: 0, ctrlKey: false });
    fireEvent.click(overlay as HTMLElement, { button: 0 });

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });
});
