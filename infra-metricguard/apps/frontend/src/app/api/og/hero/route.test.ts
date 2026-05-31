import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { RenderHeroOpts } from '@/lib/og/playwright-renderer';

const { renderSpy } = vi.hoisted(() => ({
  renderSpy: vi.fn<(opts: import('@/lib/og/playwright-renderer').RenderHeroOpts) => Promise<Buffer>>(
    async () => Buffer.from('89504e470d0a1a0a', 'hex'),
  ),
}));
vi.mock('@/lib/og/playwright-renderer', () => ({
  renderHeroScreenshot: renderSpy,
  _disposeBrowser: vi.fn(),
}));

import { GET } from './route';

beforeEach(() => renderSpy.mockClear());

function req(query: Record<string, string> = {}): Request {
  const qs = new URLSearchParams({ scan: 'S-9000', v: '1', ...query });
  return new Request(`https://example.com/api/og/hero?${qs}`);
}

describe('GET /api/og/hero', () => {
  it('renders a 1200x630 PNG with immutable Cache-Control and PNG content-type', async () => {
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toBe('public, immutable, s-maxage=31536000');
    expect(renderSpy).toHaveBeenCalledTimes(1);
    const opts: RenderHeroOpts = renderSpy.mock.calls[0][0];
    expect(opts.width).toBe(1200);
    expect(opts.height).toBe(630);
  });

  it('passes demo=1 through to the hero preview URL', async () => {
    await GET(req({ demo: '1' }));
    const opts: RenderHeroOpts = renderSpy.mock.calls[0][0];
    expect(opts.url).toContain('demo=1');
  });

  it('returns 502 if the renderer throws (Playwright crash, Fly OOM, etc.)', async () => {
    renderSpy.mockRejectedValueOnce(new Error('chromium crashed'));
    const res = await GET(req());
    expect(res.status).toBe(502);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('hero render failed');
  });
});
