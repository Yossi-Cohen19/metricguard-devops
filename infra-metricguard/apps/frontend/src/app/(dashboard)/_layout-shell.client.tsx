"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { Sidebar } from "@/components/dashboard/sidebar";
import { Header } from "@/components/dashboard/header";

// rank=63: CommandPalette returns null until ⌘K is pressed. Defer its
// chunk + the cmdk vendor bundle so the initial dashboard payload is
// lighter.
const CommandPalette = dynamic(
  () => import("@/components/dashboard/command-palette").then((m) => m.CommandPalette),
  { ssr: false },
);

// Plan 4 Phase 3 Inc 6 Task 6.14 — the layout becomes a Server Component so
// it can read the Demo Mode cookie; the interactive sidebar / mobile-open /
// command-palette wiring lives here in the client shell.
export function DashboardLayoutShell({
  children,
  demoMode,
  initialTier,
}: {
  children: React.ReactNode;
  demoMode: boolean;
  initialTier?: string | null;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="flex h-screen overflow-hidden">
      <Sidebar
        collapsed={collapsed}
        onToggle={() => setCollapsed(!collapsed)}
        mobileOpen={mobileOpen}
        onMobileClose={() => setMobileOpen(false)}
        initialTier={initialTier}
      />
      <div className="flex flex-1 flex-col overflow-hidden">
        <Header
          onMobileMenuOpen={() => setMobileOpen(true)}
          initialDemoMode={demoMode}
        />
        <main className="dashboard-mesh-page flex-1 overflow-y-auto p-6">
          <div className="dashboard-content-layer relative z-10">{children}</div>
        </main>
      </div>
      <CommandPalette />
    </div>
  );
}
