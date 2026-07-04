"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import {
  ChevronLeft,
  ChevronRight,
  CreditCard,
  FileSearch,
  LayoutDashboard,
  Settings,
  Shield,
  ShieldCheck,
  User,
  Users,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useThemedClerkAppearance } from "@/components/providers/themed-clerk-provider.client";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { isCreditsTier, isEnterpriseTier } from "@/lib/license/tier";
import { cn } from "@/lib/utils";

const OrganizationSwitcher = dynamic(
  () => import("@clerk/nextjs").then((mod) => mod.OrganizationSwitcher),
  { ssr: false }
);

// Plan 4 Phase 3 Inc 13 Task 13.7 — UserButton moved to header right
// cluster. The sidebar no longer imports it; the import was removed to
// avoid pulling Clerk into the sidebar bundle for no reason.

const clerkKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
const isClerkConfigured = clerkKey && clerkKey.startsWith("pk_") && clerkKey.length > 20;

const DESKTOP_ORG_SWITCHER_APPEARANCE = {
  elements: {
    // Plan 4 Phase 3 Inc 13 Task 13.14 — `min-w-0` on the
    // rootBox + `truncate` on the trigger label so long
    // org names ellipsis-truncate instead of overflowing
    // the sidebar gutter.
    rootBox: "w-full min-w-0",
    organizationSwitcherTrigger:
      "w-full min-w-0 justify-start rounded-md border bg-background px-3 py-2 text-sm",
    organizationSwitcherTriggerIcon: "shrink-0",
    organizationPreviewMainIdentifier: "truncate min-w-0",
  },
};

const MOBILE_ORG_SWITCHER_APPEARANCE = {
  elements: {
    rootBox: "w-full",
    organizationSwitcherTrigger:
      "w-full justify-start rounded-md border bg-background px-3 py-2 text-sm",
  },
};

const navSections = [
  {
    title: "FinOps",
    items: [
      { href: "/overview", label: "Overview", icon: LayoutDashboard },
      { href: "/teams", label: "Teams", icon: Users },
    ],
  },
  {
    title: "Governance",
    items: [
      { href: "/policies", label: "Policies", icon: ShieldCheck },
      { href: "/findings", label: "Findings", icon: FileSearch },
    ],
  },
  {
    title: "System",
    items: [
      { href: "/credits", label: "Credits", icon: CreditCard },
      { href: "/settings", label: "Settings", icon: Settings },
    ],
  },
];

interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
  mobileOpen?: boolean;
  onMobileClose?: () => void;
  initialTier?: string | null;
}

function TierChip({
  tier,
  collapsed,
}: {
  tier: string | null | undefined;
  collapsed: boolean;
}) {
  // Plan 4 Phase 1 Task 6.15 iteration — durable tier indicator under the
  // brand, sourced from /api/proxy/billing/tier-check (DB tier column,
  // not the key prefix). Without this, an Enterprise org keyed mg_basic_*
  // sees "mg_basic" everywhere and no tier label anywhere (Yossi-flagged).
  //
  // ITERATION 2: render even for "free" tier so the user always knows what
  // their current tier is. The prior "hide on free" gate was opinionated
  // sidebar cleanliness but it left free orgs with no tier indicator at
  // all, defeating the Yossi-flagged bug fix.
  if (!tier) return null;
  const label = tierLabelLocal(tier);
  if (collapsed) {
    return (
      <span
        data-testid="sidebar-tier-dot"
        title={label}
        aria-label={`License tier: ${label}`}
        className="mx-auto block h-1.5 w-1.5 rounded-full bg-severity-medium"
      />
    );
  }
  return (
    <span
      data-testid="sidebar-tier-chip"
      aria-label={`License tier: ${label}`}
      className="mx-3 mb-2 inline-flex w-fit items-center rounded-full border border-border bg-card px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-foreground"
    >
      {label}
    </span>
  );
}

function tierLabelLocal(tier: string): string {
  const t = tier.toLowerCase();
  if (isEnterpriseTier(t)) return "Enterprise";
  if (t === "credits") return "Pay-as-you-Go";
  if (t === "basic") return "Basic";
  return "Free";
}

function normalizeTierInfo(tier: string | null | undefined): { tier: string } | null {
  if (!tier) return null;
  const normalized = tier.toLowerCase();
  if (isEnterpriseTier(normalized)) return { tier: normalized };
  if (isCreditsTier(normalized)) return { tier: "credits" };
  if (normalized === "basic") return { tier: "basic" };
  return { tier: "free" };
}

function shouldAcceptClientTier(
  currentTier: string | null | undefined,
  nextTier: string | null | undefined,
): boolean {
  if (!nextTier) return false;
  if (isEnterpriseTier(currentTier)) return isEnterpriseTier(nextTier);
  const currentPaid = isEnterpriseTier(currentTier) || isCreditsTier(currentTier);
  const nextPaid = isEnterpriseTier(nextTier) || isCreditsTier(nextTier);
  return nextPaid || !currentPaid;
}

function NavItems({
  collapsed,
  pathname,
  tierInfo,
  onItemClick,
}: {
  collapsed: boolean;
  pathname: string;
  tierInfo: { tier: string; available?: number } | null;
  onItemClick?: () => void;
}) {
  return (
    <nav aria-label="Primary dashboard" className="flex-1 p-2 space-y-4 overflow-y-auto">
      {navSections.map((section, idx) => (
        // Plan 4 Phase 2 Task 8.1 (GAP 11) — divider + spacing between
        // sections (not before the first one) to give the eyebrow real
        // chrome instead of floating un-grouped labels.
        <div key={section.title} className={cn(idx > 0 && "border-t border-border/30 pt-3 mt-3")}>
          {!collapsed && (
            // Plan 4 Phase 2 Task 8.1 (GAP 11) — bump section eyebrow to
            // Bold-Editorial type ramp: mono + wider tracking + slightly
            // higher-contrast muted so the label reads at the same beat as
            // the new PageHeader eyebrow.
            <p className="px-3 mb-1 text-[0.7rem] font-mono uppercase tracking-[0.16em] text-muted-foreground">
              {section.title}
            </p>
          )}
          <div className="space-y-1">
            {section.items.map((item) => {
              const active = pathname.startsWith(item.href);
              const isCreditItem = item.href === "/credits";
              const pill = !collapsed && isCreditItem && tierInfo ? (
                isEnterpriseTier(tierInfo.tier) ? (
                  <span className="ml-auto text-[10px] font-semibold rounded-full bg-severity-medium/20 text-severity-medium px-1.5 py-0.5 leading-none">ENT</span>
                ) : isCreditsTier(tierInfo.tier) ? (
                  <span className="ml-auto text-[10px] font-mono font-semibold rounded-full bg-primary/15 text-primary px-1.5 py-0.5 leading-none">
                    {tierInfo.available ?? "—"}
                  </span>
                ) : null
              ) : null;

              const link = (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  onClick={onItemClick}
                  className={cn(
                    "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                    active
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                    collapsed && "justify-center px-0"
                  )}
                >
                  <item.icon aria-hidden="true" className="h-4 w-4 shrink-0" />
                  {!collapsed && <span>{item.label}</span>}
                  {pill}
                </Link>
              );

              if (collapsed) {
                return (
                  <Tooltip key={item.href}>
                    <TooltipTrigger asChild>{link}</TooltipTrigger>
                    <TooltipContent side="right">{item.label}</TooltipContent>
                  </Tooltip>
                );
              }

              return <div key={item.href}>{link}</div>;
            })}
          </div>
        </div>
      ))}
    </nav>
  );
}

export function Sidebar({
  collapsed,
  onToggle,
  mobileOpen,
  onMobileClose,
  initialTier,
}: SidebarProps) {
  const pathname = usePathname();
  const [tierInfo, setTierInfo] = useState<{ tier: string; available?: number } | null>(() =>
    normalizeTierInfo(initialTier)
  );
  const desktopOrgSwitcherAppearance = useThemedClerkAppearance(DESKTOP_ORG_SWITCHER_APPEARANCE);
  const mobileOrgSwitcherAppearance = useThemedClerkAppearance(MOBILE_ORG_SWITCHER_APPEARANCE);

  useEffect(() => {
    const normalized = normalizeTierInfo(initialTier);
    if (normalized) setTierInfo(normalized);
  }, [initialTier]);

  // Fetch fresh tier+balance for the active Clerk org. This used to keep a
  // 60-second sessionStorage cache under one global key, which meant org
  // switching could briefly show the previous org's tier or credit balance.
  useEffect(() => {
    const controller = new AbortController();
    const persist = (value: { tier: string; available?: number }) => {
      setTierInfo((current) => {
        if (!shouldAcceptClientTier(current?.tier, value.tier)) return current;
        return value;
      });
    };

    fetch("/api/proxy/billing/tier-check", { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d || controller.signal.aborted) return;
        if (isCreditsTier(d.tier)) {
          fetch("/api/credits/balance", { signal: controller.signal })
            .then((r) => (r.ok ? r.json() : null))
            .then((b) => {
              if (controller.signal.aborted) return;
              persist({ tier: "credits", available: b?.available ?? 0 });
            })
            .catch(() => {
              if (!controller.signal.aborted) persist({ tier: "credits" });
            });
        } else {
          persist({ tier: d.tier ?? "free" });
        }
      })
      .catch(() => {});

    return () => controller.abort();
  }, []);

  // Plan 4 Phase 3 Inc 13 Task 13.14 — long org/repo names overflow the
  // sidebar trigger and clip on narrow viewports. The wrappers now carry
  // `min-w-0` (the canonical flex-child fix) + `truncate` on the visible
  // text so the names ellipsis-truncate at the trigger edge. Hover
  // surfaces the full name via the title attribute on the fallback (the
  // Clerk-controlled OrganizationSwitcher renders its own tooltip via
  // appearance.elements).
  const orgFallback = (
    <div
      data-testid="sidebar-org-name"
      title="Local Dev Org"
      className="min-w-0 truncate rounded-md border bg-background px-3 py-2 text-sm text-muted-foreground"
    >
      Local Dev Org
    </div>
  );

  const userFallback = (
    <div className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
      <User aria-hidden="true" className="h-5 w-5 shrink-0" />
      {!collapsed && (
        <span
          data-testid="sidebar-user-name"
          title="Dev User"
          className="min-w-0 truncate"
        >
          Dev User
        </span>
      )}
    </div>
  );

  return (
    <>
      {/* Desktop sidebar — hidden below lg */}
      <aside
        className={cn(
          "hidden lg:flex h-screen flex-col border-r bg-card transition-all duration-300",
          collapsed ? "w-16" : "w-64"
        )}
      >
        {/* Brand */}
        <Link
          href="/overview"
          className={cn("flex items-center gap-2 px-4 py-4 transition-opacity hover:opacity-80", collapsed && "justify-center px-2")}
        >
          <Shield aria-hidden="true" className="h-7 w-7 shrink-0 text-primary" />
          {!collapsed && <span className="text-lg font-bold tracking-tight">MetricGuard</span>}
        </Link>

        {/* Plan 4 Phase 1 Task 6.15 — tier chip below brand */}
        <TierChip tier={tierInfo?.tier} collapsed={collapsed} />

        {/* Org Switcher */}
        {!collapsed && (
          <div
            data-testid="sidebar-org-switcher"
            className="min-w-0 px-3 pb-3"
          >
            {isClerkConfigured ? (
              <OrganizationSwitcher
                appearance={desktopOrgSwitcherAppearance}
                organizationProfileProps={{ appearance: desktopOrgSwitcherAppearance }}
              />
            ) : (
              orgFallback
            )}
          </div>
        )}

        <Separator />

        <NavItems collapsed={collapsed} pathname={pathname} tierInfo={tierInfo} />

        <Separator />

        {/* Footer — Plan 4 Phase 3 Inc 13 Task 13.7: UserButton relocated
            to the dashboard header right cluster (Yossi V-or-E Reading B).
            Sidebar footer now only carries the collapse-toggle. The
            local-dev fallback avatar still renders so non-Clerk dev mode
            doesn't look broken. */}
        <div className={cn("flex items-center p-3", collapsed ? "flex-col gap-2" : "justify-between")}>
          {!isClerkConfigured && userFallback}
          <Button
            variant="ghost"
            size="icon"
            onClick={onToggle}
            className="h-8 w-8"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? <ChevronRight aria-hidden="true" className="h-4 w-4" /> : <ChevronLeft aria-hidden="true" className="h-4 w-4" />}
          </Button>
        </div>
      </aside>

      {/* Mobile drawer — visible below lg when open */}
      {mobileOpen && (
        <>
          {/* Backdrop */}
          <div
            className="fixed inset-0 z-40 bg-background/80 backdrop-blur-sm lg:hidden"
            onClick={onMobileClose}
            aria-hidden="true"
          />

          {/* Drawer panel */}
          <aside className="fixed inset-y-0 left-0 z-50 flex w-72 flex-col border-r bg-card lg:hidden">
            {/* Brand + close */}
            <div className="flex items-center justify-between px-4 py-4">
              <Link
                href="/overview"
                onClick={onMobileClose}
                className="flex items-center gap-2 transition-opacity hover:opacity-80"
              >
                <Shield aria-hidden="true" className="h-7 w-7 shrink-0 text-primary" />
                <span className="text-lg font-bold tracking-tight">MetricGuard</span>
              </Link>
              <Button variant="ghost" size="icon" onClick={onMobileClose} className="h-8 w-8" aria-label="Close menu">
                <X aria-hidden="true" className="h-4 w-4" />
              </Button>
            </div>

            {/* Org Switcher */}
            <div className="px-3 pb-3">
              {isClerkConfigured ? (
                <OrganizationSwitcher
                  appearance={mobileOrgSwitcherAppearance}
                  organizationProfileProps={{ appearance: mobileOrgSwitcherAppearance }}
                />
              ) : (
                orgFallback
              )}
            </div>

            <Separator />

            <NavItems collapsed={false} pathname={pathname} tierInfo={tierInfo} onItemClick={onMobileClose} />

            <Separator />

            {/* Footer — Inc 13 Task 13.7: UserButton moved to header
                right cluster. Mobile drawer footer left empty when Clerk
                is configured (the avatar lives in the header); the
                local-dev fallback still renders so dev mode looks right. */}
            <div className="flex items-center justify-between p-3">
              {!isClerkConfigured && userFallback}
            </div>
          </aside>
        </>
      )}
    </>
  );
}
