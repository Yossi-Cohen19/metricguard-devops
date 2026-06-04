#!/usr/bin/env bash
# Plan 4 Phase 3 Inc 5 Task 5.5 (GAP 12) — fail the build if any marketing
# surface renders a raw `'$N'` / `"$N"` string literal instead of going
# through `formatCurrency()` in `src/lib/format/currency.ts`.
#
# Marketing-surface scope only — landing, pricing, public docs, faq, og
# image, and the public-route shared components. Dashboard surfaces (under
# src/app/(dashboard) and src/components/dashboard) deliberately keep their
# existing inline rendering because they consume server-side data that does
# not flow through the marketing pipeline.

set -euo pipefail
cd "$(dirname "$0")/../.."

# Directories in scope for the canonical-helper rule.
SCOPE=(
  src/app/\(public\)
  src/components/landing
  src/components/pricing
  src/components/faq
  src/components/docs
  src/components/shared
)

# Allow these paths to contain `$N` literals because:
#  - lib/format/*.ts is the canonical helper itself
#  - tests/ + colocated __tests__/ assert against expected output
#  - feature copy strings inside pricing-cards may keep `${VAR}` numeric
#    template expressions (caught by the regex below as they use a non-quoted
#    `${`, not a `'$N'` / `"$N"` literal).
ALLOW='src/lib/format/(currency|usd)\.ts|tests/|__tests__/'

# Regex: a single- or double-quoted string starting with `$` immediately
# followed by a digit. This matches `'$5'`, `"$1,234"`, `'$47,000'`, etc.,
# but does NOT match template expressions like `` `${price}` ``.
PATTERN="['\"]\\\$[0-9]"

MATCHES=$(
  grep -RnE "$PATTERN" "${SCOPE[@]}" \
    --include='*.tsx' --include='*.ts' \
    2>/dev/null \
  | grep -Ev "$ALLOW" \
  || true
)

if [ -n "$MATCHES" ]; then
  echo "FAIL: raw '\$N' / \"\$N\" currency literals found outside lib/format helper:"
  echo "$MATCHES"
  echo
  echo "Use formatCurrency(n) from '@/lib/format/currency' instead."
  exit 1
fi

echo "OK: all marketing-surface currency rendering goes through formatCurrency."
