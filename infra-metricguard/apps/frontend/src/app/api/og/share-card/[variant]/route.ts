import { ImageResponse } from '@vercel/og';
import { createHash } from 'node:crypto';
import { createElement } from 'react';
import type React from 'react';
import { createAnonymizer } from '@/lib/demo-mode/anonymize';
import { loadOgFonts, defaultProductionFaces, PRODUCTION_FONT_DIR } from '@/lib/og/fonts';
import {
  ShareCardTemplate,
  type ShareCardVariant,
  type ShareCardData,
} from '@/lib/og/share-card-template';

export const runtime = 'nodejs';

const SIZES: Record<ShareCardVariant, { width: number; height: number }> = {
  square: { width: 1080, height: 1080 },
  link:   { width: 1200, height: 630 },
  story:  { width: 1080, height: 1920 },
};

function isVariant(v: string): v is ShareCardVariant {
  return v === 'square' || v === 'link' || v === 'story';
}

function parseData(url: URL, demoMode: boolean): ShareCardData {
  const get = (k: string, fallback = ''): string => url.searchParams.get(k) ?? fallback;
  const num = (k: string, fallback: number): number => {
    const raw = url.searchParams.get(k);
    const n = raw == null ? NaN : Number(raw);
    return Number.isFinite(n) ? n : fallback;
  };
  const data: ShareCardData = {
    ruleId: get('rule', 'MG-GO-067'),
    findingIndex: num('idx', 1),
    findingTotal: num('total', 1),
    costPerMonth: num('cost', 0),
    snippet: get('snippet', ''),
    dangerousIdentifier: get('danger', ''),
    repo: get('repo', 'unknown-repo'),
    file: get('file', 'unknown.go'),
    line: num('line', 1),
    demoMode,
  };
  if (demoMode) {
    const anon = createAnonymizer();
    const scrubbed = anon.scrub({
      repo: data.repo,
      file: data.file,
      line: data.line,
      identifier: data.dangerousIdentifier,
      costPerMonth: data.costPerMonth,
      ruleId: data.ruleId,
    });
    data.repo = scrubbed.repo;
    data.file = scrubbed.file;
    data.dangerousIdentifier = scrubbed.identifier;
    data.snippet = data.snippet.replaceAll(
      url.searchParams.get('danger') ?? '',
      scrubbed.identifier,
    );
  }
  return data;
}

function etagFor(variant: string, url: URL): string {
  const h = createHash('sha1');
  h.update(variant);
  h.update('|');
  h.update(url.searchParams.get('finding') ?? '');
  h.update('|');
  h.update(url.searchParams.get('scan') ?? '');
  h.update('|');
  h.update(url.searchParams.get('v') ?? '0');
  h.update('|');
  h.update(url.searchParams.get('demo') === '1' ? 'demo' : 'real');
  return `"${h.digest('hex')}"`;
}

interface RouteCtx {
  params: Promise<{ variant: string }>;
}

export async function GET(req: Request, ctx: RouteCtx): Promise<Response> {
  const { variant } = await ctx.params;
  if (!isVariant(variant)) {
    return new Response(JSON.stringify({ error: 'unknown variant', variant }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  }
  const url = new URL(req.url);
  const demo = url.searchParams.get('demo') === '1';
  const data = parseData(url, demo);
  const { width, height } = SIZES[variant];
  const fonts = await loadOgFonts({
    fontDir: PRODUCTION_FONT_DIR,
    faces: defaultProductionFaces(),
  });

  const element = createElement(ShareCardTemplate, { data, variant }) as unknown as React.ReactElement;

  const img = new ImageResponse(element, {
    width,
    height,
    fonts,
    headers: {
      'cache-control': 'public, immutable, s-maxage=31536000',
      etag: etagFor(variant, url),
    },
  });
  return img;
}
