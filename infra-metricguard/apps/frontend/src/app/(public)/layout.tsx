import { SiteNavbar } from "@/components/shared/site-navbar";
import { SiteFooter } from "@/components/shared/site-footer";
import { MarketingAnalytics } from "@/components/analytics/marketing-analytics.client";
import { TooltipProvider } from "@/components/ui/tooltip";

// 2026-06-09 — final landing polish: page-level unified background.
// Section-level bg colors on the landing page are removed; the wrapper
// here owns the dark base, and two soft radial gradients (emerald top,
// cyan bottom) + a 2.5%-opacity SVG film-grain overlay make the page
// read as one continuous surface. Radials are absolute (not fixed) so
// they scroll with content; noise is fixed so it tiles the viewport
// regardless of scroll position. Both are pointer-events:none and
// aria-hidden.
//
// The nested TooltipProvider with delayDuration={300} overrides the
// app-root provider's delayDuration={0} on this surface so the new
// receipts tooltips feel restrained, not pop-on-touch.

export default function PublicLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <TooltipProvider delayDuration={300}>
      <div className="relative min-h-screen overflow-x-hidden bg-background text-foreground">
        {/* Soft top radial — emerald, sits behind the hero */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 z-0 h-[900px] bg-[radial-gradient(ellipse_60%_80%_at_50%_0%,rgba(16,185,129,0.06),transparent_60%)]"
        />
        {/* Soft bottom radial — cyan, sits behind the final CTA */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 z-0 h-[700px] bg-[radial-gradient(ellipse_60%_70%_at_50%_100%,rgba(34,211,238,0.04),transparent_60%)]"
        />

        <div className="relative z-10">
          <MarketingAnalytics />
          <SiteNavbar />
          <main>{children}</main>
          <SiteFooter />
        </div>

        {/* Film-grain overlay — fixed viewport-tiling, sits on top of
            content but pointer-events:none, so it never intercepts
            clicks. Reduces dark-mode 8-bit banding without becoming a
            visible texture. */}
        <div
          aria-hidden="true"
          className="mg-noise-grain pointer-events-none fixed inset-0 z-50"
        />
      </div>
    </TooltipProvider>
  );
}
