import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DOCS_SECTION_MANIFEST } from '../section-manifest';

/**
 * The grouped nav (DOCS_SECTION_MANIFEST) and the page TOC (docs/page.tsx) are
 * ordered differently on purpose — the nav groups sections, the TOC follows the
 * page. What must hold is that they describe the SAME set of sections and that
 * every one of those sections actually renders its anchor: a manifest row with
 * no section is a dead nav link, a TOC row with no manifest row is a topic the
 * docs search cannot find, and either drifted silently before this guard.
 */
const PAGE = readFileSync(resolve(__dirname, '../../page.tsx'), 'utf8');

function tocIds(): string[] {
  const block = PAGE.slice(PAGE.indexOf('const TOC: TocEntry[]'), PAGE.indexOf('const PLATFORM_GROUPS'));
  return Array.from(block.matchAll(/\{\s*id:\s*"([a-z0-9-]+)"/g), (m) => m[1]);
}

function renderedSectionIds(): string[] {
  return Array.from(PAGE.matchAll(/<SectionHeading\s+id="([a-z0-9-]+)"/g), (m) => m[1]).concat(
    Array.from(PAGE.matchAll(/<SectionHeading\s*\n\s*id="([a-z0-9-]+)"/g), (m) => m[1]),
  );
}

describe('docs nav manifest and page TOC stay aligned', () => {
  it('describes the same set of section ids as the TOC', () => {
    expect([...DOCS_SECTION_MANIFEST.map((s) => s.id)].sort()).toEqual([...tocIds()].sort());
  });

  it('has no duplicate ids', () => {
    const ids = DOCS_SECTION_MANIFEST.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('every manifest section renders a heading anchor on the page', () => {
    const rendered = new Set(renderedSectionIds());
    for (const section of DOCS_SECTION_MANIFEST) {
      expect(rendered.has(section.id), `no <SectionHeading id="${section.id}"> on the page`).toBe(
        true,
      );
    }
  });

  it('groups sections in nav-group order so the sidebar never interleaves groups', () => {
    const order = ['Getting Started', 'Reference', 'Integration', 'Operations'];
    const seen: string[] = [];
    for (const section of DOCS_SECTION_MANIFEST) {
      if (seen[seen.length - 1] !== section.group) seen.push(section.group);
    }
    expect(seen).toEqual(order);
  });

  it('gives every section a non-empty blurb, which is what docs search indexes', () => {
    for (const section of DOCS_SECTION_MANIFEST) {
      expect(section.blurb.trim().length, section.id).toBeGreaterThan(0);
    }
  });
});
