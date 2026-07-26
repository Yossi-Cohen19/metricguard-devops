#!/usr/bin/env bash
# darwin clang band check — D-38 amendment (2), binding on both macOS hosts.
#
# WHY THIS EXISTS
# The darwin recipe has always REQUIRED the compiler ("Xcode Command Line Tools
# must match the F0-proven band (clang 17)") — that requirement is exactly what
# the Linux recipe was missing, and its absence there cost counted run r4. But
# the darwin requirement was prose only: nothing checked it. The macOS dedicated
# hosts bill a 24 h minimum, so discovering a compiler-band mismatch there by
# watching a counted job fail is the most expensive possible way to learn it.
# This script turns the prose into an assertion and is run as the FIRST staging
# step on each mac host, before any counted work is dispatched to it.
#
# The band is the exact string recorded by every F0 counted report that produced
# a usable darwin build (v2, v3, v4, v5, v7, v12, and the integrated run):
#   "Apple clang version 17.0.0 (clang-1700.0.13.5)"
# The check asserts the build-number token, which is what actually pins codegen;
# the marketing version alone (17.0.0) is not specific enough.
#
# USAGE
#   scripts/factory/check_darwin_clang_band.sh
#   MG_EXPECTED_CLANG_BUILD=clang-1700.0.13.5 scripts/factory/check_darwin_clang_band.sh
set -euo pipefail

EXPECTED="${MG_EXPECTED_CLANG_BUILD:-clang-1700.0.13.5}"

if [ "$(uname -s)" != "Darwin" ]; then
  echo "CLANG_BAND_RESULT: FAIL — not a Darwin host (uname=$(uname -s))" >&2
  exit 2
fi

if ! command -v clang >/dev/null 2>&1; then
  echo "CLANG_BAND_RESULT: FAIL — clang absent; install Xcode Command Line Tools" >&2
  exit 2
fi

VERSION_LINE="$(clang --version | head -1)"
echo "CLANG_HOST: $(hostname)"
echo "CLANG_ARCH: $(uname -m)"
echo "CLANG_VERSION_LINE: $VERSION_LINE"
echo "CLANG_EXPECTED_BUILD: $EXPECTED"

case "$VERSION_LINE" in
  *"($EXPECTED)"*)
    echo "CLANG_BAND_RESULT: OK"
    ;;
  *)
    echo "CLANG_BAND_RESULT: FAIL — expected build token ($EXPECTED) not present" >&2
    echo "  Do NOT dispatch counted work to this host and do NOT keep paying for it;" >&2
    echo "  a mismatched band is a fourteenth-seam-class input defect (D-38)." >&2
    exit 1
    ;;
esac
