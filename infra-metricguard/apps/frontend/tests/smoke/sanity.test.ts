import { describe, it, expect } from 'vitest';

describe('vitest smoke test', () => {
  it('runs', () => {
    expect(1 + 1).toBe(2);
  });

  it('has jsdom DOM globals available', () => {
    expect(typeof document).toBe('object');
    expect(typeof window).toBe('object');
  });
});
