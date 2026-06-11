"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Command } from "cmdk";
import {
  CreditCard,
  FileSearch,
  LayoutDashboard,
  ListChecks,
  Settings,
  Download,
  GitBranch,
  Search,
  ShieldCheck,
  Users,
  Zap,
} from "lucide-react";

const groups = [
  {
    heading: "Navigation",
    items: [
      { label: "Overview", icon: LayoutDashboard, href: "/overview" },
      { label: "Teams", icon: Users, href: "/teams" },
      { label: "Policies", icon: ShieldCheck, href: "/policies" },
      { label: "Findings", icon: FileSearch, href: "/findings" },
      { label: "Credits", icon: CreditCard, href: "/credits" },
      { label: "Settings", icon: Settings, href: "/settings" },
    ],
  },
  {
    heading: "Settings sections",
    items: [
      { label: "License key", icon: ListChecks, href: "/settings#license-key" },
      { label: "Billing", icon: CreditCard, href: "/settings#billing" },
      { label: "Integrations", icon: Zap, href: "/settings#integrations" },
      { label: "Roles and permissions", icon: Users, href: "/settings#roles" },
    ],
  },
  {
    heading: "Repositories",
    items: [
      { label: "billing-service", icon: GitBranch, href: "/findings?repo=billing-service" },
      { label: "data-pipeline", icon: GitBranch, href: "/findings?repo=data-pipeline" },
      { label: "user-service", icon: GitBranch, href: "/findings?repo=user-service" },
      { label: "api-gateway", icon: GitBranch, href: "/findings?repo=api-gateway" },
    ],
  },
  {
    heading: "Actions",
    items: [
      { label: "Export PDF Report", icon: Download, href: "#export" },
      { label: "Run Deep Scan", icon: Zap, href: "#scan" },
    ],
  },
];

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const router = useRouter();

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        setOpen((prev) => !prev);
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  function handleSelect(href: string) {
    setOpen(false);
    if (href.startsWith("#")) return; // Stub actions
    router.push(href);
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50">
      {/* Overlay */}
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={() => setOpen(false)}
      />

      {/* Dialog */}
      <div className="absolute left-1/2 top-[20%] w-full max-w-lg -translate-x-1/2">
        <Command className="overflow-hidden rounded-xl border bg-popover shadow-2xl glow-md">
          {/* Input */}
          <div className="flex items-center gap-3 border-b px-4 py-3">
            <Search className="h-4 w-4 text-muted-foreground shrink-0" />
            <Command.Input
              placeholder="Search findings, repos, or navigate..."
              className="flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            />
            <kbd className="pointer-events-none rounded border bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
              ESC
            </kbd>
          </div>

          {/* Results */}
          <Command.List className="max-h-72 overflow-y-auto p-2">
            <Command.Empty className="px-4 py-8 text-center text-sm text-muted-foreground">
              No results found.
            </Command.Empty>

            {groups.map((group) => (
              <Command.Group key={group.heading} heading={group.heading}>
                {group.items.map((item) => (
                  <Command.Item
                    key={item.label}
                    value={item.label}
                    onSelect={() => handleSelect(item.href)}
                    className="flex cursor-pointer items-center gap-3 rounded-md px-3 py-2.5 text-sm aria-selected:bg-accent"
                  >
                    <item.icon className="h-4 w-4 text-muted-foreground" />
                    <span>{item.label}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            ))}
          </Command.List>

          {/* Footer */}
          <div className="flex items-center justify-between border-t px-4 py-2">
            <span className="text-[10px] text-muted-foreground">MetricGuard v3</span>
            <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
              <span>Navigate</span>
              <kbd className="rounded border bg-muted px-1 py-0.5 font-mono">↑↓</kbd>
              <span>Select</span>
              <kbd className="rounded border bg-muted px-1 py-0.5 font-mono">↵</kbd>
            </div>
          </div>
        </Command>
      </div>
    </div>
  );
}
