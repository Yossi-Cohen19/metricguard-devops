import { describe, expect, it, beforeEach } from 'vitest';
import path from 'node:path';
import { loadOgFonts, _resetFontCache } from '@/lib/og/fonts';

const FIXTURE_DIR = path.resolve(__dirname, '../../fixtures/fonts');

describe('loadOgFonts', () => {
  beforeEach(() => {
    _resetFontCache();
  });

  it('returns Satori-compatible font descriptors from TTF files on disk', async () => {
    const fonts = await loadOgFonts({
      fontDir: FIXTURE_DIR,
      faces: [{ file: 'tiny.ttf', name: 'TinyFixture', weight: 400, style: 'normal' }],
    });
    expect(fonts).toHaveLength(1);
    expect(fonts[0].name).toBe('TinyFixture');
    expect(fonts[0].weight).toBe(400);
    expect(fonts[0].style).toBe('normal');
    expect(fonts[0].data).toBeInstanceOf(ArrayBuffer);
    expect(fonts[0].data.byteLength).toBeGreaterThan(0);
  });

  it('caches font ArrayBuffers across calls (same byte length, ===  reference)', async () => {
    const first = await loadOgFonts({
      fontDir: FIXTURE_DIR,
      faces: [{ file: 'tiny.ttf', name: 'TinyFixture', weight: 400, style: 'normal' }],
    });
    const second = await loadOgFonts({
      fontDir: FIXTURE_DIR,
      faces: [{ file: 'tiny.ttf', name: 'TinyFixture', weight: 400, style: 'normal' }],
    });
    expect(second[0].data).toBe(first[0].data);
  });

  it('throws a clear error if a TTF file is missing (not a silent zero-byte font)', async () => {
    await expect(
      loadOgFonts({
        fontDir: FIXTURE_DIR,
        faces: [{ file: 'does-not-exist.ttf', name: 'X', weight: 400, style: 'normal' }],
      }),
    ).rejects.toThrow(/og fonts: missing TTF\/OTF file/);
  });
});
