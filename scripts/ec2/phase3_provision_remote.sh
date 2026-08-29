#!/usr/bin/env bash
# Phase-3 runner-material provisioning — IN-INSTANCE script (one linux arch).
#
# Produces, smokes and measures the per-platform runner materials the counted
# fleet stages read-only at /opt/metricguard/phase3/*:
#   - 15 toolchain trees (12 release tools + python-3.11/3.12/3.13) laid out
#     <name>/bin/<exe> per _TOOL_EXECUTABLE_RELPATHS, built AT the runner
#     path so baked-in prefixes/shebangs survive runner staging verbatim
#   - the wheelhouse (engine runtime closure x3 interpreters + the
#     hash-frozen f0-toolchain build pins), PIP_NO_INDEX-consumable
#   - the runtime-base OCI archive (python 3.12.13 + semgrep + node + JDK +
#     preinstalled engine dependency closure) for phase3_protected_image
#   - metricguard-bounded-tree-v1 identities for every tree (measured with
#     the repo's real offline_dependency_bundle walker, read-only,
#     require_nonwritable semantics), uploaded as identities.json
#
# Every external fetch is recorded (url, version, sha256) in
# provenance.jsonl — "pin at fetch" per the provisioning design pin table.
#
# Required env: MG_S3_BUCKET (s3://...), MG_PREFIX, MG_ARCH (amd64|arm64),
#               MG_REGION
set -euo pipefail
exec > >(tee -a /var/log/mg-provision.log) 2>&1

: "${MG_S3_BUCKET:?}" "${MG_PREFIX:?}" "${MG_ARCH:?}" "${MG_REGION:?}"
S3="${MG_S3_BUCKET}/${MG_PREFIX}/${MG_ARCH}"
# Userdata runs with no HOME — docker (~/.docker plugins), dotnet, maven and
# the go toolchain all need one.
export HOME=/root

fail() { echo "PROVISION-FAIL: $*" >&2; aws s3 cp /var/log/mg-provision.log "$S3/_FAILED.log" --region "$MG_REGION" || true; exit 1; }
trap 'fail "line $LINENO"' ERR

# ---- pin table (proven-local versions; design doc §2) ----
GO_VERSION=1.27.0
DOTNET_SDK_VERSION=10.0.302
DOTNET_RUNTIME_EXPECT=10.0.10
TEMURIN_TAG="jdk-25.0.2+10"
JAVA_VERSION_EXPECT=25.0.2
MAVEN_VERSION=3.9.14
NODE_VERSION=25.8.1
PY311=3.11.15
PY312=3.12.13
PY313=3.13.12
SEMGREP_VERSION=1.155.0
ABI3AUDIT_VERSION=0.0.26

case "$MG_ARCH" in
  amd64) GOARCH=amd64; NODEARCH=x64; TEMURINARCH=x64; DOCKERARCH=x86_64 ;;
  arm64) GOARCH=arm64; NODEARCH=arm64; TEMURINARCH=aarch64; DOCKERARCH=aarch64 ;;
  *) fail "unsupported MG_ARCH=$MG_ARCH" ;;
esac

ROOT=/opt/metricguard/phase3/toolchains
WHEELHOUSE=/opt/metricguard/phase3/wheelhouse/tree
RTBASE_DIR=/opt/metricguard/phase3/runtime-bases
WORK=/opt/mg-provision-work
PROV="$WORK/provenance.jsonl"
mkdir -p "$ROOT" "$WHEELHOUSE" "$RTBASE_DIR" "$WORK/dl"

record() { # name version url sha256 note
  printf '{"name":"%s","version":"%s","url":"%s","sha256":"%s","note":"%s"}\n' \
    "$1" "$2" "$3" "$4" "${5:-}" >> "$PROV"
}

# The identity walker (schema-v1) hard-fails on ANY symlink, and the runner
# re-measures the staged tree with the same walker — so every tree must be
# genuinely symlink-free.  Node's bin/{npm,npx,corepack} cannot be plainly
# dereferenced (npm-cli.js resolves ../lib relative to its REAL location), so
# they become relocatable wrapper scripts; every other symlink is replaced by
# a dereferenced copy of its target (CPython make-install bin/lib symlinks,
# etc.); venv lib64->lib is dropped (files live in lib/, sys.path keeps
# resolving).  Ends with a zero-symlink assertion.
desymlink_tree() { # tree-root
  local tree="$1" link target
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
  if [ -L "$tree/lib64" ]; then rm "$tree/lib64"; fi
  while IFS= read -r -d '' link; do
    target=$(readlink -f "$link") || fail "unresolvable symlink $link"
    [ -e "$target" ] || fail "broken symlink $link -> $target"
    rm "$link"
    if [ -d "$target" ]; then
      cp -R -L -p "$target" "$link"
    else
      cp -p "$target" "$link"
    fi
  done < <(find "$tree" -type l -print0)
  local leftover
  leftover=$(find "$tree" -type l | head -3)
  [ -z "$leftover" ] || fail "symlinks remain in $tree: $leftover"
}

fetch() { # url out-file  -> echoes sha256
  curl -fsSL --retry 3 -o "$2" "$1"
  sha256sum "$2" | cut -d' ' -f1
}

echo "== deps"
dnf -y install gcc gcc-c++ make tar xz bzip2 git \
  openssl-devel libffi-devel zlib-devel bzip2-devel xz-devel sqlite-devel \
  readline-devel libuuid-devel docker jq libicu libatomic >/dev/null
systemctl start docker

echo "== repo slice (measurement library + pyproject)"
aws s3 cp "$MG_S3_BUCKET/$MG_PREFIX/inputs/repo-slice.tar.gz" "$WORK/repo-slice.tar.gz" --region "$MG_REGION"
mkdir -p "$WORK/repo" && tar -xzf "$WORK/repo-slice.tar.gz" -C "$WORK/repo"

echo "== CPython trees (3.11 / 3.12 / 3.13 / python-runtime)"
build_python() { # version prefix-name
  local ver="$1" name="$2" src="$WORK/dl/Python-$1.tgz"
  local url="https://www.python.org/ftp/python/$1/Python-$1.tgz"
  local sha; sha=$(fetch "$url" "$src")
  record "$name" "$ver" "$url" "$sha" "source build --with-ensurepip=install"
  local bdir="$WORK/build-$name"
  rm -rf "$bdir" && mkdir -p "$bdir" && tar -xzf "$src" -C "$bdir" --strip-components=1
  ( cd "$bdir" && ./configure --prefix="$ROOT/$name" --with-ensurepip=install \
      --enable-shared LDFLAGS="-Wl,-rpath,$ROOT/$name/lib" >/dev/null \
    && make -j"$(nproc)" >/dev/null && make install >/dev/null )
  # <name>/bin/python3 must exist and self-report the pinned version
  local got; got=$("$ROOT/$name/bin/python3" -c 'import platform;print(platform.python_version())')
  [ "$got" = "$ver" ] || fail "$name reports $got, expected $ver"
}
build_python "$PY311" python-3.11
build_python "$PY312" python-3.12
build_python "$PY313" python-3.13
build_python "$PY312" python-runtime

echo "== go"
GO_URL="https://go.dev/dl/go${GO_VERSION}.linux-${GOARCH}.tar.gz"
GO_SHA=$(fetch "$GO_URL" "$WORK/dl/go.tgz")
record go "$GO_VERSION" "$GO_URL" "$GO_SHA"
tar -xzf "$WORK/dl/go.tgz" -C "$ROOT"   # -> $ROOT/go/bin/go

echo "== dotnet (SDK $DOTNET_SDK_VERSION / runtime $DOTNET_RUNTIME_EXPECT)"
DI_URL="https://dot.net/v1/dotnet-install.sh"
DI_SHA=$(fetch "$DI_URL" "$WORK/dl/dotnet-install.sh")
record dotnet-install-script script "$DI_URL" "$DI_SHA"
mkdir -p "$ROOT/dotnet/libexec" "$ROOT/dotnet/bin"
bash "$WORK/dl/dotnet-install.sh" --install-dir "$ROOT/dotnet/libexec" \
  --version "$DOTNET_SDK_VERSION" --no-path >/dev/null
cat > "$ROOT/dotnet/bin/dotnet" <<'WRAP'
#!/bin/sh
here="$(cd "$(dirname "$0")/.." && pwd)"
export DOTNET_ROOT="${DOTNET_ROOT:-$here/libexec}"
exec "$here/libexec/dotnet" "$@"
WRAP
chmod 0755 "$ROOT/dotnet/bin/dotnet"
record dotnet "$DOTNET_SDK_VERSION" "dotnet-install.sh --version $DOTNET_SDK_VERSION" \
  "$(sha256sum "$ROOT/dotnet/libexec/dotnet" | cut -d' ' -f1)" "bin/dotnet is a fixed wrapper; runtime $DOTNET_RUNTIME_EXPECT"

echo "== java-runtime (Temurin $TEMURIN_TAG)"
TEMURIN_ENC=${TEMURIN_TAG//+/%2B}
JDK_URL="https://api.adoptium.net/v3/binary/version/${TEMURIN_ENC}/linux/${TEMURINARCH}/jdk/hotspot/normal/eclipse"
JDK_SHA=$(fetch "$JDK_URL" "$WORK/dl/jdk.tgz")
record java-runtime "$TEMURIN_TAG" "$JDK_URL" "$JDK_SHA"
mkdir -p "$ROOT/java-runtime"
tar -xzf "$WORK/dl/jdk.tgz" -C "$ROOT/java-runtime" --strip-components=1

echo "== maven $MAVEN_VERSION"
MVN_URL="https://archive.apache.org/dist/maven/maven-3/${MAVEN_VERSION}/binaries/apache-maven-${MAVEN_VERSION}-bin.tar.gz"
MVN_SHA=$(fetch "$MVN_URL" "$WORK/dl/maven.tgz")
record maven "$MAVEN_VERSION" "$MVN_URL" "$MVN_SHA"
mkdir -p "$ROOT/maven"
tar -xzf "$WORK/dl/maven.tgz" -C "$ROOT/maven" --strip-components=1

echo "== node-runtime $NODE_VERSION"
NODE_URL="https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-${NODEARCH}.tar.xz"
NODE_SHA=$(fetch "$NODE_URL" "$WORK/dl/node.txz")
record node-runtime "$NODE_VERSION" "$NODE_URL" "$NODE_SHA"
mkdir -p "$ROOT/node-runtime"
tar -xJf "$WORK/dl/node.txz" -C "$ROOT/node-runtime" --strip-components=1

echo "== semgrep + abi3audit venv trees (--copies: the identity walker rejects symlinks)"
"$ROOT/python-3.12/bin/python3" -m venv --copies "$ROOT/semgrep"
"$ROOT/semgrep/bin/pip" -q install "semgrep==$SEMGREP_VERSION"
record semgrep "$SEMGREP_VERSION" "pypi:semgrep==$SEMGREP_VERSION" \
  "$(sha256sum "$ROOT/semgrep/bin/semgrep" | cut -d' ' -f1)" "venv --copies from python-3.12 tree"
"$ROOT/python-3.12/bin/python3" -m venv --copies "$ROOT/abi3audit"
"$ROOT/abi3audit/bin/pip" -q install "abi3audit==$ABI3AUDIT_VERSION"
record abi3audit "$ABI3AUDIT_VERSION" "pypi:abi3audit==$ABI3AUDIT_VERSION" \
  "$(sha256sum "$ROOT/abi3audit/bin/abi3audit" | cut -d' ' -f1)" "venv --copies from python-3.12 tree"

echo "== syft (pin at fetch)"
SYFT_VERSION=$(curl -fsSL https://api.github.com/repos/anchore/syft/releases/latest | jq -r .tag_name)
SYFT_URL="https://github.com/anchore/syft/releases/download/${SYFT_VERSION}/syft_${SYFT_VERSION#v}_linux_${GOARCH}.tar.gz"
SYFT_SHA=$(fetch "$SYFT_URL" "$WORK/dl/syft.tgz")
record syft "$SYFT_VERSION" "$SYFT_URL" "$SYFT_SHA"
mkdir -p "$ROOT/syft/bin" "$WORK/syft"
tar -xzf "$WORK/dl/syft.tgz" -C "$WORK/syft"
install -m 0755 "$WORK/syft/syft" "$ROOT/syft/bin/syft"

echo "== docker static + buildx (pin at fetch)"
DOCKER_STATIC_VERSION=$(curl -fsSL "https://download.docker.com/linux/static/stable/${DOCKERARCH}/" \
  | grep -o 'docker-[0-9.]*\.tgz' | sort -uV | tail -1 | sed 's/docker-//;s/\.tgz//')
DOCKER_URL="https://download.docker.com/linux/static/stable/${DOCKERARCH}/docker-${DOCKER_STATIC_VERSION}.tgz"
DOCKER_SHA=$(fetch "$DOCKER_URL" "$WORK/dl/docker.tgz")
record docker "$DOCKER_STATIC_VERSION" "$DOCKER_URL" "$DOCKER_SHA"
mkdir -p "$ROOT/docker/bin" "$WORK/dockerpkg"
tar -xzf "$WORK/dl/docker.tgz" -C "$WORK/dockerpkg"
install -m 0755 "$WORK/dockerpkg/docker/docker" "$ROOT/docker/bin/docker"
BUILDX_VERSION=$(curl -fsSL https://api.github.com/repos/docker/buildx/releases/latest | jq -r .tag_name)
BUILDX_URL="https://github.com/docker/buildx/releases/download/${BUILDX_VERSION}/buildx-${BUILDX_VERSION}.linux-${GOARCH}"
mkdir -p "$ROOT/docker-buildx/bin"
BUILDX_SHA=$(fetch "$BUILDX_URL" "$ROOT/docker-buildx/bin/docker-buildx")
chmod 0755 "$ROOT/docker-buildx/bin/docker-buildx"
record docker-buildx "$BUILDX_VERSION" "$BUILDX_URL" "$BUILDX_SHA"

echo "== skopeo (not packaged in AL2023 — build from source with the staged go, pure-Go tags)"
SKOPEO_VERSION=$(curl -fsSL https://api.github.com/repos/containers/skopeo/releases/latest | jq -r .tag_name)
git clone --quiet --depth 1 -b "$SKOPEO_VERSION" https://github.com/containers/skopeo "$WORK/skopeo-src"
SKOPEO_SRC_HEAD=$(git -C "$WORK/skopeo-src" rev-parse HEAD)
mkdir -p "$ROOT/skopeo/bin"
( cd "$WORK/skopeo-src" && \
  GOFLAGS=-mod=vendor GOTOOLCHAIN=local PATH="$ROOT/go/bin:$PATH" \
  GOCACHE="$WORK/gocache" GOPATH="$WORK/gopath" \
  "$ROOT/go/bin/go" build \
    -tags "containers_image_openpgp exclude_graphdriver_btrfs exclude_graphdriver_devicemapper" \
    -o "$ROOT/skopeo/bin/skopeo" ./cmd/skopeo )
record skopeo "$SKOPEO_VERSION" "github.com/containers/skopeo@$SKOPEO_SRC_HEAD" \
  "$(sha256sum "$ROOT/skopeo/bin/skopeo" | cut -d' ' -f1)" "source build, containers_image_openpgp"

echo "== functional smokes"
SMOKE="$WORK/smoke.json"
{
  echo '{'
  echo "\"go\": \"$("$ROOT/go/bin/go" version)\","
  echo "\"dotnet_sdk\": \"$("$ROOT/dotnet/bin/dotnet" --version)\","
  echo "\"dotnet_runtimes\": \"$("$ROOT/dotnet/bin/dotnet" --list-runtimes | tr '\n' ';')\","
  echo "\"java\": \"$("$ROOT/java-runtime/bin/java" -XshowSettings:properties -version 2>&1 | sed -n 's/^[[:space:]]*java.version = //p' | head -1)\","
  echo "\"maven\": \"$(JAVA_HOME="$ROOT/java-runtime" "$ROOT/maven/bin/mvn" -version | head -1)\","
  echo "\"node\": \"$("$ROOT/node-runtime/bin/node" --version)\","
  echo "\"python311\": \"$("$ROOT/python-3.11/bin/python3" -c 'import platform;print(platform.python_version())')\","
  echo "\"python312\": \"$("$ROOT/python-3.12/bin/python3" -c 'import platform;print(platform.python_version())')\","
  echo "\"python313\": \"$("$ROOT/python-3.13/bin/python3" -c 'import platform;print(platform.python_version())')\","
  echo "\"python_runtime\": \"$("$ROOT/python-runtime/bin/python3" -c 'import platform;print(platform.python_version())')\","
  echo "\"semgrep\": \"$("$ROOT/semgrep/bin/semgrep" --version | head -1)\","
  echo "\"abi3audit\": \"$("$ROOT/abi3audit/bin/abi3audit" --help >/dev/null && echo ok)\","
  echo "\"syft\": \"$("$ROOT/syft/bin/syft" version -o json | jq -r .version)\","
  echo "\"docker\": \"$("$ROOT/docker/bin/docker" --version)\","
  echo "\"docker_buildx\": \"$("$ROOT/docker-buildx/bin/docker-buildx" version | head -1)\","
  echo "\"skopeo\": \"$("$ROOT/skopeo/bin/skopeo" --version)\""
  echo '}'
} > "$SMOKE"
grep -q "go$GO_VERSION" "$SMOKE" || fail "go smoke"
grep -q "\"$DOTNET_SDK_VERSION\"" "$SMOKE" || fail "dotnet smoke"
grep -q "$JAVA_VERSION_EXPECT" "$SMOKE" || fail "java smoke"
grep -q "$MAVEN_VERSION" "$SMOKE" || fail "maven smoke"
grep -q "v$NODE_VERSION" "$SMOKE" || fail "node smoke"
grep -q "$SEMGREP_VERSION" "$SMOKE" || fail "semgrep smoke"
grep -q "Microsoft.NETCore.App $DOTNET_RUNTIME_EXPECT" "$SMOKE" || fail "dotnet runtime band"

echo "== wheelhouse (engine runtime closure x3 interpreters + hash-frozen build pins)"
DEPS_SPEC="$WORK/engine-deps.txt"
"$ROOT/python-3.12/bin/python3" - "$WORK/repo/pyproject.toml" > "$DEPS_SPEC" <<'PYEOF'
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
for tree in python-3.11 python-3.12 python-3.13; do
  "$ROOT/$tree/bin/python3" -m pip -q download --dest "$WHEELHOUSE" -r "$DEPS_SPEC"
  "$ROOT/$tree/bin/python3" -m pip -q download --dest "$WHEELHOUSE" --require-hashes \
    -r "$WORK/repo/factory/f0-toolchain-requirements.txt"
  "$ROOT/$tree/bin/python3" -m pip -q download --dest "$WHEELHOUSE" pip setuptools wheel
  # semgrep enters the wheelhouse PINNED (scan venvs install it from here);
  # it deliberately never enters the interpreter trees (PATH shadowing).
  "$ROOT/$tree/bin/python3" -m pip -q download --dest "$WHEELHOUSE" "semgrep==$SEMGREP_VERSION"
done
echo "== preinstall the engine dep closure into each interpreter tree (wheel smoke is --no-deps + system-site)"
for tree in python-3.11 python-3.12 python-3.13 python-runtime; do
  "$ROOT/$tree/bin/python3" -m pip -q install --no-index --find-links "$WHEELHOUSE" -r "$DEPS_SPEC"
done

echo "== desymlink every tree (walker schema forbids symlinks) + re-smoke dispatchers"
for t in "$ROOT"/*/; do desymlink_tree "${t%/}"; done
find "$WHEELHOUSE" -type l | grep -q . && fail "wheelhouse contains symlinks"
"$ROOT/node-runtime/bin/npm" --version >/dev/null
"$ROOT/node-runtime/bin/node" --version >/dev/null
for tree in python-3.11 python-3.12 python-3.13 python-runtime; do
  "$ROOT/$tree/bin/python3" -c 'import sys; assert sys.version_info[0] == 3'
done
"$ROOT/semgrep/bin/semgrep" --version >/dev/null

echo "== runtime-base OCI image"
# The dnf docker engine ships without buildx and its default driver cannot
# export type=oci — install the fetched buildx as a CLI plugin and build via
# a docker-container builder.
mkdir -p /root/.docker/cli-plugins
install -m 0755 "$ROOT/docker-buildx/bin/docker-buildx" /root/.docker/cli-plugins/docker-buildx
docker buildx create --name mgprov --driver docker-container --use >/dev/null
docker buildx inspect --bootstrap >/dev/null
AL_DIGEST=$(docker manifest inspect amazonlinux:2023 -v 2>/dev/null | jq -r 'if type=="array" then .[0].Descriptor.digest else .Descriptor.digest end' || true)
docker pull amazonlinux:2023 >/dev/null
AL_IMAGE_ID=$(docker inspect amazonlinux:2023 -f '{{.Id}}')
record runtime-base-parent amazonlinux:2023 "docker.io/library/amazonlinux:2023" "${AL_DIGEST:-$AL_IMAGE_ID}" "pinned at fetch"
cat > "$WORK/Dockerfile.runtime-base" <<DOCKEOF
FROM amazonlinux:2023
RUN dnf -y install openssl zlib bzip2 xz sqlite readline libuuid gdbm-libs shadow-utils tar gzip libicu libatomic && dnf clean all
COPY toolchains/python-runtime /opt/metricguard/phase3/toolchains/python-runtime
COPY toolchains/python-3.12 /opt/metricguard/phase3/toolchains/python-3.12
COPY toolchains/semgrep /opt/metricguard/phase3/toolchains/semgrep
COPY toolchains/node-runtime /opt/metricguard/phase3/toolchains/node-runtime
COPY toolchains/java-runtime /opt/metricguard/phase3/toolchains/java-runtime
ENV PATH="/opt/metricguard/phase3/toolchains/python-runtime/bin:/opt/metricguard/phase3/toolchains/semgrep/bin:/opt/metricguard/phase3/toolchains/node-runtime/bin:/opt/metricguard/phase3/toolchains/java-runtime/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
# Counted builds run egress-denied: semgrep must never phone home, and its
# update notice would pollute the first stdout line the protected-image
# contract parses (phase3_protected_image.Dockerfile:29).
ENV SEMGREP_ENABLE_VERSION_CHECK=0 SEMGREP_SEND_METRICS=off
RUN useradd --uid 65532 --user-group --no-create-home nonroot || true
DOCKEOF
( cd /opt/metricguard/phase3 && \
  docker buildx build --load -f "$WORK/Dockerfile.runtime-base" \
    -t "mg-runtime-base:$MG_ARCH" . )
docker buildx build -f "$WORK/Dockerfile.runtime-base" \
  --output "type=oci,dest=$RTBASE_DIR/runtime-base-$MG_ARCH.oci.tar" \
  /opt/metricguard/phase3
# in-image contract checks mirror phase3_protected_image.Dockerfile:23-34
# Self-identifying: every observed value prints BEFORE its assertion, so a
# contract failure names its probe (mirrors phase3_protected_image.Dockerfile
# :23-34 semantics — same commands, same first-line/sed parsing).
docker run --rm "mg-runtime-base:$MG_ARCH" sh -c '
  set -eu
  py="$(python3 -c "import platform; print(platform.python_version())")"; echo "IMG python3=$py"
  sg="$(semgrep --version | sed -n 1p | tr -d "\r")"; echo "IMG semgrep=$sg"
  nd="$(node --version | sed "s/^v//")"; echo "IMG node=$nd"
  jv="$(java -XshowSettings:properties -version 2>&1 | sed -n "s/^[[:space:]]*java.version = //p" | sed -n 1p)"; echo "IMG java=$jv"
  test "$py" = "'"$PY312"'"
  test "$sg" = "'"$SEMGREP_VERSION"'"
  test "$nd" = "'"$NODE_VERSION"'"
  test "$jv" = "'"$JAVA_VERSION_EXPECT"'"
  python3 -c "import pydantic, yaml, cryptography, tree_sitter"; echo "IMG deps-import=ok"
  python3 -m venv --system-site-packages /tmp/vtest && /tmp/vtest/bin/python -c "import pydantic"; echo "IMG venv-system-site=ok"
' || fail "runtime-base in-image contract"
RTBASE_MANIFEST_DIGEST=$("$ROOT/python-3.12/bin/python3" - "$RTBASE_DIR/runtime-base-$MG_ARCH.oci.tar" <<'PYEOF'
import json, sys, tarfile
with tarfile.open(sys.argv[1], "r:") as t:
    index = json.load(t.extractfile("index.json"))
print(index["manifests"][0]["digest"])
PYEOF
)
record runtime-base-oci "$MG_ARCH" "local-build" "$RTBASE_MANIFEST_DIGEST" "manifest digest (immutable_bases kind=container)"

echo "== read-only + measure identities (require_nonwritable, the runner-staged state)"
chmod -R a-w "$ROOT" "$WHEELHOUSE"
"$ROOT/python-3.12/bin/python3" - "$WORK/repo" "$ROOT" "$WHEELHOUSE" "$WORK/identities.json" "$MG_ARCH" <<'PYEOF'
import json, sys
from pathlib import Path
repo, root, wheelhouse, out, arch = sys.argv[1:6]
sys.path.insert(0, str(Path(repo) / "scripts" / "factory"))
import offline_dependency_bundle as odb
trees = {}
for tree in sorted(Path(root).iterdir()):
    if not tree.is_dir():
        continue
    ident = odb.compute_tree_identity(tree.resolve(), require_nonwritable=True)
    trees[tree.name] = {
        "tree_sha256": ident.tree_sha256,
        "tree_file_count": ident.tree_file_count,
        "tree_size": ident.tree_size,
    }
wh = odb.compute_tree_identity(Path(wheelhouse).resolve(), require_nonwritable=True)
payload = {
    "record": "PHASE3_PROVISIONED_RUNNER_MATERIALS",
    "schema_version": 1,
    "platform": f"linux/{arch}",
    "toolchain_trees": trees,
    "wheelhouse_tree": {
        "tree_sha256": wh.tree_sha256,
        "tree_file_count": wh.tree_file_count,
        "tree_size": wh.tree_size,
    },
}
Path(out).write_bytes(odb.canonical_json_bytes(payload))
print(json.dumps(payload["toolchain_trees"], indent=1)[:400])
PYEOF

echo "== package + upload"
cd /opt/metricguard/phase3
for name in "$ROOT"/*/; do
  n=$(basename "$name")
  tar -czf "$WORK/tree-$n.tar.gz" -C "$ROOT" "$n"
done
tar -czf "$WORK/wheelhouse.tar.gz" -C /opt/metricguard/phase3/wheelhouse tree
sha256sum "$WORK"/tree-*.tar.gz "$WORK/wheelhouse.tar.gz" \
  "$RTBASE_DIR/runtime-base-$MG_ARCH.oci.tar" > "$WORK/archives.sha256"
aws s3 cp "$WORK/identities.json"  "$S3/identities.json"  --region "$MG_REGION"
aws s3 cp "$PROV"                  "$S3/provenance.jsonl" --region "$MG_REGION"
aws s3 cp "$SMOKE"                 "$S3/smoke.json"       --region "$MG_REGION"
aws s3 cp "$WORK/archives.sha256"  "$S3/archives.sha256"  --region "$MG_REGION"
aws s3 cp "$RTBASE_DIR/runtime-base-$MG_ARCH.oci.tar" "$S3/runtime-base.oci.tar" --region "$MG_REGION"
for f in "$WORK"/tree-*.tar.gz "$WORK/wheelhouse.tar.gz"; do
  aws s3 cp "$f" "$S3/archives/$(basename "$f")" --region "$MG_REGION"
done
aws s3 cp /var/log/mg-provision.log "$S3/provision.log" --region "$MG_REGION"
date -u +%Y-%m-%dT%H:%M:%SZ | aws s3 cp - "$S3/_DONE" --region "$MG_REGION"
echo "PROVISION-DONE $MG_ARCH"
