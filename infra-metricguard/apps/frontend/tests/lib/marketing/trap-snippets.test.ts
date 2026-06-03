import { describe, it, expect } from 'vitest';
import { TRAP_SNIPPETS, ALL_LANGUAGES } from '@/lib/marketing/trap-snippets';

describe('trap-snippets', () => {
  it('exposes 22 canonical languages', () => {
    expect(ALL_LANGUAGES.length).toBe(22);
    expect(ALL_LANGUAGES).toEqual(
      expect.arrayContaining([
        'go',
        'python',
        'typescript',
        'java',
        'csharp',
        'rust',
        'php',
        'cpp',
        'ruby',
        'scala',
        'swift',
        'elixir',
        'lua',
        'javascript',
        'groovy',
        'kotlin',
        'dart',
        'hcl',
        'shell',
        'sql',
        'json',
        'yaml',
      ]),
    );
  });

  it('has at least 40 trap snippets across the 22 languages', () => {
    expect(TRAP_SNIPPETS.length).toBeGreaterThanOrEqual(40);
  });

  it('every snippet has language, ruleId (MG-*), code, and oneLineExplanation', () => {
    for (const t of TRAP_SNIPPETS) {
      expect(ALL_LANGUAGES).toContain(t.language);
      expect(t.ruleId).toMatch(/^MG-/);
      expect(t.code.length).toBeGreaterThan(0);
      expect(t.oneLineExplanation.length).toBeGreaterThan(0);
    }
  });

  it('covers every language at least once', () => {
    const covered = new Set(TRAP_SNIPPETS.map((s) => s.language));
    for (const lang of ALL_LANGUAGES) {
      expect(covered.has(lang)).toBe(true);
    }
  });
});
