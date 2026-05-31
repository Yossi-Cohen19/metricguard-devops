import { test, expect } from '@playwright/test';
import path from 'node:path';
import satori from 'satori';
import sharp from 'sharp';
import { ShareCardTemplate, DeckSlideTemplate } from '../../src/lib/og/share-card-template';
import { loadOgFonts } from '../../src/lib/og/fonts';

const FIXTURE_DIR = path.resolve(__dirname, '../fixtures/fonts');

async function fonts() {
  return loadOgFonts({
    fontDir: FIXTURE_DIR,
    faces: [
      { file: 'tiny.ttf', name: 'Inter',         weight: 400, style: 'normal' },
      { file: 'tiny.ttf', name: 'Inter',         weight: 700, style: 'normal' },
      { file: 'tiny.ttf', name: 'JetBrains Mono', weight: 400, style: 'normal' },
    ],
  });
}

async function svgToPng(svg: string, width: number, height: number): Promise<Buffer> {
  return sharp(Buffer.from(svg)).resize(width, height).png().toBuffer();
}

test('share-card square — Satori PNG matches snapshot', async () => {
  const svg = await satori(
    <ShareCardTemplate
      variant="square"
      data={{
        ruleId: 'MG-GO-067', findingIndex: 3, findingTotal: 47,
        costPerMonth: 4823.5,
        snippet: 'metric.WithLabelValues(customerEmail)',
        dangerousIdentifier: 'customerEmail',
        repo: 'acme-platform', file: 'pkg/billing/handler.go', line: 142,
        demoMode: false,
      }}
    />,
    { width: 1080, height: 1080, fonts: await fonts() },
  );
  const png = await svgToPng(svg, 1080, 1080);
  expect(png).toMatchSnapshot('share-card-square.png', { maxDiffPixelRatio: 0.02 });
});

test('deck-slide cover — Satori PNG matches snapshot', async () => {
  const svg = await satori(
    <DeckSlideTemplate
      slide="cover"
      org="acme-platform" renderedAt="May 31, 2026"
      finopsDebtPerMonth={47283} riskGrade="D" delta={1240}
      topWasters={[]}
    />,
    { width: 1920, height: 1080, fonts: await fonts() },
  );
  const png = await svgToPng(svg, 1920, 1080);
  expect(png).toMatchSnapshot('deck-slide-cover.png', { maxDiffPixelRatio: 0.02 });
});
