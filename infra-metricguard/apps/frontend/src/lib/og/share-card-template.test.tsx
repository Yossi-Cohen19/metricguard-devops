import { describe, expect, it } from 'vitest';
import path from 'node:path';
import satori from 'satori';
import {
  ShareCardTemplate,
  DeckSlideTemplate,
  type ShareCardVariant,
  type DeckSlide,
  type ShareCardData,
} from './share-card-template';
import { loadOgFonts } from './fonts';

const FIXTURE_DIR = path.resolve(__dirname, '../../../tests/fixtures/fonts');

async function fonts() {
  return loadOgFonts({
    fontDir: FIXTURE_DIR,
    faces: [
      { file: 'tiny.ttf', name: 'Inter', weight: 400, style: 'normal' },
      { file: 'tiny.ttf', name: 'Inter', weight: 700, style: 'normal' },
      { file: 'tiny.ttf', name: 'JetBrains Mono', weight: 400, style: 'normal' },
    ],
  });
}

/**
 * Satori always tokenizes text — even with embedFont:false the SVG splits on
 * `$`, `-`, `#`, `,`, and whitespace into per-token <text> elements. To
 * verify content presence we extract and concatenate all <text> contents,
 * then assert against the joined string.
 */
function extractTextContent(svg: string): string {
  const matches = [...svg.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)];
  return matches.map((m) => m[1]).join('');
}

const DATA: ShareCardData = {
  ruleId: 'MG-GO-067',
  findingIndex: 3,
  findingTotal: 47,
  costPerMonth: 4823.5,
  snippet: 'metric.WithLabelValues(customerEmail)',
  dangerousIdentifier: 'customerEmail',
  repo: 'acme-platform',
  file: 'pkg/billing/handler.go',
  line: 142,
  demoMode: false,
};

const VARIANTS: Array<[ShareCardVariant, number, number]> = [
  ['square', 1080, 1080],
  ['link', 1200, 630],
  ['story', 1080, 1920],
];

for (const [variant, w, h] of VARIANTS) {
  describe(`ShareCardTemplate variant=${variant}`, () => {
    it(`renders ${w}x${h} SVG containing $ amount, rule ID, and brand text`, async () => {
      const svg = await satori(
        <ShareCardTemplate data={DATA} variant={variant} />,
        { width: w, height: h, fonts: await fonts(), embedFont: false },
      );
      expect(svg.startsWith('<svg')).toBe(true);
      const text = extractTextContent(svg);
      expect(text).toContain('$4,823');
      expect(text).toContain('MG-GO-067');
      expect(text).toContain('#3 of 47');
      expect(text).toContain('metricguard.io');
    });

    it(`adds Demo Data watermark when demoMode=true`, async () => {
      const svg = await satori(
        <ShareCardTemplate data={{ ...DATA, demoMode: true }} variant={variant} />,
        { width: w, height: h, fonts: await fonts(), embedFont: false },
      );
      const text = extractTextContent(svg);
      expect(text).toContain('Demo Data');
    });
  });
}

const SLIDES: DeckSlide[] = ['cover', 'headline', 'wasters'];
for (const slide of SLIDES) {
  it(`DeckSlideTemplate slide=${slide} renders 1920x1080`, async () => {
    const svg = await satori(
      <DeckSlideTemplate
        slide={slide}
        org="acme-platform"
        renderedAt="May 31, 2026"
        finopsDebtPerMonth={47283}
        riskGrade="D"
        delta={+1240}
        topWasters={[
          { rank: 1, title: 'Unbounded customer email label', monthly: 4823 },
          { rank: 2, title: 'Unbounded session ID label', monthly: 3210 },
          { rank: 3, title: 'Unbounded request URL path', monthly: 2110 },
          { rank: 4, title: 'Unbounded user-agent header', monthly: 1980 },
          { rank: 5, title: 'Unbounded trace ID label', monthly: 1402 },
        ]}
      />,
      { width: 1920, height: 1080, fonts: await fonts(), embedFont: false },
    );
    expect(svg.startsWith('<svg')).toBe(true);
    const text = extractTextContent(svg);
    if (slide === 'cover') expect(text).toContain('FinOps Posture Report');
    if (slide === 'headline') expect(text).toContain('$47,283');
    if (slide === 'wasters') expect(text).toContain('#1');
  });
}
