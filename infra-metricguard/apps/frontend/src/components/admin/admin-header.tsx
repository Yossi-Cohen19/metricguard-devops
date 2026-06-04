import { Crown } from 'lucide-react';

/**
 * AdminHeader — extracted into its own component so the Crown icon is
 * guaranteed to render as the Lucide SVG (stroke=currentColor, no fill,
 * monochrome text-amber-500) and never the U+1F451 emoji glyph. Mirrors
 * the chip-icon visual weight elsewhere on the page.
 */
export function AdminHeader() {
  return (
    <div className="flex items-center gap-3">
      <Crown
        data-testid="admin-crown"
        aria-hidden="true"
        className="h-6 w-6 text-amber-500"
        strokeWidth={2}
        fill="none"
      />
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Super Admin</h1>
        <p className="text-sm text-muted-foreground">
          Founder-only platform metrics: revenue, growth, engagement, FinOps impact.
        </p>
      </div>
    </div>
  );
}
