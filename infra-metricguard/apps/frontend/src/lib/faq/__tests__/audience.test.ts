import { describe, it, expect } from 'vitest';
import { resolveAudienceFromSearchParams, AUDIENCES, STORAGE_KEY, isAudience, audienceFromString } from '@/lib/faq/audience';

describe('audience constants', () => {
  it('exposes three audiences in stable order: everyone, developer, manager (Task 5.7)', () => {
    expect(AUDIENCES).toEqual(['everyone', 'developer', 'manager']);
  });
  it('uses the spec localStorage key', () => {
    expect(STORAGE_KEY).toBe('mg-faq-audience');
  });
});

describe('isAudience', () => {
  it('accepts everyone, developer, manager (Task 5.7 adds everyone)', () => {
    expect(isAudience('everyone')).toBe(true);
    expect(isAudience('developer')).toBe(true);
    expect(isAudience('manager')).toBe(true);
    expect(isAudience('dev')).toBe(false);
    expect(isAudience('buyer')).toBe(false);
    expect(isAudience('')).toBe(false);
    expect(isAudience(undefined)).toBe(false);
  });
});

describe('audienceFromString — URL alias map', () => {
  it('maps dev → developer (backwards-compat shareable short form)', () => {
    expect(audienceFromString('dev')).toBe('developer');
  });
  it('passes through everyone + developer + manager unchanged', () => {
    expect(audienceFromString('everyone')).toBe('everyone');
    expect(audienceFromString('developer')).toBe('developer');
    expect(audienceFromString('manager')).toBe('manager');
  });
  it('returns null on unknown values (caller falls back to default)', () => {
    expect(audienceFromString('buyer')).toBeNull();
    expect(audienceFromString('engineer')).toBeNull();
    expect(audienceFromString('')).toBeNull();
    expect(audienceFromString(undefined)).toBeNull();
  });
});

describe('resolveAudienceFromSearchParams', () => {
  it('returns the URL audience when ?audience=dev', () => {
    expect(resolveAudienceFromSearchParams({ audience: 'dev' })).toBe('developer');
  });
  it('returns the URL audience when ?audience=developer (long form per Task 5.7)', () => {
    expect(resolveAudienceFromSearchParams({ audience: 'developer' })).toBe('developer');
  });
  it('returns the URL audience when ?audience=manager', () => {
    expect(resolveAudienceFromSearchParams({ audience: 'manager' })).toBe('manager');
  });
  it('returns the URL audience when ?audience=everyone (Task 5.7)', () => {
    expect(resolveAudienceFromSearchParams({ audience: 'everyone' })).toBe('everyone');
  });
  it('falls back to everyone when audience param is absent (Task 5.7 — was developer pre-GAP-4)', () => {
    expect(resolveAudienceFromSearchParams({})).toBe('everyone');
  });
  it('falls back to everyone when audience param is unknown (does NOT throw)', () => {
    expect(resolveAudienceFromSearchParams({ audience: 'buyer' })).toBe('everyone');
  });
  it('handles array-shaped searchParams (Next.js can pass string[])', () => {
    expect(resolveAudienceFromSearchParams({ audience: ['manager', 'dev'] })).toBe('manager');
  });
});
