import { describe, it, expect } from 'vitest';
import {
  buildShareCardPayload,
  buildDeckPayload,
  CANVA_PRESETS,
  type FindingCardInput,
  type DeckInput,
} from '@/lib/canva/design-builder';

const finding: FindingCardInput = {
  ruleId: 'MG-PY-001',
  title: 'Cardinality explosion',
  monthlySavings: 4283,
  rank: 3,
  totalCount: 47,
  snippet: 'metric.labels(user_id=uid)',
  dangerousVar: 'user_id',
  demoMode: false,
};

describe('design-builder', () => {
  it('exposes the three presets with correct Canva design_type names', () => {
    expect(CANVA_PRESETS.square).toEqual({ type: 'preset', name: 'square_post' });
    expect(CANVA_PRESETS.link).toEqual({ type: 'preset', name: 'doc' });
    expect(CANVA_PRESETS.story).toEqual({ type: 'preset', name: 'instagram_story' });
  });

  it('buildShareCardPayload composes a single-page design with text+image elements (NOT brand-template autofill)', () => {
    const p = buildShareCardPayload({ finding, assetId: 'Msd_seed', size: 'square' });
    expect(p.design_type).toEqual(CANVA_PRESETS.square);
    expect(p.asset_id).toBe('Msd_seed');
    expect(p.title).toContain('MG-PY-001');
    expect(JSON.stringify(p)).not.toContain('brand_template');
    expect(p.elements.some((e) => e.type === 'image' && e.asset_id === 'Msd_seed')).toBe(true);
    expect(p.elements.some((e) => e.type === 'text' && /\$4,283/.test(e.text))).toBe(true);
    expect(p.elements.some((e) => e.type === 'text' && e.text.includes('MG-PY-001'))).toBe(true);
    expect(p.elements.some((e) => e.type === 'text' && /#3 of 47/.test(e.text))).toBe(true);
  });

  it('buildShareCardPayload adds Demo Data watermark element when demoMode is on', () => {
    const p = buildShareCardPayload({ finding: { ...finding, demoMode: true }, assetId: 'Msd_seed', size: 'square' });
    expect(p.elements.some((e) => e.type === 'text' && e.text === 'Demo Data')).toBe(true);
  });

  it('buildDeckPayload returns exactly 3 slides (cover, headline, wasters)', () => {
    const deck: DeckInput = {
      orgName: 'acme-platform',
      dateLabel: 'May 31, 2026',
      finopsDebtMonthly: 47283,
      riskGrade: 'B',
      monthOverMonthDelta: -2.4,
      topWasters: [
        { rank: 1, ruleId: 'MG-PY-001', title: 'Cardinality', monthlySavings: 4283 },
        { rank: 2, ruleId: 'MG-GO-067', title: 'TenantID label', monthlySavings: 3120 },
      ],
      seedAssetIds: { cover: 'A1', headline: 'A2', wasters: 'A3' },
      demoMode: false,
    };
    const p = buildDeckPayload(deck);
    expect(p.design_type).toEqual({ type: 'preset', name: 'presentation' });
    expect(p.pages).toHaveLength(3);
    expect(p.pages[0].elements.some((e) => e.type === 'image' && e.asset_id === 'A1')).toBe(true);
    expect(p.pages[1].elements.some((e) => /\$47,283\/mo/.test((e as { text: string }).text || ''))).toBe(true);
    expect(p.pages[2].elements.some((e) => /MG-PY-001/.test((e as { text: string }).text || ''))).toBe(true);
  });
});
