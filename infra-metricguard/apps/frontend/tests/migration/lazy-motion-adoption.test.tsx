import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const MOTION_TSX = resolve(__dirname, '../../src/components/ui/motion.tsx');
const LAYOUT_TSX = resolve(__dirname, '../../src/app/layout.tsx');

describe('LazyMotion + m bundle-shrink pattern', () => {
  it('components/ui/motion.tsx uses `m.` not `motion.`', () => {
    const src = readFileSync(MOTION_TSX, 'utf8');
    expect(src).not.toMatch(/\bmotion\.div\b/);
    expect(src).toMatch(/\bm\.div\b/);
  });

  it('components/ui/motion.tsx imports `m` from motion/react', () => {
    const src = readFileSync(MOTION_TSX, 'utf8');
    expect(src).toMatch(/import\s*\{[^}]*\bm\b[^}]*\}\s*from\s*['"]motion\/react['"]/);
  });

  it('app/layout.tsx mounts LazyMotion with domAnimation features', () => {
    const src = readFileSync(LAYOUT_TSX, 'utf8');
    expect(src).toMatch(/import\s*\{[^}]*LazyMotion[^}]*\}\s*from\s*['"]motion\/react['"]/);
    expect(src).toMatch(/<LazyMotion\b[^>]*features=\{domAnimation\}/);
  });
});
