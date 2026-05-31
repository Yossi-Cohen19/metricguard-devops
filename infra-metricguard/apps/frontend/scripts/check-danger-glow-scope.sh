#!/usr/bin/env bash
# Spec §10 Risk 8 — fail CI if --mg-danger-glow is used outside
# src/components/hero/**. The Vitest version of this gate lives at
# tests/tokens/danger-glow-scope.test.ts; this shim is for hook-level
# enforcement without the Vitest startup cost (~1.5s vs ~50ms).

set -euo pipefail

cd "$(dirname "$0")/.."

offenders=$(grep -rln 'mg-danger-glow' src/ \
  --include='*.ts' --include='*.tsx' --include='*.css' --include='*.scss' \
  | grep -v '^src/components/hero/' \
  | grep -v '^src/app/globals.css$' \
  || true)

if [[ -n "$offenders" ]]; then
  echo "ERROR: --mg-danger-glow may only appear in src/components/hero/** (Spec §10 Risk 8)." >&2
  echo "Offenders:" >&2
  echo "$offenders" >&2
  exit 1
fi

echo "OK: --mg-danger-glow scope clean"
