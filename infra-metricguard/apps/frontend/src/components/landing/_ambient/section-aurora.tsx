// src/components/landing/_ambient/section-aurora.tsx

// Static aurora-gradient accent for marketing sections that also have an
// AmbientVideo. The full-page .mg-page-mesh owns the continuous background
// flow; this layer is deliberately faint so the section keeps some local depth
// without becoming a separate bright panel.
//
// It is positioned `absolute inset-0 z-0` and rendered before the video so
// equal-z siblings paint in DOM order: gradient, video, content.
export function SectionAurora() {
  return (
    <div
      data-testid="section-aurora"
      aria-hidden="true"
      className="mg-section-aurora pointer-events-none absolute inset-0 z-0"
    />
  );
}
