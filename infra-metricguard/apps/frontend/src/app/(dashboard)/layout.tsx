import { DashboardLayoutShell } from "./_layout-shell.client";
import { readDemoModeCookie } from "@/lib/demo-mode/actions";

// Plan 4 Phase 3 Inc 6 Task 6.14 (GAP 14) — read the Demo Mode cookie
// server-side and hand it to the client shell so the header switch hydrates
// with the correct state (no flash of wrong-state).
export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const demoMode = await readDemoModeCookie();
  return (
    <DashboardLayoutShell demoMode={demoMode}>{children}</DashboardLayoutShell>
  );
}
