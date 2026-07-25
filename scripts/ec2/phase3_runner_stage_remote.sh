#!/usr/bin/env bash
# Phase-3 counted-fleet RUNNER STAGING — REMOTE (runs as root on the pinned
# stock AL2023 AMI). Implements factory/runner-fleet/recipe-linux-<arch>.md
# steps 1-8 literally, then (optionally) the Blocker-2 staging proof: a full
# uncounted F0 dress rehearsal whose in-run fixture gate must exit 0 — built
# WITHOUT the production obfuscation key and WITHOUT any counted identity.
# Registration happens LAST, only after the tree re-measure (and, when
# requested, the gate proof) is green and the operator uploads a registration
# token to the run prefix.
set -euo pipefail

: "${MG_S3_BUCKET:?}" "${MG_FLEET_PREFIX:?}" "${MG_R8_PREFIX:?}" "${MG_ARCH:?}"
: "${MG_REPLICA:?}" "${MG_REGION:?}" "${MG_BUILDER_ID:?}" "${MG_RUN_F0_PROOF:?}"
: "${MG_CARRIER_SHA:?}" "${MG_FREEZE_SHA:?}" "${MG_SOURCE_DATE_EPOCH:?}"
: "${MG_LOCK_FILE_SHA256:?}" "${MG_LOCK_PAYLOAD_SHA256:?}"
: "${MG_EXPECT_ATTESTATION_SHA256:?}" "${MG_EXPECT_EGRESS_SHA256:?}"
: "${MG_EXPECT_WHEELHOUSE_SHA256:?}" "${MG_EXPECT_FIXTURE_SHA256:?}"
: "${MG_EXPECT_ARCHIVES_MANIFEST_SHA256:?}" "${MG_DEP_BUNDLES:?}"
: "${MG_EXPECT_RUNTIME_BASE_SHA256:?}"

LOG=/var/log/mg-runner-stage.log
exec > >(tee -a "$LOG") 2>&1
EVIDENCE_PREFIX="$MG_S3_BUCKET/$MG_FLEET_PREFIX/$MG_ARCH-$MG_REPLICA"
fail() {
  echo "FAILED: $*"
  aws s3 cp "$LOG" "$EVIDENCE_PREFIX/_FAILED.log" --region "$MG_REGION" || true
  exit 1
}
trap 'fail "line $LINENO: $BASH_COMMAND"' ERR

PHASE3=/opt/metricguard/phase3
TOOLS="$PHASE3/toolchains"
WHEELHOUSE="$PHASE3/wheelhouse"
FIXTURES="$PHASE3/fixtures"
DEPS="$PHASE3/dependency-bundles"
INPUTS="$PHASE3/inputs"
ETCDIR=/etc/metricguard/phase3
RUNNER_USER=phase3
WORKROOT=/home/$RUNNER_USER

sha() { sha256sum "$1" | cut -d' ' -f1; }

echo "== [1/8] base packages (recipe step 2) + runner user"
dnf -y install docker git jq libicu libatomic tar gzip
systemctl enable --now docker
id -u "$RUNNER_USER" >/dev/null 2>&1 || useradd -m -s /bin/bash "$RUNNER_USER"
usermod -aG docker "$RUNNER_USER"

echo "== [2/8] verify + extract every toolchain archive (recipe step 3)"
WORK=/root/stage-work
mkdir -p "$WORK" "$TOOLS" "$WHEELHOUSE" "$FIXTURES" "$DEPS" "$INPUTS" "$ETCDIR"
aws s3 cp "$MG_S3_BUCKET/$MG_R8_PREFIX/$MG_ARCH/archives.sha256" "$WORK/archives.sha256" --region "$MG_REGION"
test "$(sha "$WORK/archives.sha256")" = "$MG_EXPECT_ARCHIVES_MANIFEST_SHA256"
while read -r EXPECT NAME; do
  NAME=$(basename "$NAME")
  case "$NAME" in
    wheelhouse.tar.gz) continue;;  # wheelhouse staged from the deterministic bundle below
    tree-*.tar.gz) ;;
    *) continue;;
  esac
  aws s3 cp "$MG_S3_BUCKET/$MG_R8_PREFIX/$MG_ARCH/archives/$NAME" "$WORK/$NAME" \
    --region "$MG_REGION" --no-progress < /dev/null
  test "$(sha "$WORK/$NAME")" = "$EXPECT"
  tar -xzf "$WORK/$NAME" -C "$TOOLS"
  rm -f "$WORK/$NAME"
done < "$WORK/archives.sha256"
test -x "$TOOLS/python-runtime/bin/python3"
test ! -L "$TOOLS/python-runtime/bin/python3"

echo "== [3/8] wheelhouse + fixture bundles (recipe step 3)"
aws s3 cp "$MG_S3_BUCKET/$MG_FLEET_PREFIX/$MG_ARCH/wheelhouse-bundle.tar" "$WHEELHOUSE/bundle.tar" --region "$MG_REGION" --no-progress
test "$(sha "$WHEELHOUSE/bundle.tar")" = "$MG_EXPECT_WHEELHOUSE_SHA256"
mkdir -p "$WHEELHOUSE/tree"
tar -xf "$WHEELHOUSE/bundle.tar" -C "$WHEELHOUSE/tree"
aws s3 cp "$MG_S3_BUCKET/$MG_FLEET_PREFIX/common/fixture-bundle.tar" "$FIXTURES/bundle.tar" --region "$MG_REGION" --no-progress
test "$(sha "$FIXTURES/bundle.tar")" = "$MG_EXPECT_FIXTURE_SHA256"
mkdir -p "$FIXTURES/tree"
tar -xf "$FIXTURES/bundle.tar" -C "$FIXTURES/tree"

echo "== [3b/8] runtime-base OCI archive for the paired OCI target (recipe input)"
RUNTIME_BASES="$PHASE3/runtime-bases"
mkdir -p "$RUNTIME_BASES"
aws s3 cp "$MG_S3_BUCKET/$MG_R8_PREFIX/$MG_ARCH/runtime-base.oci.tar" \
  "$RUNTIME_BASES/oci-linux-$MG_ARCH.oci.tar" --region "$MG_REGION" --no-progress
test "$(sha "$RUNTIME_BASES/oci-linux-$MG_ARCH.oci.tar")" = "$MG_EXPECT_RUNTIME_BASE_SHA256"

echo "== [4/8] dependency-bundle archives, one directory per lock name (recipe step 3)"
for NAME_SHA in ${MG_DEP_BUNDLES//,/ }; do
  NAME="${NAME_SHA%%=*}"; EXPECT="${NAME_SHA##*=}"
  mkdir -p "$DEPS/$NAME"
  aws s3 cp "$MG_S3_BUCKET/$MG_FLEET_PREFIX/common/dependency-bundles/$NAME.bundle.tar" \
    "$DEPS/$NAME/bundle.tar" --region "$MG_REGION" --no-progress
  test "$(sha "$DEPS/$NAME/bundle.tar")" = "$EXPECT"
done

echo "== [5/8] ownership + nonwritable custody (recipe step 4)"
chown -R 0:0 "$PHASE3"
chmod -R a-w "$TOOLS" "$WHEELHOUSE" "$FIXTURES" "$DEPS" "$PHASE3/runtime-bases"
chmod 0755 "$PHASE3" "$INPUTS"

echo "== [6/8] carrier checkout + /etc materials (recipe steps 5-6)"
aws s3 cp "$MG_S3_BUCKET/$MG_FLEET_PREFIX/common/repo-stage.tar.gz" "$WORK/repo-stage.tar.gz" --region "$MG_REGION" --no-progress
mkdir -p "$WORKROOT/stage"
tar -xzf "$WORK/repo-stage.tar.gz" -C "$WORKROOT/stage"
SRC="$WORKROOT/stage/repo"
find "$WORKROOT/stage" -name '._*' -delete
chown -R "$RUNNER_USER:$RUNNER_USER" "$WORKROOT/stage"
su -l "$RUNNER_USER" -c "git -C '$SRC' remote set-url origin https://github.com/Yossi-Cohen19/MetricGuard.git"
su -l "$RUNNER_USER" -c "git -C '$SRC' checkout -f --quiet '$MG_CARRIER_SHA'"
test "$(su -l "$RUNNER_USER" -c "git -C '$SRC' rev-parse HEAD")" = "$MG_CARRIER_SHA"
test -z "$(su -l "$RUNNER_USER" -c "git -C '$SRC' status --porcelain=v1 --untracked-files=all")"
install -o root -g root -m 0644 "$SRC/factory/runner-fleet/egress-policy.json" "$ETCDIR/egress-policy.json"
test "$(sha "$ETCDIR/egress-policy.json")" = "$MG_EXPECT_EGRESS_SHA256"
if [ "$MG_REPLICA" = "control" ]; then
  aws s3 cp "$MG_S3_BUCKET/$MG_FLEET_PREFIX/inputs/runner-attestation-linux-$MG_ARCH-control.json" \
    "$WORK/runner-attestation.json" --region "$MG_REGION"
  install -o root -g root -m 0644 "$WORK/runner-attestation.json" "$ETCDIR/runner-attestation.json"
else
  install -o root -g root -m 0644 \
    "$SRC/factory/runner-fleet/attestations/runner-attestation-linux-$MG_ARCH-$MG_REPLICA.json" \
    "$ETCDIR/runner-attestation.json"
fi
test "$(sha "$ETCDIR/runner-attestation.json")" = "$MG_EXPECT_ATTESTATION_SHA256"

# Dependency-egress denial (recipe step 5). The egress contract's operative
# enforcement is tool-level (PIP_NO_INDEX / GOPROXY=off / offline feeds) and
# the machinery's verified-prestaged-inputs design; this host layer
# null-routes the public dependency registries so no build tool can reach
# them even misconfigured. GitHub + S3 stay reachable — the runner cannot
# receive jobs or upload artifacts otherwise.
for HOST in pypi.org files.pythonhosted.org registry.npmjs.org proxy.golang.org \
  sum.golang.org repo.maven.apache.org repo1.maven.org api.nuget.org \
  registry-1.docker.io auth.docker.io production.cloudflare.docker.com \
  index.docker.io quay.io mcr.microsoft.com dl.google.com crates.io \
  static.crates.io rubygems.org; do
  echo "0.0.0.0 $HOST" >> /etc/hosts
done

echo "== [7/8] operator inputs (factory-gate JWT + CA bundle + rulepack public key)"
aws s3 cp "$MG_S3_BUCKET/$MG_FLEET_PREFIX/common/factory-gate-license.jwt" "$INPUTS/factory-gate-license.jwt" --region "$MG_REGION"
test "$(sha "$INPUTS/factory-gate-license.jwt")" = \
  "eb004287d5a678bd5938190a43c838fbc9e29b9e378c57ab5af6c53131a32655"
aws s3 cp "$MG_S3_BUCKET/$MG_FLEET_PREFIX/common/rulepack-public.key" "$INPUTS/rulepack-public.key" --region "$MG_REGION"
test "$(sha "$INPUTS/rulepack-public.key")" = \
  "148226058fb24d2249dc9c95655ad8d9a11e288cd42abdfd16c87ed841b7bae9"
cp /etc/pki/tls/certs/ca-bundle.crt "$INPUTS/ca-bundle.pem"
chown "$RUNNER_USER:$RUNNER_USER" "$INPUTS"/factory-gate-license.jwt "$INPUTS"/rulepack-public.key "$INPUTS"/ca-bundle.pem
chmod 0600 "$INPUTS"/factory-gate-license.jwt "$INPUTS"/rulepack-public.key "$INPUTS"/ca-bundle.pem

echo "== [8/8] re-measure every staged tree against the attestation (recipe step 8)"
BOOTSTRAP="$TOOLS/python-runtime/bin/python3"
MEASURE_OUT="$WORK/stage-measurement.json"
"$BOOTSTRAP" - "$SRC" "$ETCDIR/runner-attestation.json" "$MEASURE_OUT" <<'PY'
import json, pathlib, sys
src, attestation_path, out = sys.argv[1:4]
sys.path.insert(0, str(pathlib.Path(src, "scripts", "factory")))
import offline_dependency_bundle as odb

attestation = json.loads(pathlib.Path(attestation_path).read_text())
tools = pathlib.Path("/opt/metricguard/phase3/toolchains")
failures = []
report = {"record": "RUNNER_STAGE_MEASUREMENT", "trees": {}}

def check(name, root, expected):
    tree = odb.compute_tree_identity(root, require_nonwritable=True, expected_owner_uid=0)
    actual = {
        "tree_sha256": tree.tree_sha256,
        "tree_file_count": tree.tree_file_count,
        "tree_size": tree.tree_size,
    }
    wanted = {k: expected[k] for k in actual}
    report["trees"][name] = {"actual": actual, "expected": wanted}
    if actual != wanted:
        failures.append(name)

for identity in attestation["toolchain_trees"]:
    check(identity["name"], tools / identity["name"], identity)
check("wheelhouse", pathlib.Path("/opt/metricguard/phase3/wheelhouse/tree"), attestation["wheelhouse"])
check("fixture-repositories", pathlib.Path("/opt/metricguard/phase3/fixtures/tree"), attestation["fixture_bundle"])
report["failures"] = failures
pathlib.Path(out).write_text(json.dumps(report, indent=1, sort_keys=True))
if failures:
    raise SystemExit(f"tree re-measure mismatches: {failures}")
print(f"re-measure OK: {len(report['trees'])} trees byte-identical to the attestation")
PY
aws s3 cp "$MEASURE_OUT" "$EVIDENCE_PREFIX/stage-measurement.json" --region "$MG_REGION"

if [ "$MG_RUN_F0_PROOF" = "1" ]; then
  echo "== Blocker-2 staging proof: uncounted F0 dress rehearsal + in-run fixture gate"
  PROOF_SCRIPT="$WORKROOT/f0-proof.sh"
  cat > "$PROOF_SCRIPT" <<PROOF
#!/bin/bash
set -euo pipefail
export PYTHONHASHSEED=0 PYTHONDONTWRITEBYTECODE=1 TZ=UTC LC_ALL=C LANG=C
export PIP_NO_INDEX=1 MG_PHASE3_NETWORK_ISOLATED=1
export SOURCE_DATE_EPOCH=$MG_SOURCE_DATE_EPOCH
export PIP_FIND_LINKS=$WHEELHOUSE/tree
export PHASE3_TOOL_ROOT=$TOOLS
export PHASE3_FIXTURE_REPO_ROOT=$FIXTURES/tree
export PHASE3_CA_BUNDLE=$INPUTS/ca-bundle.pem
export PHASE3_F0_LICENSE_JWT=$INPUTS/factory-gate-license.jwt
cd "$SRC"
LOCK_PATH="$SRC/Reports/audits/pre_launch_final/factory/ARTIFACT_INPUT_LOCK.json"
TARGET=\$1
BOOTSTRAP="$BOOTSTRAP"
TEMP="$WORKROOT/stage-temp"
mkdir -p "\$TEMP"

echo "-- lock preflight (inspect)"
"\$BOOTSTRAP" scripts/factory/phase3_candidate_build.py \\
  --repo-root "$SRC" --lock "\$LOCK_PATH" \\
  --expected-lock-file-sha256 "$MG_LOCK_FILE_SHA256" \\
  --expected-lock-payload-sha256 "$MG_LOCK_PAYLOAD_SHA256" \\
  --source-date-epoch "$MG_SOURCE_DATE_EPOCH" \\
  inspect > "\$TEMP/lock-info.json"

echo "-- bootstrap python per-RID pin check (mirrors the workflow's gate)"
EXPECTED_BP=\$(jq -er --arg target "\$TARGET" '
  . as \$root
  | ([\$root.targets[] | select(.name == \$target)] | .[0]) as \$t
  | (\$root.toolchains[] | select(.name == "python-runtime").binaries) as \$bins
  | \$bins[\$t.identity.rid].sha256' "\$LOCK_PATH")
test "\$(sha256sum "\$BOOTSTRAP" | cut -d' ' -f1)" = "\$EXPECTED_BP"

echo "-- materialize offline inputs (exercises the per-lock-name archive fix)"
OFFLINE="\$TEMP/offline-inputs"
rm -rf "\$OFFLINE"
"\$BOOTSTRAP" scripts/factory/phase3_candidate_build.py \\
  --repo-root "$SRC" --lock "\$LOCK_PATH" \\
  --expected-lock-file-sha256 "$MG_LOCK_FILE_SHA256" \\
  --expected-lock-payload-sha256 "$MG_LOCK_PAYLOAD_SHA256" \\
  --source-date-epoch "$MG_SOURCE_DATE_EPOCH" \\
  materialize-offline-inputs --target "\$TARGET" --replica "$MG_REPLICA" \\
  --builder-id "$MG_BUILDER_ID" --output-dir "\$OFFLINE"

echo "-- native helpers (go_ssa + csharp_ssa)"
TOOL_ARGS=()
while IFS= read -r BINDING; do TOOL_ARGS+=(--tool "\$BINDING"); done < <(
  "\$BOOTSTRAP" - "\$TEMP/lock-info.json" "\$TARGET" <<'PYEOF'
import json, sys
info = json.load(open(sys.argv[1]))
for name, path in info["target_tool_executables"][sys.argv[2]].items():
    print(f"{name}={path}")
PYEOF
)
ENGINE_BUILD_ID=\$(jq -er '.engine_build_id' "\$TEMP/lock-info.json")
COMPILE_POLICY=\$(jq -er '.compile_policy_path' "\$TEMP/lock-info.json")
HELPERS="\$TEMP/helpers"
for HELPER in go_ssa csharp_ssa; do
  "\$BOOTSTRAP" scripts/factory/phase3_candidate_build.py \\
    --repo-root "$SRC" --lock "\$LOCK_PATH" \\
    --expected-lock-file-sha256 "$MG_LOCK_FILE_SHA256" \\
    --expected-lock-payload-sha256 "$MG_LOCK_PAYLOAD_SHA256" \\
    --source-date-epoch "$MG_SOURCE_DATE_EPOCH" \\
    execute-helper --target "\$TARGET" --replica "$MG_REPLICA" \\
    --helper "\$HELPER" --invocation-id "stage-proof-$MG_ARCH-$MG_REPLICA" \\
    --build-id "\$ENGINE_BUILD_ID" "\${TOOL_ARGS[@]}" \\
    --offline-inputs-dir "\$OFFLINE" \\
    --output-dir "\$HELPERS/\$HELPER"
done
GO_SSA="\$HELPERS/go_ssa/mg-go-ssa"
CS_SSA="\$HELPERS/csharp_ssa/mg-cs-ssa"

echo "-- F0 runtime projection from the verified lock"
RUNTIME=\$(jq -er --arg target "\$TARGET" '.target_f0_runtime_inputs[\$target]' "\$TEMP/lock-info.json")
GO_EXE=\$(jq -er '.go_executable_path' <<<"\$RUNTIME")
GO_SHA=\$(jq -er '.go_executable_sha256' <<<"\$RUNTIME")
GO_VERSION=\$(jq -er '.go_version' <<<"\$RUNTIME")
GO_CACHE_REL=\$(jq -er '.go_mod_cache_relative_path' <<<"\$RUNTIME")
GO_CACHE_SHA=\$(jq -er '.go_mod_cache_tree_sha256' <<<"\$RUNTIME")
PY_VERSION=\$(jq -er '.python_version' <<<"\$RUNTIME")
NATIVE_TARGET=\$(jq -er '.native_target' <<<"\$RUNTIME")
GO_CACHE="\$OFFLINE/\$GO_CACHE_REL"
test -d "\$GO_CACHE"

echo "-- uncounted F0 dress rehearsal (no obfkey, no counted identity)"
F0_ROOT="\$TEMP/f0"
rm -rf "\$F0_ROOT"
mkdir -p "\$F0_ROOT"
git worktree add --detach "\$F0_ROOT/source" "$MG_FREEZE_SHA"
FIXTURE_PARTS=(
  "\$BOOTSTRAP" "$SRC/scripts/factory/f0_fixture_gate.py"
  --worktree .
  --fixture-repo-root "\$PHASE3_FIXTURE_REPO_ROOT"
  --fixture-manifest "$SRC/factory/f0-fixture-repos.json"
  --python-executable "\$BOOTSTRAP"
  --expect-python-version "\$PY_VERSION"
  --native-target "\$NATIVE_TARGET"
  --go-executable "\$GO_EXE"
  --expect-go-executable-sha256 "\$GO_SHA"
  --expect-go-version "\$GO_VERSION"
  --go-ssa-binary "\$GO_SSA"
  --expect-go-ssa-sha256 "\$(sha256sum "\$GO_SSA" | cut -d' ' -f1)"
  --go-mod-cache "\$GO_CACHE"
  --expect-go-mod-cache-tree-sha256 "\$GO_CACHE_SHA"
  --cs-ssa-binary "\$CS_SSA"
  --expect-cs-ssa-sha256 "\$(sha256sum "\$CS_SSA" | cut -d' ' -f1)"
  --ca-bundle "\$PHASE3_CA_BUNDLE"
  --license-jwt-file "\$PHASE3_F0_LICENSE_JWT"
  --evidence-dir "\$F0_ROOT/evidence/fixture-gate"
)
printf -v FIXTURE_COMMAND '%q ' "\${FIXTURE_PARTS[@]}"
FIXTURE_COMMAND="\${FIXTURE_COMMAND% }"
"\$BOOTSTRAP" "$SRC/scripts/factory/f0_counted_run.py" \\
  --sha "$MG_FREEZE_SHA" \\
  --worktree "\$F0_ROOT/source" \\
  --workdir "\$F0_ROOT/work" \\
  --evidence-dir "\$F0_ROOT/evidence" \\
  --jobs 10 \\
  --interpreter "3.11=$TOOLS/python-3.11/bin/python3" \\
  --interpreter "3.12=$TOOLS/python-3.12/bin/python3" \\
  --interpreter "3.13=$TOOLS/python-3.13/bin/python3" \\
  --breakpoints-python "\$BOOTSTRAP" \\
  --compile-policy "$SRC/\$COMPILE_POLICY" \\
  --fixture-scan-cmd "\$FIXTURE_COMMAND"
echo "F0_STAGING_PROOF_RC0"
PROOF
  chown "$RUNNER_USER:$RUNNER_USER" "$PROOF_SCRIPT"
  chmod 0755 "$PROOF_SCRIPT"
  case "$MG_ARCH" in
    amd64) PROOF_TARGET=wheel-manylinux_2_28_x86_64;;
    arm64) PROOF_TARGET=wheel-manylinux_2_28_aarch64;;
  esac
  su -l "$RUNNER_USER" -c "bash $PROOF_SCRIPT $PROOF_TARGET" || fail "staging-proof F0/fixture gate failed"
  aws s3 cp "$WORKROOT/stage-temp/f0/evidence/F0_COUNTED_REPORT.json" \
    "$EVIDENCE_PREFIX/F0_STAGING_PROOF_REPORT.json" --region "$MG_REGION" || true
  aws s3 sync "$WORKROOT/stage-temp/f0/evidence/fixture-gate" \
    "$EVIDENCE_PREFIX/fixture-gate/" --region "$MG_REGION" || true
fi

echo "== staged OK — waiting for the operator's registration token"
aws s3 cp "$LOG" "$EVIDENCE_PREFIX/_STAGED_OK" --region "$MG_REGION"

TOKEN_KEY="$MG_S3_BUCKET/$MG_FLEET_PREFIX/inputs/runner-token-$MG_ARCH-$MG_REPLICA"
TOKEN=""
for _ in $(seq 1 360); do
  if aws s3 cp "$TOKEN_KEY" "$WORK/runner-token" --region "$MG_REGION" >/dev/null 2>&1; then
    TOKEN=$(tr -d '[:space:]' < "$WORK/runner-token")
    rm -f "$WORK/runner-token"
    break
  fi
  sleep 15
done
[ -n "$TOKEN" ] || fail "no registration token arrived within 90 minutes"

echo "== registering GitHub Actions runner $MG_BUILDER_ID"
case "$MG_ARCH" in
  amd64) RUNNER_ARCH=x64;;
  arm64) RUNNER_ARCH=arm64;;
esac
RUNNER_JSON=$(curl -fsSL https://api.github.com/repos/actions/runner/releases/latest)
RUNNER_VERSION=$(echo "$RUNNER_JSON" | jq -er '.tag_name' | sed 's/^v//')
RUNNER_TGZ="actions-runner-linux-$RUNNER_ARCH-$RUNNER_VERSION.tar.gz"
mkdir -p /opt/actions-runner
curl -fsSL -o "/opt/actions-runner/$RUNNER_TGZ" \
  "https://github.com/actions/runner/releases/download/v$RUNNER_VERSION/$RUNNER_TGZ"
echo "runner agent: $RUNNER_VERSION sha256=$(sha "/opt/actions-runner/$RUNNER_TGZ")"
tar -xzf "/opt/actions-runner/$RUNNER_TGZ" -C /opt/actions-runner
rm -f "/opt/actions-runner/$RUNNER_TGZ"
chown -R "$RUNNER_USER:$RUNNER_USER" /opt/actions-runner
if [ "$MG_REPLICA" = "control" ]; then
  RUNNER_LABELS=phase3-candidate,phase3-clean,phase3-control
else
  RUNNER_LABELS=phase3-candidate,phase3-clean,phase3-dependency-egress-denied,replica-$MG_REPLICA
fi
su -l "$RUNNER_USER" -c "cd /opt/actions-runner && ./config.sh --unattended \
  --url https://github.com/Yossi-Cohen19/MetricGuard \
  --token '$TOKEN' \
  --name '$MG_BUILDER_ID' \
  --labels $RUNNER_LABELS \
  --work _work --replace"
(cd /opt/actions-runner && ./svc.sh install "$RUNNER_USER" && ./svc.sh start)
aws s3 rm "$TOKEN_KEY" --region "$MG_REGION" || true
aws s3 cp "$LOG" "$EVIDENCE_PREFIX/_REGISTERED" --region "$MG_REGION"
echo "== runner staged + registered: $MG_BUILDER_ID"
