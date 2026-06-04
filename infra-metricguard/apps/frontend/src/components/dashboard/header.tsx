"use client";

import { usePathname } from "next/navigation";
import { ChevronRight, Menu } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { HeroDemoModeToggle } from "@/components/hero/hero-demo-mode-toggle.client";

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
        <nav className="flex items-center gap-1 text-sm">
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
          className="hidden items-center gap-2 rounded-md border bg-muted/50 px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted sm:flex"
        >
          <span>Search...</span>
          <kbd className="rounded border bg-background px-1.5 py-0.5 text-[10px] font-mono">⌘K</kbd>
        </button>
        {/* Task 6.14 — one-click anonymize toggle, hydrates with the cookie
            value the (dashboard) layout fetched server-side. */}
        <HeroDemoModeToggle initialEnabled={initialDemoMode} />
        <ThemeToggle />
      </div>
    </header>
  );
}
