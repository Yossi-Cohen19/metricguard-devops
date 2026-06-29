// src/components/landing/_ambient/section-aurora.tsx

// Static aurora-gradient backdrop for marketing sections that sit BELOW the
// page-level aurora zone. The public layout ((public)/layout.tsx) only paints
// its three bright drifting orbs inside the top h-[1100px]; sections further
// down fall through to the near-flat `bg-background` plus the very faint
// `.mg-page-mesh` radials (7-10% opacity). With an `<AmbientVideo />` (mostly
// dark frames) layered on top, those sections read as flat black instead of the
// hero's ambient color.
//
// This layer restores the hero's emerald/cyan/violet atmosphere per-section. It
// is positioned `absolute inset-0 z-0` and MUST be rendered BEFORE the section's
// <AmbientVideo /> (also z-0) so the equal-z-index siblings paint in DOM order:
// gradient first (behind), animated loop second (on top at its own opacity),
// then the `relative z-10` content above both.
//
// Smoothness: the glow is centered in the section (not anchored to the top edge)
// and a vertical `mask-image` dissolves it to transparent before the top and
// bottom borders. That stops the section reading as a hard bright band against
// its flat-dark neighbors — the color eases in and out instead of cutting at the
// section seam. Decorative only — aria-hidden, pointer-events:none, no motion of
// its own (the ambient video is the motion).
export function SectionAurora() {
  return (
    <div
      data-testid="section-aurora"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-0 bg-[radial-gradient(ellipse_95%_60%_at_50%_26%,rgba(16,185,129,0.16),transparent_72%),radial-gradient(ellipse_60%_55%_at_6%_38%,rgba(34,211,238,0.11),transparent_66%),radial-gradient(ellipse_60%_55%_at_94%_42%,rgba(139,92,246,0.11),transparent_66%)] [mask-image:linear-gradient(to_bottom,transparent_0%,#000_16%,#000_84%,transparent_100%)]"
    />
  );
}
