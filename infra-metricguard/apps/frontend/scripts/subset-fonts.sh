#!/usr/bin/env bash
# Subsets Inter-Regular, Inter-Bold, JetBrainsMono-Regular to the chars used
# in share-card-template.tsx. Outputs TTF (NOT WOFF2 — Satori requires TTF/OTF).
# Requires: pip install fonttools brotli
set -euo pipefail
FONT_DIR="$(dirname "$0")/../public/fonts"
UNICODES="U+0020-007E,U+00A0-00FF,U+2191,U+2193,U+2197,U+2022,U+2013-2014"

for src in Inter-Regular.ttf Inter-Bold.ttf JetBrainsMono-Regular.ttf; do
  if [ ! -f "$FONT_DIR/$src" ]; then
    echo "SKIP: $src not present in $FONT_DIR — download from rsms/inter + JetBrains/JetBrainsMono first"
    continue
  fi
  out="${src%.ttf}.subset.ttf"
  pyftsubset "$FONT_DIR/$src" \
    --unicodes="$UNICODES" \
    --layout-features='*' \
    --no-hinting \
    --desubroutinize \
    --output-file="$FONT_DIR/$out"
  echo "$out: $(wc -c < "$FONT_DIR/$out") bytes"
done
