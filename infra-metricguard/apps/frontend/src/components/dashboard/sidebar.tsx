"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ChevronLeft,
  ChevronRight,
  FileSearch,
  LayoutDashboard,
  Settings,
  Shield,
  ShieldCheck,
  User,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

// React Error Boundary to catch Clerk render errors (e.g. missing ClerkProvider)
class ClerkSafeBoundary extends React.Component<
  { fallback: React.ReactNode; children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { fallback: React.ReactNode; children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

// Clerk components — loaded via require to handle missing package gracefully
let OrganizationSwitcher: React.ComponentType<any> | null = null;
let UserButton: React.ComponentType<any> | null = null;
try {
  const clerk = require("@clerk/nextjs");
  OrganizationSwitcher = clerk.OrganizationSwitcher;
  UserButton = clerk.UserButton;
} catch {}

const clerkKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
const isClerkConfigured = clerkKey && clerkKey.startsWith("pk_") && clerkKey.length > 20;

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
      { href: "/settings", label: "Settings", icon: Settings },
    ],
  },
];

interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
}

export function Sidebar({ collapsed, onToggle }: SidebarProps) {
  const pathname = usePathname();

  const orgFallback = (
    <div className="rounded-md border bg-background px-3 py-2 text-sm text-muted-foreground">
      Local Dev Org
    </div>
  );

  const userFallback = (
    <div className="flex items-center gap-2 text-sm text-muted-foreground">
      <User className="h-5 w-5 shrink-0" />
      {!collapsed && <span>Dev User</span>}
    </div>
  );

  return (
    <aside
      className={cn(
        "flex h-screen flex-col border-r bg-card transition-all duration-300",
        collapsed ? "w-16" : "w-64"
      )}
    >
      {/* Brand */}
      <div className={cn("flex items-center gap-2 px-4 py-4", collapsed && "justify-center px-2")}>
        <Shield className="h-7 w-7 shrink-0 text-primary" />
        {!collapsed && <span className="text-lg font-bold tracking-tight">MetricGuard</span>}
      </div>

      {/* Org Switcher */}
      {!collapsed && (
        <div className="px-3 pb-3">
          {isClerkConfigured && OrganizationSwitcher ? (
            <ClerkSafeBoundary fallback={orgFallback}>
              <OrganizationSwitcher
                appearance={{
                  elements: {
                    rootBox: "w-full",
                    organizationSwitcherTrigger: "w-full justify-start rounded-md border bg-background px-3 py-2 text-sm",
                  },
                }}
              />
            </ClerkSafeBoundary>
          ) : (
            orgFallback
          )}
        </div>
      )}

      <Separator />

      {/* Nav */}
      <nav className="flex-1 p-2 space-y-4 overflow-y-auto">
        {navSections.map((section) => (
          <div key={section.title}>
            {!collapsed && (
              <p className="px-3 mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/60">
                {section.title}
              </p>
            )}
            <div className="space-y-1">
              {section.items.map((item) => {
                const active = pathname.startsWith(item.href);
                const link = (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={cn(
                      "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                      active
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                      collapsed && "justify-center px-0"
                    )}
                  >
                    <item.icon className="h-4 w-4 shrink-0" />
                    {!collapsed && <span>{item.label}</span>}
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

      <Separator />

      {/* Footer */}
      <div className={cn("flex items-center p-3", collapsed ? "flex-col gap-2" : "justify-between")}>
        {isClerkConfigured && UserButton ? (
          <ClerkSafeBoundary fallback={userFallback}>
            <UserButton appearance={{ elements: { avatarBox: "h-8 w-8" } }} />
          </ClerkSafeBoundary>
        ) : (
          userFallback
        )}
        <Button variant="ghost" size="icon" onClick={onToggle} className="h-8 w-8">
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </Button>
      </div>
    </aside>
  );
}
