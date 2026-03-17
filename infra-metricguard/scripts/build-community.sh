#!/usr/bin/env bash
# ============================================================================
# MetricGuard — Community Edition Build Script
# ============================================================================
# Packages the CLI without PRO-only scanner modules (DFA/SSA deep scan).
# Output: a standalone binary suitable for open-source distribution.
#
# PRO modules excluded:
#   - internal/engine/dfa/        (DFA-based cardinality detection)
#   - internal/engine/ssa/        (SSA-based unused metric detection)
#   - internal/engine/impact/     (FinOps economic impact calculator)
#   - internal/engine/schema/     (Schema Registry suppression)
#
# Community modules included:
#   - internal/engine/basic/      (regex/pattern-based rules)
#   - internal/engine/sarif/      (SARIF report generation)
#   - internal/engine/config/     (rule configuration)
# ============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"
CLI_DIR="${ROOT_DIR}/apps/cli"
OUTPUT_DIR="${ROOT_DIR}/dist/community"
VERSION="${1:-dev}"
BUILD_TIME="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

echo "=== Building MetricGuard Community Edition v${VERSION} ==="

# Ensure output dir
mkdir -p "$OUTPUT_DIR"

# Build tags control which engine modules are compiled.
# The 'community' build tag excludes PRO-only packages via:
#   //go:build !community   (in PRO module files)
#   //go:build community    (in community stub files)
BUILD_TAGS="community"

LDFLAGS="-s -w \
  -X github.com/metricguard/cli/internal/version.Version=${VERSION} \
  -X github.com/metricguard/cli/internal/version.BuildTime=${BUILD_TIME} \
  -X github.com/metricguard/cli/internal/version.Edition=community"

# Build matrix: linux/amd64, linux/arm64, darwin/arm64, darwin/amd64
PLATFORMS=(
  "linux/amd64"
  "linux/arm64"
  "darwin/arm64"
  "darwin/amd64"
)

for platform in "${PLATFORMS[@]}"; do
  OS="${platform%/*}"
  ARCH="${platform#*/}"
  BINARY="metricguard-${OS}-${ARCH}"
  [ "$OS" = "darwin" ] && BINARY="metricguard-${ARCH}" # macOS convention

  echo "  Building ${OS}/${ARCH}..."
  CGO_ENABLED=0 GOOS="$OS" GOARCH="$ARCH" \
    go build \
      -tags "$BUILD_TAGS" \
      -ldflags "$LDFLAGS" \
      -o "${OUTPUT_DIR}/${BINARY}" \
      "${CLI_DIR}/cmd/metricguard"
done

# Generate checksums
echo "  Generating checksums..."
cd "$OUTPUT_DIR"
shasum -a 256 metricguard-* > checksums.txt

echo ""
echo "=== Community Build Complete ==="
echo "  Output:   ${OUTPUT_DIR}/"
echo "  Version:  ${VERSION}"
echo "  Edition:  community (PRO engines excluded)"
echo "  Binaries: ${#PLATFORMS[@]} platforms"
echo ""
echo "  PRO-only modules EXCLUDED:"
echo "    - DFA cardinality detection engine"
echo "    - SSA unused metric detection engine"
echo "    - FinOps economic impact calculator"
echo "    - Schema Registry suppression"
echo ""
ls -lh "${OUTPUT_DIR}/"
