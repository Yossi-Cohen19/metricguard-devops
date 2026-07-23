#!/usr/bin/env bash
# Stage + measure the darwin runner toolchain trees (both arches) LOCALLY.
#
# darwin/arm64 trees are smoked natively on this host; darwin/amd64 trees are
# staged from official per-arch archives and MEASURED ONLY (execution proof
# deferred to the macOS runner leg — recorded as such, never upgraded
# silently).
#
# Two classes of tree:
#   - relocatable (go, node-runtime, java-runtime, maven, syft, dotnet):
#     real bytes staged now, per-arch, pinned by tree hash — the teeth.
#   - path-baked (python-3.11/3.12/3.13, python-runtime, abi3audit): a
#     prefix-built CPython bakes its prefix, /opt needs root locally, and a
#     /Users/<user> prefix would re-import the build-host path-leak vector
#     sanitize_native_build_paths kills. These trees are deterministic SHIMS
#     (bytes authored + measured now, identical for both darwin arches);
#     the runner boot recipe builds the real interpreters from sha-pinned
#     source tarballs at /opt/metricguard/phase3/interpreters/<ver> (root is
#     available on EC2 mac hosts) and the shim executes them. recipe_sha256
#     binds that procedure — the same trust model as the stock-AMI pin.
#
# Usage: bash scripts/factory/stage_darwin_toolchains.sh <out-root>
set -euo pipefail

OUT="${1:?usage: stage_darwin_toolchains.sh <out-root>}"
REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"

GO_VERSION=1.26.1
DOTNET_SDK_VERSION=10.0.302
TEMURIN_TAG="jdk-25.0.2+10"
MAVEN_VERSION=3.9.14
NODE_VERSION=25.8.1
PY311=3.11.15
PY312=3.12.13
PY313=3.13.12
ABI3AUDIT_VERSION=0.0.26
INTERP_ROOT=/opt/metricguard/phase3/interpreters

mkdir -p "$OUT"/{arm64,amd64} "$OUT/dl"
PROV="$OUT/provenance.jsonl"
: > "$PROV"

record() { printf '{"name":"%s","arch":"%s","version":"%s","url":"%s","sha256":"%s","note":"%s"}\n' \
  "$1" "$2" "$3" "$4" "$5" "${6:-}" >> "$PROV"; }

# Identity walker (schema-v1) hard-fails on symlinks; the runner re-measures
# with the same walker.  node bin/{npm,npx,corepack} become relocatable
# wrappers (npm-cli.js resolves ../lib from its REAL location, so plain
# dereference breaks it); every other symlink becomes a dereferenced copy.
desymlink_tree() { # tree-root
  local tree="$1" link target name
  if [ -e "$tree/bin/node" ]; then
    for name in npm npx corepack; do
      [ -L "$tree/bin/$name" ] || continue
      case "$name" in
        npm)      target='../lib/node_modules/npm/bin/npm-cli.js' ;;
        npx)      target='../lib/node_modules/npm/bin/npx-cli.js' ;;
        corepack) target='../lib/node_modules/corepack/dist/corepack.js' ;;
      esac
      rm "$tree/bin/$name"
      printf '#!/bin/sh\nhere="$(cd "$(dirname "$0")" && pwd)"\nexec "$here/node" "$here/%s" "$@"\n' \
        "$target" > "$tree/bin/$name"
      chmod 0755 "$tree/bin/$name"
    done
  fi
  while IFS= read -r -d '' link; do
    target=$(readlink -f "$link")
    [ -e "$target" ] || { echo "broken symlink $link -> $target" >&2; return 1; }
    rm "$link"
    if [ -d "$target" ]; then
      cp -R -L -p "$target" "$link"
    else
      cp -p "$target" "$link"
    fi
  done < <(find "$tree" -type l -print0)
  [ -z "$(find "$tree" -type l | head -1)" ] || { echo "symlinks remain in $tree" >&2; return 1; }
}

fetch() { curl -fsSL --retry 3 -o "$2" "$1"; shasum -a 256 "$2" | cut -d' ' -f1; }

stage_tarball() { # name arch url strip
  local name="$1" arch="$2" url="$3" strip="${4:-1}" f sha
  f="$OUT/dl/$name-$arch.archive"
  sha=$(fetch "$url" "$f")
  record "$name" "$arch" "-" "$url" "$sha"
  mkdir -p "$OUT/$arch/$name"
  case "$url" in
    *.tar.gz|*.tgz) tar -xzf "$f" -C "$OUT/$arch/$name" --strip-components="$strip" ;;
    *.tar.xz)       tar -xJf "$f" -C "$OUT/$arch/$name" --strip-components="$strip" ;;
    *) echo "unknown archive type: $url" >&2; return 1 ;;
  esac
}

echo "== go $GO_VERSION"
stage_tarball go arm64 "https://go.dev/dl/go${GO_VERSION}.darwin-arm64.tar.gz"
stage_tarball go amd64 "https://go.dev/dl/go${GO_VERSION}.darwin-amd64.tar.gz"

echo "== node-runtime $NODE_VERSION"
stage_tarball node-runtime arm64 "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-darwin-arm64.tar.xz"
stage_tarball node-runtime amd64 "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-darwin-x64.tar.xz"

echo "== java-runtime Temurin $TEMURIN_TAG (bin/ under Contents/Home)"
TEMURIN_ENC=${TEMURIN_TAG//+/%2B}
stage_java() { # arch temurin-arch
  local arch="$1" tarch="$2" f sha
  f="$OUT/dl/java-$arch.tar.gz"
  sha=$(fetch "https://api.adoptium.net/v3/binary/version/${TEMURIN_ENC}/mac/${tarch}/jdk/hotspot/normal/eclipse" "$f")
  record java-runtime "$arch" "$TEMURIN_TAG" "adoptium:mac/$tarch" "$sha"
  mkdir -p "$OUT/$arch/java-runtime"
  # macOS Temurin layout: <top>/Contents/Home/{bin,lib,...}; flatten to Home
  local tmp; tmp=$(mktemp -d)
  tar -xzf "$f" -C "$tmp"
  local home; home=$(find "$tmp" -type d -path "*/Contents/Home" | head -1)
  [ -n "$home" ] || { echo "no Contents/Home in Temurin mac archive" >&2; return 1; }
  ditto "$home" "$OUT/$arch/java-runtime"
  rm -rf "$tmp"
}
stage_java arm64 aarch64
stage_java amd64 x64

echo "== maven $MAVEN_VERSION (arch-neutral; staged per-arch for the exact-set check)"
stage_tarball maven arm64 "https://archive.apache.org/dist/maven/maven-3/${MAVEN_VERSION}/binaries/apache-maven-${MAVEN_VERSION}-bin.tar.gz"
stage_tarball maven amd64 "https://archive.apache.org/dist/maven/maven-3/${MAVEN_VERSION}/binaries/apache-maven-${MAVEN_VERSION}-bin.tar.gz"

echo "== syft (pin at fetch)"
SYFT_VERSION=$(curl -fsSL https://api.github.com/repos/anchore/syft/releases/latest | python3 -c 'import json,sys;print(json.load(sys.stdin)["tag_name"])')
stage_syft() { # arch syft-arch
  local arch="$1" sarch="$2" f sha
  f="$OUT/dl/syft-$arch.tar.gz"
  sha=$(fetch "https://github.com/anchore/syft/releases/download/${SYFT_VERSION}/syft_${SYFT_VERSION#v}_darwin_${sarch}.tar.gz" "$f")
  record syft "$arch" "$SYFT_VERSION" "github:anchore/syft@$SYFT_VERSION darwin_$sarch" "$sha"
  local tmp; tmp=$(mktemp -d)
  tar -xzf "$f" -C "$tmp"
  mkdir -p "$OUT/$arch/syft/bin"
  install -m 0755 "$tmp/syft" "$OUT/$arch/syft/bin/syft"
  rm -rf "$tmp"
}
stage_syft arm64 arm64
stage_syft amd64 amd64

echo "== dotnet SDK $DOTNET_SDK_VERSION (relocatable; bin/dotnet wrapper)"
DI="$OUT/dl/dotnet-install.sh"
DI_SHA=$(fetch "https://dot.net/v1/dotnet-install.sh" "$DI")
record dotnet-install-script all script "https://dot.net/v1/dotnet-install.sh" "$DI_SHA"
stage_dotnet() { # arch dotnet-arch
  local arch="$1" darch="$2"
  mkdir -p "$OUT/$arch/dotnet/libexec" "$OUT/$arch/dotnet/bin"
  bash "$DI" --install-dir "$OUT/$arch/dotnet/libexec" \
    --version "$DOTNET_SDK_VERSION" --architecture "$darch" --no-path >/dev/null
  cat > "$OUT/$arch/dotnet/bin/dotnet" <<'WRAP'
#!/bin/sh
here="$(cd "$(dirname "$0")/.." && pwd)"
export DOTNET_ROOT="${DOTNET_ROOT:-$here/libexec}"
exec "$here/libexec/dotnet" "$@"
WRAP
  chmod 0755 "$OUT/$arch/dotnet/bin/dotnet"
  record dotnet "$arch" "$DOTNET_SDK_VERSION" "dotnet-install.sh --architecture $darch" \
    "$(shasum -a 256 "$OUT/$arch/dotnet/libexec/dotnet" | cut -d' ' -f1)" "bin/dotnet fixed wrapper"
}
stage_dotnet arm64 arm64
stage_dotnet amd64 x64

echo "== shim trees (python-3.11/3.12/3.13, python-runtime, abi3audit — identical bytes both arches)"
make_python_shim() { # tree-name interpreter-version
  local name="$1" ver="$2" arch
  for arch in arm64 amd64; do
    mkdir -p "$OUT/$arch/$name/bin"
    cat > "$OUT/$arch/$name/bin/python3" <<SHIM
#!/bin/sh
# metricguard darwin runner shim — the boot recipe builds CPython $ver from
# the sha-pinned source tarball at $INTERP_ROOT/$ver (see the darwin runner
# recipe; recipe_sha256 binds it). This tree pins the dispatch bytes.
exec "$INTERP_ROOT/$ver/bin/python3" "\$@"
SHIM
    chmod 0755 "$OUT/$arch/$name/bin/python3"
  done
  record "$name" both "$ver" "shim->$INTERP_ROOT/$ver" \
    "$(shasum -a 256 "$OUT/arm64/$name/bin/python3" | cut -d' ' -f1)" "boot-recipe-built interpreter"
}
make_python_shim python-3.11 "$PY311"
make_python_shim python-3.12 "$PY312"
make_python_shim python-3.13 "$PY313"
make_python_shim python-runtime "$PY312"
for arch in arm64 amd64; do
  mkdir -p "$OUT/$arch/abi3audit/bin"
  cat > "$OUT/$arch/abi3audit/bin/abi3audit" <<SHIM
#!/bin/sh
# metricguard darwin runner shim — the boot recipe creates the abi3audit
# $ABI3AUDIT_VERSION venv (--copies) at $INTERP_ROOT/abi3audit from the
# recipe-built CPython $PY312; this tree pins the dispatch bytes.
exec "$INTERP_ROOT/abi3audit/bin/abi3audit" "\$@"
SHIM
  chmod 0755 "$OUT/$arch/abi3audit/bin/abi3audit"
done
record abi3audit both "$ABI3AUDIT_VERSION" "shim->$INTERP_ROOT/abi3audit" \
  "$(shasum -a 256 "$OUT/arm64/abi3audit/bin/abi3audit" | cut -d' ' -f1)" "boot-recipe venv"

echo "== CPython source pins for the boot recipe"
for ver in "$PY311" "$PY312" "$PY313"; do
  f="$OUT/dl/Python-$ver.tgz"
  sha=$(fetch "https://www.python.org/ftp/python/$ver/Python-$ver.tgz" "$f")
  record cpython-source both "$ver" "https://www.python.org/ftp/python/$ver/Python-$ver.tgz" "$sha" "boot-recipe build input"
done

echo "== desymlink every tree (walker schema forbids symlinks)"
for arch in arm64 amd64; do
  for t in "$OUT/$arch"/*/; do desymlink_tree "${t%/}"; done
done
"$OUT/arm64/node-runtime/bin/npm" --version >/dev/null

echo "== native smokes (arm64 only; amd64 stays staged-not-verified)"
SMOKE="$OUT/smoke-arm64.json"
{
  echo '{'
  echo "\"go\": \"$("$OUT/arm64/go/bin/go" version)\","
  echo "\"node\": \"$("$OUT/arm64/node-runtime/bin/node" --version)\","
  echo "\"java\": \"$("$OUT/arm64/java-runtime/bin/java" -XshowSettings:properties -version 2>&1 | sed -n 's/^[[:space:]]*java.version = //p' | head -1)\","
  echo "\"maven\": \"$(JAVA_HOME="$OUT/arm64/java-runtime" "$OUT/arm64/maven/bin/mvn" -version | head -1)\","
  echo "\"syft\": \"$("$OUT/arm64/syft/bin/syft" version -o json | python3 -c 'import json,sys;print(json.load(sys.stdin)["version"])')\","
  echo "\"dotnet\": \"$("$OUT/arm64/dotnet/bin/dotnet" --version)\","
  echo "\"dotnet_runtimes\": \"$("$OUT/arm64/dotnet/bin/dotnet" --list-runtimes | tr '\n' ';')\""
  echo '}'
} > "$SMOKE"
grep -q "go$GO_VERSION" "$SMOKE"
grep -q "v$NODE_VERSION" "$SMOKE"
grep -q "25.0.2" "$SMOKE"
grep -q "$MAVEN_VERSION" "$SMOKE"
grep -q "\"$DOTNET_SDK_VERSION\"" "$SMOKE"
echo "arm64 smokes OK"

echo "== wheelhouses (engine runtime closure x3 interpreters + hash-frozen build pins, per arch)"
DEPS_SPEC="$OUT/engine-deps.txt"
"$REPO_ROOT/.venv/bin/python" - "$REPO_ROOT/pyproject.toml" > "$DEPS_SPEC" <<'PYEOF'
import sys, tomllib
with open(sys.argv[1], "rb") as fh:
    project = tomllib.load(fh)["project"]
for spec in project["dependencies"]:
    print(spec)
for extra in ("rich", "semgrep", "deep_scan"):
    for spec in project.get("optional-dependencies", {}).get(extra, ()):
        # The semgrep BINARY ships in its own pinned tree/wheel; the range
        # spec here would drag an unpinned semgrep into every interpreter
        # tree and shadow the pinned one on PATH (r7 lesson: image reported
        # 1.156.0 against the 1.155.0 pin). Keep the extra's other deps
        # (pyjwt is a real engine runtime import).
        if spec.split(">=")[0].split("==")[0].strip().lower() == "semgrep":
            continue
        print(spec)
PYEOF
PY311_BIN=/opt/homebrew/bin/python3.11
PY312_BIN=/opt/homebrew/bin/python3.12
PY313_BIN=/opt/homebrew/bin/python3.13
WH_ARM="$OUT/wheelhouse-arm64/tree"; mkdir -p "$WH_ARM"
for py in "$PY311_BIN" "$PY312_BIN" "$PY313_BIN"; do
  "$py" -m pip -q download --dest "$WH_ARM" -r "$DEPS_SPEC"
  "$py" -m pip -q download --dest "$WH_ARM" --require-hashes \
    -r "$REPO_ROOT/factory/f0-toolchain-requirements.txt"
  "$py" -m pip -q download --dest "$WH_ARM" pip setuptools wheel
  # darwin runners have no semgrep toolchain tree — the scan venv installs
  # the PINNED semgrep from the wheelhouse.
  "$py" -m pip -q download --dest "$WH_ARM" "semgrep==1.155.0"
done
WH_X64="$OUT/wheelhouse-amd64/tree"; mkdir -p "$WH_X64"
for pyver in 3.11 3.12 3.13; do
  "$PY312_BIN" -m pip -q download --dest "$WH_X64" -r "$DEPS_SPEC" \
    --only-binary :all: --platform macosx_15_0_x86_64 --platform macosx_11_0_x86_64 \
    --platform macosx_10_13_x86_64 --python-version "$pyver"
  "$PY312_BIN" -m pip -q download --dest "$WH_X64" --require-hashes \
    -r "$REPO_ROOT/factory/f0-toolchain-requirements.txt" \
    --only-binary :all: --platform macosx_15_0_x86_64 --platform macosx_11_0_x86_64 \
    --platform macosx_10_13_x86_64 --python-version "$pyver"
  "$PY312_BIN" -m pip -q download --dest "$WH_X64" pip setuptools wheel \
    --only-binary :all: --platform macosx_15_0_x86_64 --python-version "$pyver"
  "$PY312_BIN" -m pip -q download --dest "$WH_X64" "semgrep==1.155.0" \
    --only-binary :all: --platform macosx_15_0_x86_64 --platform macosx_11_0_x86_64 \
    --platform macosx_10_13_x86_64 --python-version "$pyver"
done
find "$WH_ARM" "$WH_X64" -type l | grep -q . && { echo "wheelhouse symlinks" >&2; exit 1; }
chmod -R a-w "$OUT/wheelhouse-arm64" "$OUT/wheelhouse-amd64"

echo "== measure identities (read-only, require_nonwritable — the runner-staged state)"
chmod -R a-w "$OUT/arm64" "$OUT/amd64"
"$REPO_ROOT/.venv/bin/python" - "$REPO_ROOT" "$OUT" <<'PYEOF'
import json, sys
from pathlib import Path
repo, out = Path(sys.argv[1]), Path(sys.argv[2])
sys.path.insert(0, str(repo / "scripts" / "factory"))
import offline_dependency_bundle as odb
payload = {"record": "PHASE3_PROVISIONED_RUNNER_MATERIALS_DARWIN", "schema_version": 1, "platforms": {}}
for arch in ("arm64", "amd64"):
    trees = {}
    for tree in sorted((out / arch).iterdir()):
        if not tree.is_dir():
            continue
        ident = odb.compute_tree_identity(tree.resolve(), require_nonwritable=True)
        trees[tree.name] = {
            "tree_sha256": ident.tree_sha256,
            "tree_file_count": ident.tree_file_count,
            "tree_size": ident.tree_size,
        }
    wh = odb.compute_tree_identity((out / f"wheelhouse-{arch}" / "tree").resolve(), require_nonwritable=True)
    payload["platforms"][f"darwin/{arch}"] = {
        "toolchain_trees": trees,
        "wheelhouse_tree": {
            "tree_sha256": wh.tree_sha256,
            "tree_file_count": wh.tree_file_count,
            "tree_size": wh.tree_size,
        },
        "execution_proof": "native-smoked" if arch == "arm64" else "STAGED-NOT-VERIFIED (macOS runner leg owes the execution proof)",
    }
(out / "identities.json").write_bytes(odb.canonical_json_bytes(payload))
print(json.dumps({a: sorted(p["toolchain_trees"]) for a, p in payload["platforms"].items()}, indent=1))
PYEOF
echo "DARWIN STAGING DONE -> $OUT"
