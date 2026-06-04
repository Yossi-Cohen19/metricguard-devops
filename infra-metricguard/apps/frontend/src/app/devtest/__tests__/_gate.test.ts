import { describe, expect, it } from 'vitest';
import { isDevtestAccessible } from '../_gate';

describe('isDevtestAccessible — C-2 devtest production gate', () => {
  it('returns true in development regardless of MG_DEVTEST_ENABLED', () => {
    expect(isDevtestAccessible({ NODE_ENV: 'development' } as NodeJS.ProcessEnv)).toBe(true);
    expect(isDevtestAccessible({ NODE_ENV: 'test' } as NodeJS.ProcessEnv)).toBe(true);
    expect(
      isDevtestAccessible({ NODE_ENV: 'development', MG_DEVTEST_ENABLED: '0' } as NodeJS.ProcessEnv),
    ).toBe(true);
  });

  it('returns false in production WITHOUT MG_DEVTEST_ENABLED=1 (default-deny)', () => {
    expect(isDevtestAccessible({ NODE_ENV: 'production' } as NodeJS.ProcessEnv)).toBe(false);
  });

  it('returns true in production WHEN MG_DEVTEST_ENABLED=1 (harness opt-in)', () => {
    expect(
      isDevtestAccessible({ NODE_ENV: 'production', MG_DEVTEST_ENABLED: '1' } as NodeJS.ProcessEnv),
    ).toBe(true);
  });

  it('rejects MG_DEVTEST_ENABLED values other than the literal "1" (strict equality)', () => {
    for (const v of ['true', 'yes', 'on', '0', '', '01', 'TRUE']) {
      expect(
        isDevtestAccessible({
          NODE_ENV: 'production',
          MG_DEVTEST_ENABLED: v,
        } as NodeJS.ProcessEnv),
      ).toBe(false);
    }
  });
});
