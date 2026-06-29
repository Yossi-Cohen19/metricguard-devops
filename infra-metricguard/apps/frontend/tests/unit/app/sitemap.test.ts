import { describe, it, expect } from 'vitest';
import sitemap from '@/app/sitemap';

const ORIGIN = 'https://metricguard.io';

describe('sitemap.ts', () => {
  const entries = sitemap();
  const urls = entries.map((e) => e.url);

  it('emits the 4 canonical marketing URLs', () => {
    expect(urls).toContain(`${ORIGIN}/`);
    expect(urls).toContain(`${ORIGIN}/pricing`);
    expect(urls).toContain(`${ORIGIN}/faq`);
    expect(urls).toContain(`${ORIGIN}/docs`);
  });

  it('emits public legal and policy URLs', () => {
    expect(urls).toContain(`${ORIGIN}/terms`);
    expect(urls).toContain(`${ORIGIN}/privacy`);
    expect(urls).toContain(`${ORIGIN}/subprocessors`);
    expect(urls).toContain(`${ORIGIN}/refunds`);
  });

  it('emits both FAQ audience query-param variants as auxiliary URLs', () => {
    expect(urls).toContain(`${ORIGIN}/faq?audience=dev`);
    expect(urls).toContain(`${ORIGIN}/faq?audience=manager`);
  });

  it('each entry has a lastModified timestamp', () => {
    for (const entry of entries) {
      expect(entry.lastModified).toBeInstanceOf(Date);
    }
  });

  it('priority for landing >= /pricing >= /docs >= /faq', () => {
    const byUrl = Object.fromEntries(entries.map((e) => [e.url, e.priority ?? 0]));
    expect(byUrl[`${ORIGIN}/`]).toBeGreaterThanOrEqual(byUrl[`${ORIGIN}/pricing`]);
    expect(byUrl[`${ORIGIN}/pricing`]).toBeGreaterThanOrEqual(byUrl[`${ORIGIN}/docs`]);
    expect(byUrl[`${ORIGIN}/docs`]).toBeGreaterThanOrEqual(byUrl[`${ORIGIN}/faq`]);
  });
});
