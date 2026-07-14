import { ImageResponse } from '@vercel/og';
import { SHARED_TRUST_NUMBERS } from '@/lib/marketing/trust-numbers';
import { OG_ROUTE_PARAMS, type OgRoute } from '@/lib/og/route-params';
import { CREDIT_BASE_PRICE, ENTERPRISE_MONTHLY_USD } from '@/lib/pricing';
import { IMPACT_EXAMPLE } from '@/lib/impact-methodology';

export const runtime = 'edge';

const BLACK = '#0a0e14';
const FG = '#f4f4f5';
const MUTED = '#9ca3af';
const DANGER = '#ef4444';
const INFO = '#60a5fa';

function LandingCard() {
  // Satori (the JSX-to-SVG renderer behind @vercel/og) does not reliably
  // handle text mixed with inline <span> children in a non-flex container —
  // the layout pass throws and the Edge function returns nothing. Restructure
  // the title as stacked flex rows so each text run is its own block.
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      <div style={{ display: 'flex', fontSize: 28, color: INFO, letterSpacing: 1 }}>SHIFT-LEFT FINOPS FOR OBSERVABILITY</div>
      <div style={{ display: 'flex', flexDirection: 'column', fontSize: 72, color: FG, fontWeight: 800, letterSpacing: -1.5 }}>
        <div style={{ display: 'flex' }}>Find the line of code</div>
        <div style={{ display: 'flex' }}>that ships a&nbsp;<span style={{ color: DANGER }}>${IMPACT_EXAMPLE.monthlyCostUsd.toLocaleString()}</span></div>
        <div style={{ display: 'flex' }}>monitoring bill.</div>
      </div>
      <div style={{ display: 'flex', fontSize: 30, color: MUTED }}>
        {SHARED_TRUST_NUMBERS.languages} languages · {SHARED_TRUST_NUMBERS.rulesCount} rules · {SHARED_TRUST_NUMBERS.precisionPercent} precision
      </div>
    </div>
  );
}

function PricingCard() {
  // alignItems: 'baseline' is not supported by Satori's flex implementation —
  // swap to 'flex-end' which is visually equivalent for large-font + small-
  // font pairings at the resolutions used for OG cards.
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', fontSize: 28, color: INFO, letterSpacing: 1 }}>PRICING</div>
      <div style={{ display: 'flex', gap: 64, alignItems: 'flex-end' }}>
        <div style={{ display: 'flex', fontSize: 144, color: FG, fontWeight: 800, letterSpacing: -3 }}>${CREDIT_BASE_PRICE}</div>
        <div style={{ display: 'flex', fontSize: 32, color: MUTED, paddingBottom: 18 }}>per completed scan, Credits</div>
      </div>
      <div style={{ display: 'flex', gap: 64, alignItems: 'flex-end' }}>
        <div style={{ display: 'flex', fontSize: 144, color: DANGER, fontWeight: 800, letterSpacing: -3 }}>${ENTERPRISE_MONTHLY_USD}</div>
        <div style={{ display: 'flex', fontSize: 32, color: MUTED, paddingBottom: 18 }}>per month, Enterprise unlimited</div>
      </div>
      <div style={{ display: 'flex', fontSize: 30, color: MUTED, marginTop: 16 }}>
        ${CREDIT_BASE_PRICE} checks a modeled ${IMPACT_EXAMPLE.monthlyCostUsd.toLocaleString()}/mo Datadog label.
      </div>
    </div>
  );
}

function FaqCard() {
  // Audit batch rank=14 — every direct text child of a flex parent gets its
  // own `display: 'flex'`, matching the LandingCard fix landed in 77df7fed5.
  // Without this, Satori's layout pass throws on the bare-text-in-flex-parent
  // pattern and the Edge function returns an empty image for /faq share
  // unfurls (Slack, X, LinkedIn, Discord).
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 32 }}>
      <div style={{ display: 'flex', fontSize: 28, color: INFO, letterSpacing: 1 }}>FAQ</div>
      <div style={{ display: 'flex', flexDirection: 'column', fontSize: 96, color: FG, fontWeight: 800, lineHeight: 1.05, letterSpacing: -2 }}>
        <div style={{ display: 'flex' }}>Two audiences.</div>
        <div style={{ display: 'flex' }}>One product.</div>
      </div>
      <div style={{ display: 'flex', gap: 16, marginTop: 24 }}>
        <div style={{ display: 'flex', padding: '14px 32px', borderRadius: 12, background: DANGER, color: FG, fontSize: 32, fontWeight: 600 }}>I&rsquo;m a developer</div>
        <div style={{ display: 'flex', padding: '14px 32px', borderRadius: 12, border: `1px solid ${MUTED}`, color: MUTED, fontSize: 32 }}>I&rsquo;m a manager</div>
      </div>
    </div>
  );
}

function DocsCard() {
  // Audit batch rank=14 — same Satori fix as FaqCard. Three text rows of
  // the flex-column parent each get their own `display: 'flex'`; the
  // search-pill wrapper below already has `display: 'flex'` and is fine.
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
      <div style={{ display: 'flex', fontSize: 28, color: INFO, letterSpacing: 1 }}>DOCUMENTATION</div>
      <div style={{ display: 'flex', fontSize: 96, color: FG, fontWeight: 800, letterSpacing: -2 }}>Documentation</div>
      <div style={{ display: 'flex', fontSize: 32, color: MUTED }}>
        CLI reference, scan flags, output formats, CI recipes.
      </div>
      <div
        style={{
          marginTop: 24,
          display: 'flex',
          alignItems: 'center',
          padding: '24px 32px',
          borderRadius: 16,
          border: `1px solid ${MUTED}40`,
          background: '#11151c',
          fontSize: 36,
          color: MUTED,
        }}
      >
        Search docs, flags, env vars&hellip;
        <div style={{ marginLeft: 'auto', padding: '6px 14px', borderRadius: 8, border: `1px solid ${MUTED}80`, fontSize: 24 }}>/</div>
      </div>
    </div>
  );
}

function MarkBadge() {
  return (
    <div style={{ position: 'absolute', bottom: 48, right: 64, display: 'flex', alignItems: 'center', gap: 12, fontSize: 28, color: FG }}>
      <div style={{ width: 28, height: 28, borderRadius: 6, background: DANGER }} />
      <div style={{ fontWeight: 700 }}>MetricGuard</div>
    </div>
  );
}

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const raw = (url.searchParams.get('route') ?? 'landing') as OgRoute;
  if (!(OG_ROUTE_PARAMS as readonly string[]).includes(raw)) {
    return new Response(`Unknown route: ${raw}`, { status: 400 });
  }

  const body =
    raw === 'landing' ? <LandingCard /> :
    raw === 'pricing' ? <PricingCard /> :
    raw === 'faq'     ? <FaqCard /> :
                        <DocsCard />;

  const image = new ImageResponse(
    (
      <div
        style={{
          width: 1200,
          height: 630,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          padding: '72px 80px',
          position: 'relative',
          background: BLACK,
          color: FG,
          fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif',
        }}
      >
        {body}
        <MarkBadge />
      </div>
    ),
    { width: 1200, height: 630 },
  );

  return new Response(image.body, {
    status: 200,
    headers: {
      'content-type': 'image/png',
      'cache-control': 'public, s-maxage=31536000, immutable',
    },
  });
}
