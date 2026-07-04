"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { ChevronRight, Menu } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { HeroDemoModeToggle } from "@/components/hero/hero-demo-mode-toggle.client";
import { useThemedClerkAppearance } from "@/components/providers/themed-clerk-provider.client";

// Plan 4 Phase 3 Inc 13 Task 13.7 — Clerk UserButton relocated from the
// sidebar footer to the header right cluster (Yossi's V-or-E escalation
// reply, Reading B). The DemoModePanel in /settings keeps its own switch
// but adds a "→ Use the Demo toggle in the top-right" link so users
// discover the canonical control. We deliberately do NOT create a separate
// UserMenuDemoToggle component — the existing HeroDemoModeToggle (cookie
// backed) is the single canonical control surface.
const UserButton = dynamic(
  () => import("@clerk/nextjs").then((mod) => mod.UserButton),
  { ssr: false },
);

const clerkKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
const isClerkConfigured =
  typeof clerkKey === "string" && clerkKey.startsWith("pk_") && clerkKey.length > 20;

const USER_BUTTON_APPEARANCE = {
  elements: { avatarBox: "h-8 w-8" },
};

const breadcrumbMap: Record<string, string> = {
  "/overview": "Overview",
  "/findings": "Findings",
  "/settings": "Settings",
  "/credits": "Credits",
  "/teams": "Teams",
  "/policies": "Policies",
  "/admin": "Admin",
  "/admin/orgs": "Organisations",
};

interface HeaderProps {
  onMobileMenuOpen?: () => void;
  // Plan 4 Phase 3 Inc 6 Task 6.14 (GAP 14) — initial Demo Mode state read
  // from the cookie server-side in the (dashboard) layout. Header hands it
  // to the client toggle so we never flash the wrong state on hydrate.
  initialDemoMode?: boolean;
}

export function Header({ onMobileMenuOpen, initialDemoMode = false }: HeaderProps) {
  const pathname = usePathname();
  const userButtonAppearance = useThemedClerkAppearance(USER_BUTTON_APPEARANCE);

  const segments = pathname.split("/").filter(Boolean);
  const breadcrumbs = segments.map((segment, i) => {
    const path = "/" + segments.slice(0, i + 1).join("/");
    return {
      label: breadcrumbMap[path] || segment.charAt(0).toUpperCase() + segment.slice(1),
      path,
      isLast: i === segments.length - 1,
    };
  });

  return (
    <header className="sticky top-0 z-10 flex h-14 items-center justify-between border-b bg-background/80 px-4 backdrop-blur-sm lg:px-6">
      <div className="flex items-center gap-3">
        {/* Hamburger — only on mobile */}
        {onMobileMenuOpen && (
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 lg:hidden"
            onClick={onMobileMenuOpen}
            aria-label="Open menu"
          >
            <Menu aria-hidden="true" className="h-5 w-5" />
          </Button>
        )}

        {/* Breadcrumbs */}
        <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-sm">
          <span className="text-muted-foreground">MetricGuard</span>
          {breadcrumbs.map((crumb) => (
            <span key={crumb.path} className="flex items-center gap-1">
              <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 text-muted-foreground" />
              <span className={crumb.isLast ? "font-medium text-foreground" : "text-muted-foreground"}>
                {crumb.label}
              </span>
            </span>
          ))}
        </nav>
      </div>

      {/* Right section */}
      <div className="flex items-center gap-3">
        <button
          onClick={() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true }))}
          aria-label="Open command search"
          className="hidden items-center gap-2 rounded-md border bg-muted/50 px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted sm:flex"
        >
          <span>Search...</span>
          <kbd className="rounded border bg-background px-1.5 py-0.5 text-[10px] font-mono">⌘K</kbd>
        </button>
        {/* Task 6.14 — one-click anonymize toggle, hydrates with the cookie
            value the (dashboard) layout fetched server-side. Inc 13 Task 13.7
            keeps this toggle here (canonical control) and adds the Clerk
            UserButton as its right-side neighbour so the avatar + Demo
            toggle live in the same cluster (Yossi V-or-E Reading B). */}
        <HeroDemoModeToggle initialEnabled={initialDemoMode} />
        <ThemeToggle />
        {isClerkConfigured && <UserButton appearance={userButtonAppearance} />}
      </div>
    </header>
  );
}
