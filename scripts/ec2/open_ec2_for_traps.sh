#!/bin/bash
# ──────────────────────────────────────────────────────────────────
# MetricGuard — Launch 2 EC2 spot instances (ARM64 Graviton) for the
# Trap Benchmark. One spot scans Traps/ (~12,081 ground-truth traps,
# 22 languages); the second scans Traps_enterprise_ssa_pri/ (~1,192
# Enterprise SSA cross-module traps). Both upload their scorecard to
# trap-dir-namespaced S3 prefixes so the two runs never collide.
#
# Spot rather than on-demand: c7g.16xlarge runs ~$0.60/hr spot vs.
# ~$1.94/hr on-demand. Two spots ≈ $1.20/hr total — cheaper than ONE
# on-demand. Spot interruption is acceptable here: scans take 30-60
# minutes, the EBS volume + S3 upload are the only durable surfaces,
# and AWS gives a 2-minute interruption warning during which the
# user-data's `aws s3 cp` step can flush results.
#
# Usage: bash scripts/ec2/open_ec2_for_traps.sh
# ──────────────────────────────────────────────────────────────────
set -euo pipefail

INSTANCE_TYPE="c7g.16xlarge"   # 64 vCPU, 128GB RAM, ARM64 Graviton3
KEY_NAME="metricguard-benchmark"
# Same verified public subnets and opt-in placement contract as the round launcher.
SUBNET_SPREAD="${MG_SCAN_SUBNET_SPREAD-0}"
case "$SUBNET_SPREAD" in
  0|1) ;;
  *) echo "ERROR: MG_SCAN_SUBNET_SPREAD must be 0 or 1." >&2; exit 2 ;;
esac
if [ "$SUBNET_SPREAD" = "1" ] && [ "${MG_SCAN_SUBNET_ID+x}" = "x" ]; then
  echo "ERROR: MG_SCAN_SUBNET_SPREAD=1 cannot be combined with MG_SCAN_SUBNET_ID." >&2
  exit 2
fi
SCAN_SUBNET_IDS=(subnet-REDACTED00000001 subnet-REDACTED00000002 subnet-REDACTED00000003)
SUBNET_ID="${MG_SCAN_SUBNET_ID:-${SCAN_SUBNET_IDS[0]}}"
case "$SUBNET_ID" in
  subnet-REDACTED00000001|subnet-REDACTED00000002|subnet-REDACTED00000003) ;;
  *) echo "ERROR: MG_SCAN_SUBNET_ID must be one of the three verified public scan subnets." >&2; exit 2 ;;
esac
REGION="us-east-1"
S3_BUCKET="metricguard-mega-scans-REDACTED"
# Exact engine commit to clone on the EC2 host (must be pushed first).
BRANCH="${MG_SCAN_BRANCH:-}"
INSTANCE_MAX_MINUTES="${MG_INSTANCE_MAX_MINUTES:-360}"
VALIDATE_USER_DATA_ONLY="${MG_VALIDATE_USER_DATA_ONLY:-0}"
USER_DATA_LIMIT_BYTES=16384
USER_DATA_BUDGET_BYTES=12000
if ! [[ "$BRANCH" =~ ^[0-9a-fA-F]{40}$ ]]; then
  echo "ERROR: MG_SCAN_BRANCH must be a full 40-hex commit SHA." >&2
  exit 2
fi
BRANCH="$(printf '%s' "$BRANCH" | tr 'A-F' 'a-f')"
if ! [[ "$INSTANCE_MAX_MINUTES" =~ ^[1-9][0-9]*$ ]]; then
  echo "ERROR: MG_INSTANCE_MAX_MINUTES must be a positive decimal integer." >&2
  exit 2
fi
if [ "$VALIDATE_USER_DATA_ONLY" != "0" ] && [ "$VALIDATE_USER_DATA_ONLY" != "1" ]; then
  echo "ERROR: MG_VALIDATE_USER_DATA_ONLY must be 0 or 1." >&2
  exit 2
fi

# Mint identities before AWS: even a host that never boots has a known prefix.
LAUNCH_ID=$(python3 -c 'import uuid; print(uuid.uuid4().hex)')
LAUNCH_RECORDS="${MG_TRAPS_LAUNCH_FILE:-${TMPDIR:-/tmp}/metricguard-traps-${LAUNCH_ID}.jsonl}"
if [ "$VALIDATE_USER_DATA_ONLY" != "1" ]; then
  (set -o noclobber; : > "$LAUNCH_RECORDS")
  echo "Launch records: $LAUNCH_RECORDS"
fi

# Trap directories to benchmark. One spot instance per entry.
TRAP_DIRS=("Traps" "Traps_enterprise_ssa_pri")

echo "================================================================"
echo "  MetricGuard Trap Benchmark Launcher (2 spot instances)"
echo "  Instance type: ${INSTANCE_TYPE} (64 vCPU, 128GB RAM, ARM64) — spot"
echo "  Trap dirs: ${TRAP_DIRS[*]}"
echo "================================================================"
echo ""

# ──────────────────────────────────────────────────────────────────
# AWS prerequisites
# ──────────────────────────────────────────────────────────────────

if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
  AMI_ID="validation-only"
  VPC_ID="validation-only"
  SG_ID="validation-only"
  PROFILE_ARN="arn:aws:iam::000000000000:instance-profile/validation-only"
  echo "AWS preflight skipped (MG_VALIDATE_USER_DATA_ONLY=1)."
else

# Get latest Amazon Linux 2023 ARM64 AMI
AMI_ID=$(aws ec2 describe-images \
  --region "$REGION" \
  --owners amazon \
  --filters "Name=name,Values=al2023-ami-2023*-arm64" "Name=state,Values=available" \
  --query 'Images | sort_by(@, &CreationDate) | [-1].ImageId' \
  --output text)
echo "AMI (ARM64): $AMI_ID"

# Get VPC from subnet
VPC_ID=$(aws ec2 describe-subnets \
  --region "$REGION" \
  --subnet-ids "$SUBNET_ID" \
  --query 'Subnets[0].VpcId' \
  --output text)
echo "VPC: $VPC_ID"

# Get or create security group
SG_ID=$(aws ec2 describe-security-groups \
  --region "$REGION" \
  --filters "Name=group-name,Values=metricguard-benchmark" "Name=vpc-id,Values=$VPC_ID" \
  --query 'SecurityGroups[0].GroupId' \
  --output text 2>/dev/null)

if [ "$SG_ID" = "None" ] || [ -z "$SG_ID" ]; then
  echo "Creating security group in VPC $VPC_ID..."
  SG_ID=$(aws ec2 create-security-group \
    --group-name metricguard-benchmark \
    --description "MetricGuard benchmark SSH access" \
    --vpc-id "$VPC_ID" \
    --region "$REGION" \
    --query 'GroupId' --output text)
  aws ec2 authorize-security-group-ingress \
    --group-id "$SG_ID" \
    --protocol tcp --port 22 --cidr 0.0.0.0/0 \
    --region "$REGION"
fi
echo "Security Group: $SG_ID"

# Get or create IAM instance profile
PROFILE_NAME="metricguard-benchmark-role"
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
echo "IAM Profile: $PROFILE_ARN"
echo ""
fi

# ──────────────────────────────────────────────────────────────────
# User-data template (runs ON the instance)
#
# Quoted heredoc keeps the inner `$` literal for shell expansion ON the
# EC2 instance. Two placeholders are post-substituted by the launch
# loop:
#   __TRAP_DIR__   — the trap directory to scan (e.g. Traps or
#                    Traps_enterprise_ssa_pri).
#   __S3_SUBDIR__  — sanitized S3 path component so the two runs land
#                    in distinct prefixes under metricguard-mega-scans.
# ──────────────────────────────────────────────────────────────────
USER_DATA_TEMPLATE=$(cat << 'USERDATA_EOF'
#!/bin/bash
LOG=/var/log/metricguard-benchmark.log
exec > "$LOG" 2>&1
set -euo pipefail
set -x
timedatectl set-timezone Asia/Jerusalem 2>/dev/null || \
  ln -sf /usr/share/zoneinfo/Asia/Jerusalem /etc/localtime || true
export TZ=Asia/Jerusalem
echo "Timezone: $(date) ($(cat /etc/timezone 2>/dev/null || readlink /etc/localtime))"
TRAP_DIR="__TRAP_DIR__"
SCAN_REF="__BRANCH__"
BUCKET="metricguard-mega-scans-REDACTED"
RUN_ID="__RUN_ID__"
ROOT=/opt/MetricGuard
S3ROOT="s3://${BUCKET}/${RUN_ID}"
BOOT=$(date +%s)
PHASE=/tmp/trap_phase
echo bootstrap > "$PHASE"
put() {
  AWS_MAX_ATTEMPTS=1 timeout 20 aws s3 cp "$1" "$S3ROOT/$2" --region us-east-1 \
    --cli-connect-timeout 3 --cli-read-timeout 10 --only-show-errors
}
IMDS=http://169.254.169.254/latest
imds() {
  local token
  token=$(curl -fsS --max-time 2 -X PUT -H 'X-aws-ec2-metadata-token-ttl-seconds: 60' \
    "$IMDS/api/token") || return 1
  curl -fsS --max-time 2 -H "X-aws-ec2-metadata-token: $token" \
    "$IMDS/meta-data/$1"
}
publish_failure() {
  [ ! -f /tmp/trap_done_published ] || return 0
  reason="$1"
  rc="$2"
  set +x
  set +e
  if mkdir /tmp/trap_failure 2>/dev/null; then
    head="${HEAD_SHA:-unverified}"
    echo "ERROR: Trap benchmark failed reason=${reason} exit=${rc}"
    printf 'FAILED reason=%s exit=%s trap_dir=%s run_id=%s requested_engine=%s engine=%s\n' \
      "$reason" "$rc" "$TRAP_DIR" "$RUN_ID" "$SCAN_REF" "$head" \
      > /tmp/trap_failed
  fi
  put /tmp/trap_failed _FAILED || true
  put "$LOG" ec2_run.log || true
}
benchmark_exit() {
  rc=$?
  trap - EXIT
  if [ "$rc" -eq 0 ]; then
    return
  fi
  kill "${LIVE_PID:-}" "${DOG:-}" 2>/dev/null || true
  shutdown -c 2>/dev/null || true
  publish_failure "process_exit" "$rc"
  shutdown -h now || true
}
trap benchmark_exit EXIT
benchmark_signal() {
  trap - TERM INT
  publish_failure "$1" "$2"
  kill "${SCAN_PID:-}" 2>/dev/null || true
  exit "$2"
}
trap 'benchmark_signal signal_term 143' TERM
trap 'benchmark_signal signal_int 130' INT
shutdown -h +$(( __MAX_MINUTES__ + 2 )) \
  "MetricGuard trap watchdog backstop" || true
(
  sleep $(( __MAX_MINUTES__ * 60 ))
  publish_failure "watchdog_timeout" 124
  /sbin/shutdown -h now || true
  sleep 120
  halt -f
) &
DOG=$!
set +x
IID=$(imds instance-id || echo unknown)
AZ=$(imds placement/availability-zone || echo unknown)
MAC=$(imds mac || true)
SUBNET=$(imds "network/interfaces/macs/${MAC}/subnet-id" || echo unknown)
printf 'run_id=%s trap_dir=%s requested_engine=%s instance_id=%s az=%s subnet=%s started_at=%s\n' \
  "$RUN_ID" "$TRAP_DIR" "$SCAN_REF" "$IID" "$AZ" "$SUBNET" "$BOOT" > /tmp/trap_launch
put /tmp/trap_launch _LAUNCH
(
  set +e
  hb_at=0
  log_at=0
  while [ ! -d /tmp/trap_failure ]; do
    if imds spot/instance-action > /dev/null; then
      publish_failure spot_interrupted 143
      break
    fi
    now=$(date +%s)
    if [ $((now - hb_at)) -ge 120 ]; then
      printf '{"run_id":"%s","instance_id":"%s","updated_at":%s,"phase":"%s","elapsed_seconds":%s,"log_size_bytes":%s}\n' \
        "$RUN_ID" "$IID" "$now" "$(cat "$PHASE")" "$((now - BOOT))" \
        "$(stat -c %s "$LOG")" > /tmp/trap_heartbeat
      put /tmp/trap_heartbeat heartbeat.json || true
      hb_at=$now
    fi
    if [ $((now - log_at)) -ge 300 ]; then
      put "$LOG" ec2_run.log || true
      log_at=$now
    fi
    sleep 5
  done
) &
LIVE_PID=$!
set -x
echo "Starting MetricGuard Trap Benchmark (${TRAP_DIR})..."
CORES=$(nproc)
echo "Detected $CORES cores"
echo "Arch: $(uname -m)"
echo "RAM: $(free -h | awk '/Mem:/{print $2}')"
PKGS="python3.11 python3.11-pip git jq nodejs npm gcc gcc-c++ make java-21-amazon-corretto-devel maven icu libicu"
dnf install -y $PKGS 2>/dev/null || yum install -y $PKGS 2>/dev/null || \
echo "WARN: package install had issues, continuing..."
curl -sSL https://go.dev/dl/go1.27.0.linux-arm64.tar.gz | tar -C /usr/local -xz
ln -sf /usr/local/go/bin/go /usr/local/bin/go
curl -sSL https://dot.net/v1/dotnet-install.sh | bash /dev/stdin --channel 10.0 --install-dir /usr/share/dotnet
ln -sf /usr/share/dotnet/dotnet /usr/local/bin/dotnet || true
REGION="us-east-1"
set +x
GH_TOKEN=$(aws secretsmanager get-secret-value \
  --secret-id metricguard/staging/github-token \
  --region "$REGION" \
  --query SecretString --output text)
if [ -z "$GH_TOKEN" ]; then
  echo "ERROR: Failed to get GitHub token"
  exit 1
fi
echo clone > "$PHASE"
cd /opt
GH_AUTH=$(printf 'x-access-token:%s' "$GH_TOKEN" | base64 | tr -d '\n')
git clone \
  -c http."https://github.com/".extraheader="AUTHORIZATION: basic ${GH_AUTH}" \
  "https://github.com/Yossi-Cohen19/MetricGuard.git"
cd MetricGuard
git checkout --detach "$SCAN_REF"
HEAD_SHA=$(git rev-parse HEAD)
HEAD_SHA_NORMALIZED=$(printf '%s' "$HEAD_SHA" | tr 'A-F' 'a-f')
if [ "$HEAD_SHA_NORMALIZED" != "$SCAN_REF" ]; then
  echo "ERROR: checked-out HEAD ${HEAD_SHA} does not match ${SCAN_REF}"
  exit 1
fi
unset GH_TOKEN GH_AUTH
set -x
echo "=== cloned ref ${SCAN_REF} @ commit ${HEAD_SHA} ==="
echo build > "$PHASE"
python3.11 -m venv .venv
source .venv/bin/activate
pip install --no-cache-dir --upgrade pip
pip install --no-cache-dir -e ".[pro]" || pip install --no-cache-dir -e ".[semgrep,rich]" || pip install --no-cache-dir -e .
export HOME=/root
export GOPATH=/root/go
export GOMODCACHE=/root/go/pkg/mod
export GOCACHE=/root/.cache/go-build
cd metricguard/scanners/deep_scan/go/analyzer
go build -o mg-go-ssa . || echo "WARN: Go SSA build failed"
cd "$ROOT"
cd metricguard/scanners/deep_scan/typescript
npm ci --include=dev --ignore-scripts --no-audit --no-fund --silent || { echo "ERROR: TS SSA npm ci failed"; exit 1; }
npm run build --silent || { echo "ERROR: TS SSA build failed"; exit 1; }
git diff --exit-code -- mg-ts-taint.js propagators.js sinks.js sources.js ts_type_checker.js || { echo "ERROR: generated TS SSA JavaScript differs from the pinned commit"; exit 1; }
[ -s mg-ts-taint.js ] || { echo "ERROR: generated TS SSA entrypoint missing"; exit 1; }
TS_SSA_SHA=$(sha256sum mg-ts-taint.js | awk '{print $1}')
printf '{"engine_source":"%s","ts_js_sha256":"%s"}\n' \
  "$HEAD_SHA" "$TS_SSA_SHA" > /tmp/ts_ssa_build_provenance.json
cd "$ROOT"
echo "=== Building Java SSA ==="
export JAVA_HOME=/usr/lib/jvm/java-21-amazon-corretto.aarch64
cd metricguard/scanners/deep_scan/java
rm -f mg-java-ssa.jar
mvn clean package -q
JAVA_JAR_COUNT="$(find target -maxdepth 1 -type f -name 'mg-java-ssa-[0-9]*.jar' ! -name 'original-*' | wc -l)"
[ "$JAVA_JAR_COUNT" -eq 1 ] || {
  echo "ERROR: expected one fresh Java SSA jar, found $JAVA_JAR_COUNT" >&2
  exit 1
}
JAVA_BUILT_JAR="$(find target -maxdepth 1 -type f -name 'mg-java-ssa-[0-9]*.jar' ! -name 'original-*')"
cp "$JAVA_BUILT_JAR" mg-java-ssa.jar
[ -s mg-java-ssa.jar ] || { echo "ERROR: fresh Java SSA jar missing" >&2; exit 1; }
jar tf mg-java-ssa.jar > /tmp/mg-java-ssa.entries
grep -qx 'io/metricguard/ssa/Main.class' /tmp/mg-java-ssa.entries || {
  echo "ERROR: fresh Java SSA jar failed structural verification" >&2
  exit 1
}
echo "Java SSA jar: $(basename "$JAVA_BUILT_JAR") -> mg-java-ssa.jar"
cd "$ROOT"
echo "=== Building C# SSA ==="
cd metricguard/scanners/deep_scan/csharp
dotnet publish -c Release --self-contained -r linux-arm64 \
  -p:PublishSingleFile=true -p:PublishReadyToRun=false \
  -o /tmp/mg-cs-ssa-publish 2>&1 && cp /tmp/mg-cs-ssa-publish/mg-cs-ssa . || echo "WARN: C# SSA build failed"
cd "$ROOT"
if [ -d "${TRAP_DIR}/go" ]; then
  echo "Pre-building Go module cache for ${TRAP_DIR}/go/..."
  cd "${TRAP_DIR}/go" && go mod download 2>/dev/null && go build ./... 2>/dev/null || true
  cd "$ROOT"
fi
export FORCE_COLOR=1
export MG_FORCE_ENTERPRISE=1
export MG_RAW_JSON=1
metricguard scan --help > /dev/null 2>&1
echo "Engine ready: $(metricguard --version 2>/dev/null || echo 'unknown')"
WORKERS=$((CORES * 80 / 100))
[ "$WORKERS" -lt 10 ] && WORKERS=10
echo "Workers: $WORKERS"
echo "Trap files in ${TRAP_DIR}: $(find ${TRAP_DIR}/ -type f | wc -l)"
START_TIME=$(date +%s)
echo scan > "$PHASE"
echo "Scanning ${TRAP_DIR}/ ..."
set +e
metricguard scan "${TRAP_DIR}/" \
  --format json \
  --output Reports/mega_scan.json \
  --workers "$WORKERS" --ssa-timeout 3600 &
SCAN_PID=$!
wait "$SCAN_PID"
RC=$?
set -e
if [ "$RC" -ge 2 ]; then
  echo "ERROR: Scan failed (exit $RC)"
  exit "$RC"
fi
END_TIME=$(date +%s)
ELAPSED=$((END_TIME - START_TIME))
echo "Preserving scan report before health gate ..."
aws s3 cp Reports/mega_scan.json "$S3ROOT/mega_scan.json" || \
  echo "WARN: pre-gate report upload failed"
if [ "${TRAP_DIR}" = "Traps_enterprise_ssa_pri" ]; then
  EVAL_SCRIPT="scripts/benchmark/eval_enterprise_traps.py"
else
  EVAL_SCRIPT="scripts/benchmark/evaluate_benchmark.py"
fi
echo evaluate > "$PHASE"
[ -f "${EVAL_SCRIPT}" ] || { echo "ERROR: evaluator ${EVAL_SCRIPT} not found"; exit 1; }
python "${EVAL_SCRIPT}" Reports/mega_scan.json
python3 -c 'import json; json.load(open("Reports/benchmark_scorecard.json", encoding="utf-8"))'
python3 -c "
import json
sc = json.load(open('Reports/benchmark_scorecard.json'))
print()
print('=' * 60)
print(f'  GLOBAL ($TRAP_DIR): {sc.get(\"overall_success_rate_pct\", \"?\")}% success | {sc.get(\"precision_pct\", \"?\")}% precision | {sc.get(\"recall_pct\", \"?\")}% recall')
print(f'  TP={sc.get(\"true_positives\", 0)} TN={sc.get(\"true_negatives\", 0)} FP={sc.get(\"false_positives\", 0)} FN={sc.get(\"false_negatives\", 0)} / {sc.get(\"total_traps\", 0)} traps')
print('=' * 60)
for lang, d in sorted(sc.get('per_language', {}).items(), key=lambda x: x[1].get('success_rate_pct', 0), reverse=True):
    print(f'  {lang:<12} {d.get(\"success_rate_pct\", 0):>5.1f}%  TP={d.get(\"tp\", 0):>3} TN={d.get(\"tn\", 0):>3} FP={d.get(\"fp\", 0):>3} FN={d.get(\"fn\", 0):>3}')
"
echo upload > "$PHASE"
echo "Uploading to $S3ROOT/ ..."
aws s3 cp Reports/benchmark_scorecard.json "$S3ROOT/benchmark_scorecard.json"
aws s3 cp Reports/mega_scan.json "$S3ROOT/mega_scan.json"
aws s3 cp /tmp/ts_ssa_build_provenance.json "$S3ROOT/ts_ssa_build_provenance.json"
cp "$LOG" Reports/ec2_run.log 2>/dev/null || true
aws s3 cp Reports/ec2_run.log "$S3ROOT/ec2_run.log"
set +e
python3 scripts/ec2/validate_ts_ssa_shard_health.py \
  --single-report Reports/mega_scan.json --source-root "${TRAP_DIR}"
SSA_HEALTH_RC=$?
set -e
if [ "$SSA_HEALTH_RC" -ne 0 ]; then
  echo "ERROR: SSA health validation failed (exit $SSA_HEALTH_RC)" >&2
  echo "Artifacts preserved at $S3ROOT/ for diagnosis." >&2
  exit "$SSA_HEALTH_RC"
fi
kill "$LIVE_PID" 2>/dev/null || true
wait "$LIVE_PID" 2>/dev/null || true
[ ! -d /tmp/trap_failure ] || exit 143
printf 'TRAP_COMPLETE trap_dir=%s elapsed=%s requested_engine=%s engine=%s ts_health=healthy run_id=%s\n' \
  "$TRAP_DIR" "$ELAPSED" "$SCAN_REF" "$HEAD_SHA" "$RUN_ID" > /tmp/trap_done
aws s3 cp /tmp/trap_done "$S3ROOT/_DONE"
: > /tmp/trap_done_published
echo "Done: ${TRAP_DIR}, ${ELAPSED}s; results: $S3ROOT/"
kill "$DOG" 2>/dev/null || true
shutdown -c 2>/dev/null || true
trap - TERM INT EXIT
shutdown -h now
USERDATA_EOF
)

# ──────────────────────────────────────────────────────────────────
# Launch one spot instance per trap dir
# ──────────────────────────────────────────────────────────────────
declare -a INSTANCE_IDS=()
declare -a INSTANCE_IPS=()
declare -a INSTANCE_TRAP_DIRS=()
TRAP_INDEX=0

for TRAP_DIR in "${TRAP_DIRS[@]}"; do
  # S3 subdir is the trap-dir slug, lowercased + underscores → hyphens for path-friendliness.
  S3_SUBDIR=$(echo "$TRAP_DIR" | tr '[:upper:]' '[:lower:]' | tr '_' '-')

  LAUNCH_SUBNET="$SUBNET_ID"
  if [ "$SUBNET_SPREAD" = "1" ]; then
    LAUNCH_SUBNET="${SCAN_SUBNET_IDS[$((TRAP_INDEX % 3))]}"
  fi
  TRAP_INDEX=$((TRAP_INDEX + 1))
  RUN_ID="run-${LAUNCH_ID}-${S3_SUBDIR}-${BRANCH:0:12}"
  S3_PREFIX="s3://${S3_BUCKET}/${RUN_ID}"

  # Render the user-data template with the per-trap-dir placeholders.
  USER_DATA="${USER_DATA_TEMPLATE//__TRAP_DIR__/$TRAP_DIR}"
  USER_DATA="${USER_DATA//__RUN_ID__/$RUN_ID}"
  USER_DATA="${USER_DATA//__BRANCH__/$BRANCH}"
  USER_DATA="${USER_DATA//__MAX_MINUTES__/$INSTANCE_MAX_MINUTES}"

  USER_DATA_BYTES=$(printf '%s' "$USER_DATA" | LC_ALL=C wc -c | tr -d '[:space:]')
  echo "  User data: ${USER_DATA_BYTES}/${USER_DATA_LIMIT_BYTES} bytes (budget ${USER_DATA_BUDGET_BYTES})"
  if [ "$USER_DATA_BYTES" -gt "$USER_DATA_BUDGET_BYTES" ]; then
    echo "ERROR: ${TRAP_DIR} user data exceeds its ${USER_DATA_BUDGET_BYTES}-byte budget." >&2
    exit 2
  fi
  if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
    continue
  fi

  echo "Launching ${INSTANCE_TYPE} (spot) for ${TRAP_DIR}..."

  INSTANCE_ID=$(aws ec2 run-instances \
    --region "$REGION" \
    --image-id "$AMI_ID" \
    --instance-type "$INSTANCE_TYPE" \
    --instance-market-options '{"MarketType":"spot","SpotOptions":{"SpotInstanceType":"one-time"}}' \
    --key-name "$KEY_NAME" \
    --security-group-ids "$SG_ID" \
    --subnet-id "$LAUNCH_SUBNET" \
    --associate-public-ip-address \
    ${PROFILE_ARN:+--iam-instance-profile "Arn=$PROFILE_ARN"} \
    --block-device-mappings '[{"DeviceName":"/dev/xvda","Ebs":{"VolumeSize":200,"VolumeType":"gp3","Iops":6000,"Throughput":400}}]' \
    --user-data "$USER_DATA" \
    --instance-initiated-shutdown-behavior terminate \
    --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-trap-benchmark-${S3_SUBDIR}},{Key=TrapDir,Value=${TRAP_DIR}}]" \
    --query 'Instances[0].InstanceId' \
    --output text)

  echo "  Instance launched: $INSTANCE_ID prefix=$S3_PREFIX subnet=$LAUNCH_SUBNET"
  python3 - "$LAUNCH_RECORDS" "$INSTANCE_ID" "$S3_PREFIX" "$RUN_ID" "$TRAP_DIR" "$BRANCH" "$REGION" "$LAUNCH_SUBNET" <<'RECORD_EOF'
import json, sys, time
keys = ('instance_id', 's3_prefix', 'run_id', 'trap_dir', 'requested_engine', 'region', 'subnet_id')
with open(sys.argv[1], 'a', encoding='utf-8') as stream:
    stream.write(json.dumps(dict(zip(keys, sys.argv[2:]), launched_at=time.time())) + '\n')
RECORD_EOF
  INSTANCE_IDS+=("$INSTANCE_ID")
  INSTANCE_TRAP_DIRS+=("$TRAP_DIR")

  # Stagger so we don't hammer the AMI lookup / IAM endpoint.
  sleep 3
done

if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
  echo "All trap user-data payloads fit their ${USER_DATA_BUDGET_BYTES}-byte budget."
  exit 0
fi

echo ""
echo "Waiting 20s for public IPs to land on the spot instances..."
sleep 20

for IID in "${INSTANCE_IDS[@]}"; do
  IP=$(aws ec2 describe-instances \
    --region "$REGION" \
    --instance-ids "$IID" \
    --query 'Reservations[0].Instances[0].PublicIpAddress' \
    --output text 2>/dev/null || echo "pending")
  INSTANCE_IPS+=("$IP")
done

echo ""
echo "================================================================"
echo "  MetricGuard Trap Benchmark — ${#INSTANCE_IDS[@]} spot instance(s)"
echo "  Instance type: ${INSTANCE_TYPE}"
echo "  Cost: ~\$0.60/hr/instance (spot) — \$$(printf '%.2f' "$(echo "0.60 * ${#INSTANCE_IDS[@]}" | bc)")/hr total"
echo "================================================================"
for i in "${!INSTANCE_IDS[@]}"; do
  echo ""
  echo "  ${INSTANCE_TRAP_DIRS[$i]}:"
  echo "    Instance: ${INSTANCE_IDS[$i]}"
  echo "    IP:       ${INSTANCE_IPS[$i]}"
  echo "    SSH:      ssh -o StrictHostKeyChecking=no -i ~/.ssh/${KEY_NAME}.pem ec2-user@${INSTANCE_IPS[$i]}"
  echo "    Log tail: ssh -i ~/.ssh/${KEY_NAME}.pem ec2-user@${INSTANCE_IPS[$i]} 'sudo tail -f /var/log/metricguard-benchmark.log'"
done

echo ""
echo "  Monitor both runs (exact prefixes in $LAUNCH_RECORDS):"
echo "    python3 scripts/ec2/traps_stall_monitor.py --launches '$LAUNCH_RECORDS'"
echo ""
echo "  Terminate both:"
echo "    aws ec2 terminate-instances --region ${REGION} --instance-ids ${INSTANCE_IDS[*]}"
echo ""
