import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const GLOBALS_CSS = readFileSync(
  resolve(__dirname, '../../src/app/globals.css'),
  'utf8',
);

function ruleBody(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = GLOBALS_CSS.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\n\\s*\\}`));
  if (!match) throw new Error(`Selector ${selector} not found in globals.css`);
  return match[1];
}

describe('dashboard theme surface', () => {
  it('keeps the dark dashboard mesh scoped to the dark theme', () => {
    const lightMesh = ruleBody('.dashboard-mesh-page');
    const darkMesh = ruleBody('.dark .dashboard-mesh-page');

    expect(lightMesh).toContain('hsl(210 40% 99%)');
    expect(lightMesh).not.toContain('hsl(224 32% 8%)');
    expect(darkMesh).toContain('hsl(224 32% 8%)');
  });

  it('defines separate light and dark dashboard card surfaces', () => {
    expect(GLOBALS_CSS).toContain(
      '.dashboard-content-layer :is(.bg-card, [class*="bg-card/"])',
    );
    expect(GLOBALS_CSS).toContain(
      '.dark .dashboard-content-layer :is(.bg-card, [class*="bg-card/"])',
    );
    expect(GLOBALS_CSS).toContain('background-color: hsl(0 0% 100% / 0.82)');
    expect(GLOBALS_CSS).toContain('background-color: hsl(228 24% 10% / 0.72)');
  });
});
