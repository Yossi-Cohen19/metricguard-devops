#!/usr/bin/env bash
# ────────────────────────────────────────────────────────────────────────────
# MetricGuard Phase 3 — EC2 BUILD-LANE launcher (Linux release artifacts from
# a pinned engine SHA).
#
#   bash scripts/ec2/open_ec2_phase3_build.sh <round-tag> <engine-sha> <arch>
#
#     <round-tag>   fresh S3 round prefix (MANDATORY — no silent default;
#                   lesson from open_ec2_active_findings_scan.sh:56-68)
#     <engine-sha>  full 40-hex commit to BUILD (normally the locked
#                   LOCKED_ENGINE_SHA 9a9da1965...)
#     <arch>        amd64 | arm64 | both
#
#   Required env:
#     MG_TOOLING_SHA   full 40-hex commit that CONTAINS the build harness
#                      (scripts/factory/f0_counted_run.py + factory/ pins).
#                      The locked engine SHA predates the factory tooling
#                      (verified: `git ls-tree 9a9da1965 scripts/factory/` is
#                      empty), so engine source and build tooling pin
#                      SEPARATELY. Both SHAs must be pushed to origin.
#
#   Optional env:
#     MG_INSTANCE_TYPE_AMD64 (default c7i.8xlarge — 32 vCPU / 64 GiB)
#     MG_INSTANCE_TYPE_ARM64 (default c7g.8xlarge — 32 vCPU / 64 GiB Graviton3)
#     MG_BUILD_JOBS          (default 10 — clang TU peaks 4.5-5.8 GB per
#                             f0_counted_run.py:63-65; 10 × ~6 GB fits 64 GiB)
#     MG_MODULE_TIMEOUT_MIN  (default 180 — cli.py alone was 53.6 min on M4)
#     MG_INSTANCE_MAX_MINUTES(default 360 — boot-armed hard watchdog, pattern
#                             open_ec2_active_findings_scan.sh:92-99)
#     MG_EXPECT_FILE_COUNT   (default 150 — locked compile surface)
#     MG_F0_EXTRA_ARGS       extra f0_counted_run.py args (e.g. "--extra-cflag -O1")
#     MG_ALLOW_VULN=1        bypass the NU19xx / vulnerable-package gate (F32 §1
#                             says ESCALATE — use only on explicit Yossi ruling)
#     MG_BUILD_OCI=1         record the OCI stub (assembly itself is F4/F7 scope)
#     MG_SPOT_ONLY=1         disable the on-demand fallback
#     MG_VALIDATE_USER_DATA_ONLY=1  render + byte-check user-data, no AWS calls
#     MG_SKIP_PUSH_CHECK=1   skip the origin-reachability check on both SHAs
#
# What each instance builds (see scripts/ec2/phase3_build_remote.sh header):
#   1. FULL-surface Cython abi3 COMPONENT SET (.abi3.so tree + data overlay;
#      Py_LIMITED_API=0x030B0000, Cython 3.1.8) via scripts/factory/
#      f0_counted_run.py. NOT a finished wheel — pyproject.toml has no
#      compiled-wheel packaging path (that is F4 work).
#   2. mg-cs-ssa dotnet publish for the native RID, csproj defaults only
#      (F32_REMEDIATION_PLAN.md §3/§6), + NU1903 proof logs.
#   3. OCI: gated stub only.
#
# Patterns reused from scripts/ec2/open_ec2_active_findings_scan.sh:
#   - AMI lookup: newest amazon-owned al2023 per arch (lines 946-951)
#   - no-ingress SG + metricguard-benchmark-role instance profile
#     (S3FullAccess + SecretsManagerReadWrite; lines 961-1008)
#   - fresh-S3-prefix preflight via list-objects-v2 (lines 1035-1055)
#   - _LAUNCH marker before run-instances (lines 1462-1467)
#   - spot one-time market options + IMDSv2 + gp3 encrypted volume +
#     --instance-initiated-shutdown-behavior terminate (lines 1481-1495)
#   - boot-armed hard-deadline watchdog (lines 92-99, 1230)
#   - user-data 16 KiB byte-check + validate-only mode (lines 115-122,
#     1442-1450) — kept tiny here by shipping the real build script via S3
#   - cost print + sidecar file + monitor/terminate hints (lines 1529-1585)
# Spot-vs-on-demand economics per open_ec2_for_traps.sh:9-11; this launcher
# adds an explicit on-demand fallback (canary lesson: us-east-1a spot
# capacity, open_ec2_m1_ts_canary.sh:25).
#
# AWS spot quota releases ~3 min after a termination — wait 3 minutes before
# relaunching (CLAUDE.md EC2 discipline; verify via CloudWatch
# AWS/Usage ResourceCount{Class=Standard/Spot}).
# ────────────────────────────────────────────────────────────────────────────
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
REMOTE_SRC="${REPO_ROOT}/scripts/ec2/phase3_build_remote.sh"

# ── Args ───────────────────────────────────────────────────────────────────
if [ "$#" -ne 3 ]; then
  echo "Usage: MG_TOOLING_SHA=<sha> bash $0 <round-tag> <engine-sha> <amd64|arm64|both>" >&2
  exit 2
fi
ROUND="$1"
ENGINE_SHA_RAW="$2"
ARCH_ARG="$3"

if ! [[ "${ROUND}" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]]; then
  echo "ERROR: round tag contains unsupported characters." >&2
  exit 2
fi
if ! [[ "${ENGINE_SHA_RAW}" =~ ^[0-9a-fA-F]{40}$ ]]; then
  echo "ERROR: <engine-sha> must be a full 40-hex commit SHA." >&2
  exit 2
fi
ENGINE_SHA="$(printf '%s' "${ENGINE_SHA_RAW}" | tr 'A-F' 'a-f')"

case "${ARCH_ARG}" in
  amd64) ARCHES=(amd64) ;;
  arm64) ARCHES=(arm64) ;;
  both)  ARCHES=(amd64 arm64) ;;
  *) echo "ERROR: arch must be amd64 | arm64 | both." >&2; exit 2 ;;
esac

TOOLING_SHA_RAW="${MG_TOOLING_SHA:-}"
if ! [[ "${TOOLING_SHA_RAW}" =~ ^[0-9a-fA-F]{40}$ ]]; then
  echo "ERROR: MG_TOOLING_SHA must be a full 40-hex commit SHA (the commit" >&2
  echo "       carrying scripts/factory/f0_counted_run.py — the engine lock" >&2
  echo "       SHA predates the factory tooling)." >&2
  exit 2
fi
TOOLING_SHA="$(printf '%s' "${TOOLING_SHA_RAW}" | tr 'A-F' 'a-f')"

# ── Config ─────────────────────────────────────────────────────────────────
REGION="us-east-1"
KEY_NAME="metricguard-benchmark"
SUBNET_ID="subnet-REDACTED00000001"   # metricguard-staging-public-us-east-1a
S3_BUCKET="s3://metricguard-mega-scans-REDACTED"
S3_BUCKET_NAME="${S3_BUCKET#s3://}"
SECURITY_GROUP_NAME="metricguard-benchmark-no-ingress"
PROFILE_NAME="metricguard-benchmark-role"
DISK_SIZE=200
INSTANCE_TYPE_AMD64="${MG_INSTANCE_TYPE_AMD64:-c7i.8xlarge}"
INSTANCE_TYPE_ARM64="${MG_INSTANCE_TYPE_ARM64:-c7g.8xlarge}"
BUILD_JOBS="${MG_BUILD_JOBS:-10}"
MODULE_TIMEOUT_MIN="${MG_MODULE_TIMEOUT_MIN:-180}"
INSTANCE_MAX_MINUTES="${MG_INSTANCE_MAX_MINUTES:-360}"
EXPECT_FILE_COUNT="${MG_EXPECT_FILE_COUNT:-150}"
F0_EXTRA_ARGS="${MG_F0_EXTRA_ARGS:-}"
ALLOW_VULN="${MG_ALLOW_VULN:-0}"
BUILD_OCI="${MG_BUILD_OCI:-0}"
SPOT_ONLY="${MG_SPOT_ONLY:-0}"
VALIDATE_USER_DATA_ONLY="${MG_VALIDATE_USER_DATA_ONLY:-0}"
USER_DATA_LIMIT_BYTES=16384
USER_DATA_BUDGET_BYTES=6000
ATTEMPT_ID="${MG_BUILD_ATTEMPT_ID:-$(date -u +%Y%m%dT%H%M%SZ)-$$}"

for _num in "$BUILD_JOBS" "$MODULE_TIMEOUT_MIN" "$INSTANCE_MAX_MINUTES" "$EXPECT_FILE_COUNT"; do
  if ! [[ "$_num" =~ ^[1-9][0-9]*$ ]]; then
    echo "ERROR: MG_BUILD_JOBS / MG_MODULE_TIMEOUT_MIN / MG_INSTANCE_MAX_MINUTES / MG_EXPECT_FILE_COUNT must be positive integers." >&2
    exit 2
  fi
done

# ── Local SHA verification (before any AWS spend) ──────────────────────────
[ -f "$REMOTE_SRC" ] || { echo "ERROR: ${REMOTE_SRC} not found." >&2; exit 2; }

git -C "$REPO_ROOT" rev-parse --verify --quiet "${ENGINE_SHA}^{commit}" >/dev/null || {
  echo "ERROR: engine SHA ${ENGINE_SHA} not resolvable locally." >&2; exit 2; }
git -C "$REPO_ROOT" rev-parse --verify --quiet "${TOOLING_SHA}^{commit}" >/dev/null || {
  echo "ERROR: tooling SHA ${TOOLING_SHA} not resolvable locally." >&2; exit 2; }
for _path in scripts/factory/f0_counted_run.py factory/f0-toolchain-requirements.txt; do
  git -C "$REPO_ROOT" cat-file -e "${TOOLING_SHA}:${_path}" 2>/dev/null || {
    echo "ERROR: ${_path} is absent at MG_TOOLING_SHA=${TOOLING_SHA} — pick a" >&2
    echo "       commit that carries the committed build tooling." >&2
    exit 2
  }
done
# The remote build script ships to the instance via S3 (sha256-pinned in the
# user-data + _LAUNCH marker), not via the clone — so an in-tree copy at the
# tooling SHA is provenance hygiene, not a hard requirement.
git -C "$REPO_ROOT" cat-file -e "${TOOLING_SHA}:scripts/ec2/phase3_build_remote.sh" 2>/dev/null || \
  echo "WARN: scripts/ec2/phase3_build_remote.sh is not committed at MG_TOOLING_SHA — the S3-shipped local copy (sha256 recorded in _LAUNCH) is what runs; commit it for clean provenance."
git -C "$REPO_ROOT" cat-file -e "${ENGINE_SHA}:metricguard/scanners/deep_scan/csharp/MgCsSsa.csproj" 2>/dev/null || {
  echo "ERROR: MgCsSsa.csproj absent at engine SHA ${ENGINE_SHA}." >&2; exit 2; }
git -C "$REPO_ROOT" cat-file -e "${ENGINE_SHA}:factory/compile_policy.json" 2>/dev/null || {
  echo "ERROR: factory/compile_policy.json absent at engine SHA ${ENGINE_SHA}." >&2; exit 2; }

# Bind the exact policy blob that the remote F0 runner must consume. The remote
# independently hashes the checked-out file before compiling anything.
if command -v sha256sum >/dev/null 2>&1; then
  COMPILE_POLICY_SHA256=$(git -C "$REPO_ROOT" cat-file blob "${ENGINE_SHA}:factory/compile_policy.json" | sha256sum | awk '{print $1}')
else
  COMPILE_POLICY_SHA256=$(git -C "$REPO_ROOT" cat-file blob "${ENGINE_SHA}:factory/compile_policy.json" | shasum -a 256 | awk '{print $1}')
fi
[[ "$COMPILE_POLICY_SHA256" =~ ^[0-9a-f]{64}$ ]] || {
  echo "ERROR: unable to derive compile-policy SHA-256 at ${ENGINE_SHA}." >&2; exit 2; }

# Both SHAs must be reachable on the remote — the instance clones from GitHub
# (scan-script-pitfalls lesson: commit + push BEFORE any EC2 launch).
if [ "${MG_SKIP_PUSH_CHECK:-0}" != "1" ] && [ "$VALIDATE_USER_DATA_ONLY" != "1" ]; then
  git -C "$REPO_ROOT" fetch --quiet origin || echo "WARN: git fetch origin failed; using cached remote refs."
  for _sha in "$ENGINE_SHA" "$TOOLING_SHA"; do
    if ! git -C "$REPO_ROOT" branch -r --contains "$_sha" 2>/dev/null | grep -q .; then
      echo "ERROR: ${_sha} is not reachable from any remote branch — push first" >&2
      echo "       (or set MG_SKIP_PUSH_CHECK=1 if you know it is on origin)." >&2
      exit 2
    fi
  done
fi

if command -v sha256sum >/dev/null 2>&1; then
  REMOTE_SHA256=$(sha256sum "$REMOTE_SRC" | awk '{print $1}')
else
  REMOTE_SHA256=$(shasum -a 256 "$REMOTE_SRC" | awk '{print $1}')
fi

echo "================================================================"
echo "  Phase 3 BUILD lane — round ${ROUND}"
echo "  Engine SHA : ${ENGINE_SHA}"
echo "  Tooling SHA: ${TOOLING_SHA}"
echo "  Arches     : ${ARCHES[*]}  (amd64=${INSTANCE_TYPE_AMD64}, arm64=${INSTANCE_TYPE_ARM64})"
echo "  S3 output  : ${S3_BUCKET}/${ROUND}/<arch>/"
echo "  Remote script sha256: ${REMOTE_SHA256}"
echo "  Compile policy sha256: ${COMPILE_POLICY_SHA256}"
echo "  Watchdog   : ${INSTANCE_MAX_MINUTES} min hard deadline"
echo "================================================================"

# ── AWS preflight (skipped in validate-only mode; pattern lines 940-1010) ──
# NOTE: no `declare -A` anywhere — macOS /bin/bash is 3.2 (the corpus
# launcher is deliberately bash-3.2 safe, open_ec2_active_findings_scan.sh:750).
AMI_AMD64=""
AMI_ARM64=""
ami_for_arch() {
  case "$1" in
    amd64) printf '%s' "$AMI_AMD64" ;;
    arm64) printf '%s' "$AMI_ARM64" ;;
  esac
}
if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
  AMI_AMD64="validation-only"
  AMI_ARM64="validation-only"
  SG_ID="validation-no-ingress"
  PROFILE_ARN="arn:aws:iam::000000000000:instance-profile/validation-only"
  echo "AWS preflight skipped (MG_VALIDATE_USER_DATA_ONLY=1)."
else
  for _arch in "${ARCHES[@]}"; do
    case "$_arch" in
      amd64) _ami_name="al2023-ami-2023*-x86_64" ;;
      arm64) _ami_name="al2023-ami-2023*-arm64" ;;
    esac
    _ami_id=$(aws ec2 describe-images \
      --region "$REGION" \
      --owners amazon \
      --filters "Name=name,Values=${_ami_name}" "Name=state,Values=available" \
      --query 'Images | sort_by(@, &CreationDate) | [-1].ImageId' \
      --output text)
    case "$_arch" in
      amd64) AMI_AMD64="$_ami_id" ;;
      arm64) AMI_ARM64="$_ami_id" ;;
    esac
    echo "AMI (${_arch}): ${_ami_id}"
  done

  VPC_ID=$(aws ec2 describe-subnets \
    --region "$REGION" \
    --subnet-ids "$SUBNET_ID" \
    --query 'Subnets[0].VpcId' \
    --output text)
  SG_ID=$(aws ec2 describe-security-groups \
    --region "$REGION" \
    --filters "Name=group-name,Values=$SECURITY_GROUP_NAME" "Name=vpc-id,Values=$VPC_ID" \
    --query 'SecurityGroups[0].GroupId' \
    --output text 2>/dev/null)
  if [ "$SG_ID" = "None" ] || [ -z "$SG_ID" ]; then
    echo "Creating no-ingress security group in VPC $VPC_ID..."
    SG_ID=$(aws ec2 create-security-group \
      --group-name "$SECURITY_GROUP_NAME" \
      --description "MetricGuard benchmark egress only - no inbound access" \
      --vpc-id "$VPC_ID" \
      --region "$REGION" \
      --query 'GroupId' --output text)
  fi
  echo "Security Group: $SG_ID"

  PROFILE_ARN=$(aws iam get-instance-profile \
    --instance-profile-name "$PROFILE_NAME" \
    --query 'InstanceProfile.Arn' \
    --output text 2>/dev/null || echo "")
  if [ -z "$PROFILE_ARN" ] || [ "$PROFILE_ARN" = "None" ]; then
    echo "Creating IAM role + instance profile..."
    aws iam create-role --role-name "$PROFILE_NAME" \
      --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"ec2.amazonaws.com"},"Action":"sts:AssumeRole"}]}' \
      > /dev/null 2>&1 || true
    aws iam attach-role-policy --role-name "$PROFILE_NAME" \
      --policy-arn arn:aws:iam::aws:policy/AmazonS3FullAccess 2>/dev/null || true
    aws iam attach-role-policy --role-name "$PROFILE_NAME" \
      --policy-arn arn:aws:iam::aws:policy/SecretsManagerReadWrite 2>/dev/null || true
    aws iam create-instance-profile --instance-profile-name "$PROFILE_NAME" > /dev/null 2>&1 || true
    aws iam add-role-to-instance-profile --instance-profile-name "$PROFILE_NAME" --role-name "$PROFILE_NAME" 2>/dev/null || true
    echo "Waiting 10s for IAM propagation..."
    sleep 10
    PROFILE_ARN=$(aws iam get-instance-profile \
      --instance-profile-name "$PROFILE_NAME" \
      --query 'InstanceProfile.Arn' \
      --output text 2>/dev/null || echo "")
  fi
  [ -n "$PROFILE_ARN" ] && [ "$PROFILE_ARN" != "None" ] || {
    echo "ERROR: instance profile ${PROFILE_NAME} unavailable — the build needs" >&2
    echo "       S3 + SecretsManager (GitHub token) from the instance." >&2
    exit 2
  }
  echo "IAM Profile: $PROFILE_ARN"

  # Fresh round prefix — no overwrites, ever. Recovery = NEW round tag.
  _round_objects=$(aws s3api list-objects-v2 \
    --bucket "$S3_BUCKET_NAME" \
    --prefix "${ROUND}/" \
    --max-keys 1 \
    --query 'KeyCount' \
    --output text \
    --region "$REGION" 2>&1) || {
      echo "ERROR: unable to verify fresh S3 target ${S3_BUCKET}/${ROUND}/: ${_round_objects}" >&2
      exit 2
    }
  if [ "${_round_objects}" != "0" ]; then
    echo "ERROR: round root is not empty: ${S3_BUCKET}/${ROUND}/ — choose a fresh round tag." >&2
    exit 2
  fi

  # Ship the instance-side build script (sha256-pinned in user-data + _LAUNCH).
  aws s3 cp "$REMOTE_SRC" "${S3_BUCKET}/${ROUND}/tooling/phase3_build_remote.sh" --region "$REGION"
fi

# ── Per-arch launch ────────────────────────────────────────────────────────
declare -a INSTANCE_IDS
declare -a INSTANCE_ARCHES
declare -a INSTANCE_MARKETS
declare -a FAILED_ARCHES

for A in "${ARCHES[@]}"; do
  case "$A" in
    amd64) INSTANCE_TYPE="$INSTANCE_TYPE_AMD64" ;;
    arm64) INSTANCE_TYPE="$INSTANCE_TYPE_ARM64" ;;
  esac
  BUILD_PREFIX="${S3_BUCKET}/${ROUND}/${A}"

  # Instance-side vars are \$-escaped; launcher-side expand at render time.
  # Optional launcher vars are default-initialized above — an unset var inside
  # this unquoted heredoc would abort the capture and launch with EMPTY
  # user-data (adversarial-review BLOCKER lesson,
  # open_ec2_active_findings_scan.sh:81-85).
  USER_DATA=$(cat << USERDATA_EOF
#!/bin/bash
exec > /var/log/metricguard-build-${A}.log 2>&1
set -euo pipefail
set -x

BUILD_PREFIX="${BUILD_PREFIX}"
FAILURE_REASON="bootstrap_failure"
build_exit() {
  _rc=\$?
  trap - EXIT
  [ "\$_rc" -ne 0 ] || return 0
  set +e
  # The remote script writes its own richer terminal marker; only cover the
  # window before it takes over.
  if [ ! -f /tmp/mg_marker_written ]; then
    printf 'BUILD_${A}_FAILED reason=%s exit=%s engine=${ENGINE_SHA} tooling=${TOOLING_SHA} attempt=${ATTEMPT_ID}\n' \
      "\$FAILURE_REASON" "\$_rc" > /tmp/mg_build_failed
    aws s3 cp /tmp/mg_build_failed "\${BUILD_PREFIX}/_FAILED" --region ${REGION} || true
    aws s3 cp /var/log/metricguard-build-${A}.log "\${BUILD_PREFIX}/build-${A}.log" --region ${REGION} || true
  fi
  shutdown -h now || true
}
trap build_exit EXIT

# Boot-armed hard-deadline watchdog — the ONLY guaranteed terminate path if
# anything wedges (open_ec2_active_findings_scan.sh:92-99, 1230).
( sleep $(( INSTANCE_MAX_MINUTES * 60 )); printf 'BUILD_${A}_FAILED reason=watchdog_timeout exit=124 engine=${ENGINE_SHA} tooling=${TOOLING_SHA} attempt=${ATTEMPT_ID}\n' > /tmp/mg_build_failed; aws s3 sync /opt/build_out "\${BUILD_PREFIX}/" --region ${REGION} || true; aws s3 cp /tmp/mg_build_failed "\${BUILD_PREFIX}/_FAILED" --region ${REGION} || true; aws s3 cp /var/log/metricguard-build-${A}.log "\${BUILD_PREFIX}/build-${A}.log" --region ${REGION} || true; /sbin/shutdown -h now || true; sleep 120; halt -f ) &
echo \$! > /opt/mg_watchdog_pid

cat > /opt/mg_build_env << ENV_EOF
MG_ROUND=${ROUND}
MG_ARCH=${A}
MG_ENGINE_SHA=${ENGINE_SHA}
MG_TOOLING_SHA=${TOOLING_SHA}
MG_S3_BUCKET=${S3_BUCKET}
MG_REGION=${REGION}
MG_ATTEMPT_ID=${ATTEMPT_ID}
MG_BUILD_JOBS=${BUILD_JOBS}
MG_MODULE_TIMEOUT_MIN=${MODULE_TIMEOUT_MIN}
MG_EXPECT_FILE_COUNT=${EXPECT_FILE_COUNT}
MG_COMPILE_POLICY_SHA256=${COMPILE_POLICY_SHA256}
MG_F0_EXTRA_ARGS="${F0_EXTRA_ARGS}"
MG_ALLOW_VULN=${ALLOW_VULN}
MG_BUILD_OCI=${BUILD_OCI}
ENV_EOF

FAILURE_REASON="tooling_fetch_failure"
aws s3 cp "${S3_BUCKET}/${ROUND}/tooling/phase3_build_remote.sh" /opt/phase3_build_remote.sh --region ${REGION}
echo "${REMOTE_SHA256}  /opt/phase3_build_remote.sh" | sha256sum -c -
FAILURE_REASON="remote_build_failure"
bash /opt/phase3_build_remote.sh
USERDATA_EOF
)

  USER_DATA_BYTES=$(printf '%s' "$USER_DATA" | LC_ALL=C wc -c | tr -d '[:space:]')
  echo "  [${A}] User data: ${USER_DATA_BYTES}/${USER_DATA_LIMIT_BYTES} bytes (budget ${USER_DATA_BUDGET_BYTES})"
  if [ -n "${MG_DUMP_USER_DATA_DIR:-}" ]; then
    mkdir -p "${MG_DUMP_USER_DATA_DIR}"
    printf '%s\n' "$USER_DATA" > "${MG_DUMP_USER_DATA_DIR}/user_data_${A}.sh"
    echo "  [${A}] rendered payload → ${MG_DUMP_USER_DATA_DIR}/user_data_${A}.sh"
  fi
  if [ "$USER_DATA_BYTES" -gt "$USER_DATA_BUDGET_BYTES" ]; then
    echo "ERROR: ${A} user data exceeds its ${USER_DATA_BUDGET_BYTES}-byte budget" >&2
    exit 2
  fi
  if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
    continue
  fi

  printf 'LAUNCH round=%s arch=%s engine=%s tooling=%s remote_sha256=%s attempt=%s\n' \
    "$ROUND" "$A" "$ENGINE_SHA" "$TOOLING_SHA" "$REMOTE_SHA256" "$ATTEMPT_ID" \
    | aws s3 cp - "${BUILD_PREFIX}/_LAUNCH" --region "$REGION" >/dev/null || {
      echo "ERROR: failed to publish ${BUILD_PREFIX}/_LAUNCH; ${A} not launched." >&2
      exit 2
    }

  _tags="ResourceType=instance,Tags=[{Key=Name,Value=metricguard-${ROUND}-build-${A}},{Key=Round,Value=${ROUND}},{Key=Arch,Value=${A}},{Key=EngineSha,Value=${ENGINE_SHA}},{Key=Attempt,Value=${ATTEMPT_ID}},{Key=Wave,Value=phase3-build}]"
  _bdm="[{\"DeviceName\":\"/dev/xvda\",\"Ebs\":{\"VolumeSize\":${DISK_SIZE},\"VolumeType\":\"gp3\",\"Iops\":6000,\"Throughput\":400,\"Encrypted\":true}}]"

  # Spot first (one-time), on-demand fallback unless MG_SPOT_ONLY=1.
  MARKET="spot"
  AMI_ID="$(ami_for_arch "$A")"
  INSTANCE_ID=$(aws ec2 run-instances \
    --region "$REGION" \
    --image-id "$AMI_ID" \
    --instance-type "$INSTANCE_TYPE" \
    --instance-market-options '{"MarketType":"spot","SpotOptions":{"SpotInstanceType":"one-time"}}' \
    --key-name "$KEY_NAME" \
    --security-group-ids "$SG_ID" \
    --subnet-id "$SUBNET_ID" \
    --associate-public-ip-address \
    --iam-instance-profile "Arn=$PROFILE_ARN" \
    --block-device-mappings "$_bdm" \
    --metadata-options "HttpTokens=required,HttpEndpoint=enabled,HttpPutResponseHopLimit=2" \
    --user-data "$USER_DATA" \
    --instance-initiated-shutdown-behavior terminate \
    --tag-specifications "$_tags" \
    --query 'Instances[0].InstanceId' \
    --output text 2>&1) || true

  if ! echo "$INSTANCE_ID" | grep -q "^i-"; then
    echo "  [${A}] spot launch failed: ${INSTANCE_ID}"
    if [ "$SPOT_ONLY" = "1" ]; then
      echo "  [${A}] MG_SPOT_ONLY=1 — not falling back to on-demand."
      FAILED_ARCHES+=("$A")
      continue
    fi
    echo "  [${A}] falling back to ON-DEMAND ${INSTANCE_TYPE}..."
    MARKET="on-demand"
    INSTANCE_ID=$(aws ec2 run-instances \
      --region "$REGION" \
      --image-id "$AMI_ID" \
      --instance-type "$INSTANCE_TYPE" \
      --key-name "$KEY_NAME" \
      --security-group-ids "$SG_ID" \
      --subnet-id "$SUBNET_ID" \
      --associate-public-ip-address \
      --iam-instance-profile "Arn=$PROFILE_ARN" \
      --block-device-mappings "$_bdm" \
      --metadata-options "HttpTokens=required,HttpEndpoint=enabled,HttpPutResponseHopLimit=2" \
      --user-data "$USER_DATA" \
      --instance-initiated-shutdown-behavior terminate \
      --tag-specifications "$_tags" \
      --query 'Instances[0].InstanceId' \
      --output text 2>&1) || true
  fi

  if echo "$INSTANCE_ID" | grep -q "^i-"; then
    INSTANCE_IDS+=("$INSTANCE_ID")
    INSTANCE_ARCHES+=("$A")
    INSTANCE_MARKETS+=("$MARKET")
    echo "  [${A}] launched: ${INSTANCE_ID} (${MARKET})"
  else
    echo "  [${A}] FAILED: ${INSTANCE_ID}"
    printf 'BUILD_%s_FAILED reason=instance_launch_failed exit=2 engine=%s tooling=%s attempt=%s\n' \
      "$A" "$ENGINE_SHA" "$TOOLING_SHA" "$ATTEMPT_ID" \
      | aws s3 cp - "${BUILD_PREFIX}/_FAILED" --region "$REGION" >/dev/null || \
        echo "ERROR: also failed to publish ${BUILD_PREFIX}/_FAILED" >&2
    FAILED_ARCHES+=("$A")
  fi

  sleep 2  # stagger
done

if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
  echo "All Phase 3 build user-data payloads fit their ${USER_DATA_BUDGET_BYTES}-byte budget."
  exit 0
fi

# ── Summary / monitoring hints ─────────────────────────────────────────────
LAUNCHED=${#INSTANCE_IDS[@]}
echo ""
echo "Waiting 15s for public IPs..."
sleep 15

mkdir -p "${HOME}/.metricguard"
{
  echo "ROUND=${ROUND}"
  echo "REGION=${REGION}"
  echo "KEY_NAME=${KEY_NAME}"
  echo "ARCHES=\"${INSTANCE_ARCHES[*]:-}\""
  echo "INSTANCE_IDS=\"${INSTANCE_IDS[*]:-}\""
} > "${HOME}/.metricguard/current_build"
echo "Wrote ${HOME}/.metricguard/current_build"

echo ""
echo "================================================================"
echo "  Phase 3 BUILD ${ROUND} — ${LAUNCHED}/${#ARCHES[@]} instance(s) launched"
echo "  Engine ${ENGINE_SHA} | Tooling ${TOOLING_SHA}"
# Ballpark us-east-1 rates: c7g.8xlarge ~\$0.30-0.35/hr spot (~\$1.16 on-demand);
# c7i.8xlarge ~\$0.55-0.75/hr spot (~\$1.79 on-demand). Expected wall ~2.5-3.5h.
echo "  Cost ballpark: spot ~\$0.30-0.75/hr per instance, wall ~2.5-3.5h"
echo "  (on-demand fallback roughly 2.5-3x the spot rate — check the Market column below)"
echo "================================================================"

if [ "$LAUNCHED" -gt 0 ]; then
  for i in $(seq 0 $((LAUNCHED - 1))); do
    A="${INSTANCE_ARCHES[$i]}"
    IID="${INSTANCE_IDS[$i]}"
    PUBLIC_IP=$(aws ec2 describe-instances \
      --region "$REGION" \
      --instance-ids "$IID" \
      --query 'Reservations[0].Instances[0].PublicIpAddress' \
      --output text 2>/dev/null || echo "pending")
    echo ""
    echo "  ${A}: ${IID} (${INSTANCE_MARKETS[$i]}) — ${PUBLIC_IP}"
    echo "    SSH: ssh -o StrictHostKeyChecking=no -i ~/.ssh/${KEY_NAME}.pem ec2-user@${PUBLIC_IP}"
    echo "    Log: sudo tail -f /var/log/metricguard-build-${A}.log"
  done
fi

echo ""
echo "Check done:   aws s3 ls ${S3_BUCKET}/${ROUND}/ --recursive | grep -E '_DONE|_FAILED'"
echo "Pull output:  aws s3 sync ${S3_BUCKET}/${ROUND}/ Reports/audits/pre_launch_final/phase3_execution/evidence_20260720_fable_ec2_build/${ROUND}/ --region ${REGION}"
if [ "$LAUNCHED" -gt 0 ]; then
  echo "Termination proof: aws ec2 describe-instances --region ${REGION} --instance-ids ${INSTANCE_IDS[*]} --query 'Reservations[].Instances[].[InstanceId,State.Name]' --output table"
  echo "Force-terminate:   aws ec2 terminate-instances --region ${REGION} --instance-ids ${INSTANCE_IDS[*]}"
fi
echo "Spot-quota rule: after ANY termination wait 3 minutes before relaunching"
echo "  (MaxSpotInstanceCountExceeded propagation; CLAUDE.md EC2 discipline)."

if [ ${#FAILED_ARCHES[@]} -gt 0 ]; then
  echo "ERROR: launch failed for: ${FAILED_ARCHES[*]}" >&2
  exit 2
fi
