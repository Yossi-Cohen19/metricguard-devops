#!/usr/bin/env node
// Spec §10 Risk 8 — fail CI if mg-danger-glow is used outside
// src/components/hero/** (declaration in src/app/globals.css is allowed).
//
// Node twin of scripts/check-danger-glow-scope.sh — portable to Windows CI
// runners and directly testable from vitest via execFileSync.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const SRC = join(ROOT, 'src');
const TOKEN = 'mg-danger-glow';
const ALLOWED_PREFIXES = [
  join('src', 'components', 'hero') + sep,
  join('src', 'app', 'globals.css'),
];
const SCAN_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.css', '.scss', '.mjs']);

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (name === 'node_modules' || name === '.next') continue;
      out.push(...walk(full));
    } else {
      const dot = name.lastIndexOf('.');
      if (dot >= 0 && SCAN_EXTS.has(name.slice(dot))) {
        out.push(full);
      }
    }
  }
  return out;
}

const violations = [];
for (const file of walk(SRC)) {
  const contents = readFileSync(file, 'utf8');
  if (!contents.includes(TOKEN)) continue;
  const rel = relative(ROOT, file);
  const allowed = ALLOWED_PREFIXES.some((p) => rel === p || rel.startsWith(p));
  if (!allowed) violations.push(rel);
}

if (violations.length > 0) {
  console.error('danger-glow scope: VIOLATIONS');
  for (const v of violations) console.error('  ' + v);
  console.error(
    '\nRule: mg-danger-glow may only appear inside src/components/hero/** or the declaration in src/app/globals.css.'
  );
  process.exit(1);
}
console.log('danger-glow scope: OK');
