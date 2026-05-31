import { createElement } from 'react';
import { ImageResponse } from '@vercel/og';
import { createHash } from 'node:crypto';
import { createAnonymizer } from '@/lib/demo-mode/anonymize';
import { loadOgFonts, defaultProductionFaces, PRODUCTION_FONT_DIR } from '@/lib/og/fonts';
import { DeckSlideTemplate, type DeckSlide } from '@/lib/og/share-card-template';

export const runtime = 'nodejs';

const SLIDE_SIZE = { width: 1920, height: 1080 };

function isSlide(s: string): s is DeckSlide {
  return s === 'cover' || s === 'headline' || s === 'wasters';
}

type RiskGrade = 'A' | 'B' | 'C' | 'D' | 'F';
function isRiskGrade(s: string): s is RiskGrade {
  return s === 'A' || s === 'B' || s === 'C' || s === 'D' || s === 'F';
}

interface Waster { rank: number; title: string; monthly: number }
function parseWasters(raw: string | null): Waster[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, 5).map((w, i) => ({
      rank: Number(w?.rank ?? i + 1),
      title: String(w?.title ?? ''),
      monthly: Number(w?.monthly ?? 0),
    }));
  } catch {
    return [];
  }
}

function etagFor(slide: string, url: URL): string {
  const h = createHash('sha1');
  h.update(slide);
  h.update('|');
  h.update(url.searchParams.get('scan') ?? '');
  h.update('|');
  h.update(url.searchParams.get('v') ?? '0');
  h.update('|');
  h.update(url.searchParams.get('demo') === '1' ? 'demo' : 'real');
  return `"${h.digest('hex')}"`;
}

interface RouteCtx {
  params: Promise<{ slide: string }>;
}

export async function GET(req: Request, ctx: RouteCtx): Promise<Response> {
  const { slide } = await ctx.params;
  if (!isSlide(slide)) {
    return new Response(JSON.stringify({ error: 'unknown slide', slide }), {
      status: 400, headers: { 'content-type': 'application/json' },
    });
  }
  const url = new URL(req.url);
  const demo = url.searchParams.get('demo') === '1';
  let org = url.searchParams.get('org') ?? 'unknown-org';
  if (demo) {
    const anon = createAnonymizer();
    org = anon.scrubRepo(org);
  }
  const gradeRaw = url.searchParams.get('grade') ?? 'C';
  const grade: RiskGrade = isRiskGrade(gradeRaw) ? gradeRaw : 'C';

  const fonts = await loadOgFonts({ fontDir: PRODUCTION_FONT_DIR, faces: defaultProductionFaces() });
  return new ImageResponse(
    createElement(DeckSlideTemplate, {
      slide,
      org,
      renderedAt: url.searchParams.get('renderedAt') ?? '',
      finopsDebtPerMonth: Number(url.searchParams.get('debt') ?? 0) || 0,
      riskGrade: grade,
      delta: Number(url.searchParams.get('delta') ?? 0) || 0,
      topWasters: parseWasters(url.searchParams.get('wasters')),
    }),
    {
      ...SLIDE_SIZE,
      fonts,
      headers: {
        'cache-control': 'public, immutable, s-maxage=31536000',
        etag: etagFor(slide, url),
      },
    },
  );
}
