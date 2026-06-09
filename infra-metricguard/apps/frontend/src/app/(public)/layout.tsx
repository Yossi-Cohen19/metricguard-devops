import { SiteNavbar } from "@/components/shared/site-navbar";
import { SiteFooter } from "@/components/shared/site-footer";
import { MarketingAnalytics } from "@/components/analytics/marketing-analytics.client";
import { TooltipProvider } from "@/components/ui/tooltip";

// 2026-06-09 (v2) — Aurora-mesh background inspired by Vercel, Linear, and
// Cursor. The previous restrained radials (emerald-top at 6% + cyan-bottom
// at 4%) read as nearly-monochrome black on the live page. This version
// layers three large heavily-blurred chromatic orbs at the top of the
// viewport so the hero reads as ambient color, not flat dark:
//
//   - Emerald (brand primary) — center
//   - Violet (warm complement)  — right, behind the hero X-Ray
//   - Cyan   (cool complement)  — left, behind the hero text
//
// Each orb is blurred 3xl (64px) and gently drifts ~30px over 40s via
// .mg-aurora-drift{1,2,3} keyframes (animation skipped under
// prefers-reduced-motion). On top of the aurora, a 24px DevTool grid
// with a radial fade-out mask gives the upper viewport a tactile
// surface texture. Bottom of the page keeps a single soft cyan radial
// behind the final CTA. The 2.5%-opacity film grain stays on top of
// everything to hide dark-mode banding.

export default function PublicLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <TooltipProvider delayDuration={300}>
      {/* 2026-06-09 (v3) — .mg-page-mesh paints 5 distributed radial
          gradients down the entire scroll height (emerald, cyan, violet
          stops at 8% / 27% / 44% / 62% / 80% Y). Sits underneath the
          top-bounded animated orbs + DevTool grid below, so the hero
          gets the cinematic moment AND the rest of the page stays in
          ambient color instead of dropping to flat dark. */}
      <div className="mg-page-mesh relative min-h-screen overflow-x-hidden bg-background text-foreground">
        {/* Aurora mesh — three overlapping blurred orbs, gently drifting */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 z-0 h-[1100px] overflow-hidden"
        >
          {/* Emerald center (brand primary) */}
          <div className="mg-aurora-drift-1 absolute left-1/2 top-[-100px] h-[800px] w-[1100px] -translate-x-1/2 rounded-full bg-emerald-500/[0.18] blur-3xl" />
          {/* Violet right (warm complement) */}
          <div className="mg-aurora-drift-2 absolute right-[-100px] top-[40px] h-[600px] w-[700px] rounded-full bg-violet-500/[0.14] blur-3xl" />
          {/* Cyan left (cool complement) */}
          <div className="mg-aurora-drift-3 absolute left-[-100px] top-[180px] h-[600px] w-[700px] rounded-full bg-cyan-500/[0.13] blur-3xl" />
        </div>

        {/* DevTool grid — 24px slate lines with radial fade-out mask. Reads
            as IDE/terminal chrome without competing with the aurora colour. */}
        <div
          aria-hidden="true"
          data-testid="public-devtool-grid"
          className="pointer-events-none absolute inset-x-0 top-0 z-0 h-[1100px] bg-[linear-gradient(to_right,rgba(148,163,184,0.05)_1px,transparent_1px),linear-gradient(to_bottom,rgba(148,163,184,0.05)_1px,transparent_1px)] bg-[size:24px_24px] [mask-image:radial-gradient(ellipse_70%_60%_at_50%_0%,#000_40%,transparent_90%)]"
        />

        {/* Bottom radial — single soft cyan behind the final CTA */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 z-0 h-[700px] bg-[radial-gradient(ellipse_60%_70%_at_50%_100%,rgba(34,211,238,0.06),transparent_60%)]"
        />

        {/* Content */}
        <div className="relative z-10">
          <MarketingAnalytics />
          <SiteNavbar />
          <main>{children}</main>
          <SiteFooter />
        </div>

        {/* Film grain — fixed viewport, tile-on-overlay, pointer-events:none */}
        <div
          aria-hidden="true"
          className="mg-noise-grain pointer-events-none fixed inset-0 z-50"
        />
      </div>
    </TooltipProvider>
  );
}
