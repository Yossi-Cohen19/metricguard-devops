import { describe, it, expect } from 'vitest';
import { resolveAudienceFromSearchParams, AUDIENCES, STORAGE_KEY, isAudience, audienceFromString } from '@/lib/faq/audience';

describe('audience constants', () => {
  it('exposes both audiences in stable order', () => {
    expect(AUDIENCES).toEqual(['developer', 'manager']);
  });
  it('uses the spec localStorage key', () => {
    expect(STORAGE_KEY).toBe('mg-faq-audience');
  });
});

describe('isAudience', () => {
  it('accepts only developer and manager', () => {
    expect(isAudience('developer')).toBe(true);
    expect(isAudience('manager')).toBe(true);
    expect(isAudience('dev')).toBe(false);
    expect(isAudience('buyer')).toBe(false);
    expect(isAudience('')).toBe(false);
    expect(isAudience(undefined)).toBe(false);
  });
});

describe('audienceFromString — URL alias map', () => {
  it('maps dev → developer (spec uses ?audience=dev as the shareable short form)', () => {
    expect(audienceFromString('dev')).toBe('developer');
  });
  it('passes through developer + manager unchanged', () => {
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
  it('returns the URL audience when ?audience=manager', () => {
    expect(resolveAudienceFromSearchParams({ audience: 'manager' })).toBe('manager');
  });
  it('falls back to developer when audience param is absent (>70% of traffic is dev-shaped — Spec §6.1)', () => {
    expect(resolveAudienceFromSearchParams({})).toBe('developer');
  });
  it('falls back to developer when audience param is unknown (does NOT throw)', () => {
    expect(resolveAudienceFromSearchParams({ audience: 'buyer' })).toBe('developer');
  });
  it('handles array-shaped searchParams (Next.js can pass string[])', () => {
    expect(resolveAudienceFromSearchParams({ audience: ['manager', 'dev'] })).toBe('manager');
  });
});
