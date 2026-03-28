"use client";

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

// Lazy-load Clerk components to avoid crashes when ClerkProvider isn't ready
function ClerkOrgSwitcher(props: any) {
  try {
    const { OrganizationSwitcher } = require("@clerk/nextjs");
    return <OrganizationSwitcher {...props} />;
  } catch {
    return null;
  }
}

function ClerkUserButton(props: any) {
  try {
    const { UserButton } = require("@clerk/nextjs");
    return <UserButton {...props} />;
  } catch {
    return null;
  }
}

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

// Flat list for iteration compatibility
const navItems = navSections.flatMap(s => s.items);

interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
}

export function Sidebar({ collapsed, onToggle }: SidebarProps) {
  const pathname = usePathname();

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
          {isClerkConfigured ? (
            <ClerkOrgSwitcher
              appearance={{
                elements: {
                  rootBox: "w-full",
                  organizationSwitcherTrigger: "w-full justify-start rounded-md border bg-background px-3 py-2 text-sm",
                },
              }}
            />
          ) : (
            <div className="rounded-md border bg-background px-3 py-2 text-sm text-muted-foreground">
              Local Dev Org
            </div>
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
        {isClerkConfigured ? (
          <ClerkUserButton appearance={{ elements: { avatarBox: "h-8 w-8" } }} />
        ) : (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <User className="h-5 w-5 shrink-0" />
            {!collapsed && <span>Dev User</span>}
          </div>
        )}
        <Button variant="ghost" size="icon" onClick={onToggle} className="h-8 w-8">
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </Button>
      </div>
    </aside>
  );
}
