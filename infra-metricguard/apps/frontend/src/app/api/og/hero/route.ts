import { createHash } from 'node:crypto';
import { renderHeroScreenshot } from '@/lib/og/playwright-renderer';

export const runtime = 'nodejs';
export const maxDuration = 30;

const PREVIEW_PATH = '/preview/hero';

function baseUrl(req: Request): string {
  const forwardedHost = req.headers.get('x-forwarded-host');
  const forwardedProto = req.headers.get('x-forwarded-proto');
  if (forwardedHost && forwardedProto) return `${forwardedProto}://${forwardedHost}`;
  return process.env.NEXT_PUBLIC_BASE_URL ?? new URL(req.url).origin;
}

function etagFor(url: URL): string {
  const h = createHash('sha1');
  h.update(url.searchParams.get('scan') ?? '');
  h.update('|');
  h.update(url.searchParams.get('v') ?? '0');
  h.update('|');
  h.update(url.searchParams.get('demo') === '1' ? 'demo' : 'real');
  return `"${h.digest('hex')}"`;
}

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const target = new URL(PREVIEW_PATH, baseUrl(req));
  if (url.searchParams.get('demo') === '1') target.searchParams.set('demo', '1');
  const scan = url.searchParams.get('scan');
  if (scan) target.searchParams.set('scan', scan);

  try {
    const png = await renderHeroScreenshot({
      url: target.toString(),
      width: 1200,
      height: 630,
      readinessSelector: '[data-hero-ready="true"]',
      deviceScaleFactor: 2,
    });
    return new Response(new Uint8Array(png), {
      status: 200,
      headers: {
        'content-type': 'image/png',
        'cache-control': 'public, immutable, s-maxage=31536000',
        etag: etagFor(url),
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return new Response(
      JSON.stringify({ error: 'hero render failed', detail: message }),
      { status: 502, headers: { 'content-type': 'application/json' } },
    );
  }
}
