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
SUBNET_ID="subnet-REDACTED00000001"   # metricguard-staging-public-us-east-1a
REGION="us-east-1"
S3_BUCKET="metricguard-mega-scans-REDACTED"
# Exact engine commit to clone on the EC2 host (must be pushed first).
BRANCH="${MG_SCAN_BRANCH:-}"
INSTANCE_MAX_MINUTES="${MG_INSTANCE_MAX_MINUTES:-360}"
VALIDATE_USER_DATA_ONLY="${MG_VALIDATE_USER_DATA_ONLY:-0}"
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
exec > /var/log/metricguard-benchmark.log 2>&1
set -euo pipefail
set -x

# ──────────────────────────────────────────────────────────────
# 0. Time setup — Asia/Jerusalem so RUN_ID + logs + scan output
#    use local time (matches scripts/ec2/open_ec2_active_findings_scan.sh
#    which sets TZ=Asia/Jerusalem on its scan invocation).
# ──────────────────────────────────────────────────────────────
timedatectl set-timezone Asia/Jerusalem 2>/dev/null || \
  ln -sf /usr/share/zoneinfo/Asia/Jerusalem /etc/localtime || true
export TZ=Asia/Jerusalem
echo "Timezone: $(date) ($(cat /etc/timezone 2>/dev/null || readlink /etc/localtime))"

TRAP_DIR="__TRAP_DIR__"
S3_SUBDIR="__S3_SUBDIR__"
SCAN_REF="__BRANCH__"
BUCKET="metricguard-mega-scans-REDACTED"
RUN_ID="run-$(date +%Y-%m-%d-%H%M%S)-${S3_SUBDIR}-${SCAN_REF:0:12}-$$"

# Every bootstrap/scan failure writes a durable marker and terminates the spot.
publish_failure() {
  reason="$1"
  rc="$2"
  set +e
  engine_sha="${HEAD_SHA:-unverified}"
  echo "ERROR: Trap benchmark failed reason=${reason} exit=${rc}"
  printf 'FAILED reason=%s exit=%s trap_dir=%s run_id=%s requested_engine=%s engine=%s\n' \
    "$reason" "$rc" "$TRAP_DIR" "$RUN_ID" "$SCAN_REF" "$engine_sha" \
    > /tmp/trap_benchmark_failed
  aws s3 cp /tmp/trap_benchmark_failed \
    "s3://${BUCKET}/${RUN_ID}/_FAILED" --region us-east-1 || true
  aws s3 cp /var/log/metricguard-benchmark.log \
    "s3://${BUCKET}/${RUN_ID}/ec2_run.log" --region us-east-1 || true
}
benchmark_exit() {
  rc=$?
  trap - EXIT
  if [ "$rc" -eq 0 ]; then
    return
  fi
  kill "${WATCHDOG_PID:-}" 2>/dev/null || true
  shutdown -c 2>/dev/null || true
  publish_failure "process_exit" "$rc"
  shutdown -h now || true
}
trap benchmark_exit EXIT
# Kernel shutdown is a backstop. The independent watchdog emits _FAILED first,
# then requests shutdown; a final forced halt prevents a wedged shutdown path.
shutdown -h +$(( __MAX_MINUTES__ + 2 )) \
  "MetricGuard trap watchdog backstop" || true
(
  sleep $(( __MAX_MINUTES__ * 60 ))
  publish_failure "watchdog_timeout" 124
  /sbin/shutdown -h now || true
  sleep 120
  halt -f
) &
WATCHDOG_PID=$!

echo "Starting MetricGuard Trap Benchmark (${TRAP_DIR})..."
CORES=$(nproc)
echo "Detected $CORES cores"
echo "Arch: $(uname -m)"
echo "RAM: $(free -h | awk '/Mem:/{print $2}')"

# ──────────────────────────────────────────────────────────────
# 1. Install Deps (AL2023 ARM64)
# ──────────────────────────────────────────────────────────────
dnf install -y python3.11 python3.11-pip git jq nodejs npm gcc gcc-c++ make java-21-amazon-corretto-devel maven icu libicu 2>/dev/null || \
yum install -y python3.11 python3.11-pip git jq nodejs npm gcc gcc-c++ make java-21-amazon-corretto-devel maven icu libicu 2>/dev/null || \
echo "WARN: package install had issues, continuing..."

# Pin the analyzer builder to the module directive; distro golang may lag it.
curl -sSL https://go.dev/dl/go1.27.0.linux-arm64.tar.gz | tar -C /usr/local -xz
ln -sf /usr/local/go/bin/go /usr/local/bin/go

# Install .NET 10 SDK for C# SSA (ARM64)
curl -sSL https://dot.net/v1/dotnet-install.sh | bash /dev/stdin --channel 10.0 --install-dir /usr/share/dotnet
ln -sf /usr/share/dotnet/dotnet /usr/local/bin/dotnet || true

# ──────────────────────────────────────────────────────────────
# 2. Get GitHub Token
# D3.9: disable tracing around the secret so the token never reaches the
# benchmark log / CloudWatch, and pass it to the private clone via a one-shot
# http.extraheader (not embedded in the URL, no persistent global config).
# ──────────────────────────────────────────────────────────────
REGION="us-east-1"
set +x  # stop tracing — secret region
GH_TOKEN=$(aws secretsmanager get-secret-value \
  --secret-id metricguard/staging/github-token \
  --region "$REGION" \
  --query SecretString --output text)

if [ -z "$GH_TOKEN" ]; then
  echo "ERROR: Failed to get GitHub token"
  exit 1
fi

# ──────────────────────────────────────────────────────────────
# 3. Clone & Setup
# ──────────────────────────────────────────────────────────────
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
set -x  # resume tracing — secret no longer in scope
echo "=== cloned ref ${SCAN_REF} @ commit ${HEAD_SHA} ==="

python3.11 -m venv .venv
source .venv/bin/activate
pip install --no-cache-dir --upgrade pip
pip install --no-cache-dir -e ".[pro]" || pip install --no-cache-dir -e ".[semgrep,rich]" || pip install --no-cache-dir -e .

# Go SSA binary — rebuild for Linux ARM64
export HOME=/root
export GOPATH=/root/go
export GOMODCACHE=/root/go/pkg/mod
export GOCACHE=/root/.cache/go-build
cd metricguard/scanners/deep_scan/go/analyzer
go build -o mg-go-ssa . || echo "WARN: Go SSA build failed"
cd /opt/MetricGuard

# Build TS SSA engine
cd metricguard/scanners/deep_scan/typescript
npm ci --include=dev --ignore-scripts --no-audit --no-fund --silent || { echo "ERROR: TS SSA npm ci failed"; exit 1; }
npm run build --silent || { echo "ERROR: TS SSA build failed"; exit 1; }
git diff --exit-code -- mg-ts-taint.js propagators.js sinks.js sources.js ts_type_checker.js || { echo "ERROR: generated TS SSA JavaScript differs from the pinned commit"; exit 1; }
[ -s mg-ts-taint.js ] || { echo "ERROR: generated TS SSA entrypoint missing"; exit 1; }
TS_SSA_SHA=$(sha256sum mg-ts-taint.js | awk '{print $1}')
printf '{"engine_source":"%s","ts_js_sha256":"%s"}\n' \
  "$HEAD_SHA" "$TS_SSA_SHA" > /tmp/ts_ssa_build_provenance.json
cd /opt/MetricGuard

# Build Java SSA engine (fat JAR — arch-independent)
#
# Resolve the jar by VERSION GLOB, never a hardcoded version: the pom tracks
# the product version, so hardcoded `mg-java-ssa-1.0.0.jar` silently stopped
# resolving, and `|| echo WARN` swallowed it — the benchmark then ran with NO
# Java SSA (health_status=no_build_manifest, analyzed=0). Fail closed and
# verify structurally, matching build_ec2_ssa_engines.sh.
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
cd /opt/MetricGuard

# Build C# SSA engine for Linux ARM64
echo "=== Building C# SSA ==="
cd metricguard/scanners/deep_scan/csharp
dotnet publish -c Release --self-contained -r linux-arm64 \
  -p:PublishSingleFile=true -p:PublishReadyToRun=false \
  -o /tmp/mg-cs-ssa-publish 2>&1 && cp /tmp/mg-cs-ssa-publish/mg-cs-ssa . || echo "WARN: C# SSA build failed"
cd /opt/MetricGuard

# Pre-warm Go module cache when scanning the main Traps/ tree (Go traps
# live under Traps/go/; the enterprise SSA tree has its own structure).
if [ -d "${TRAP_DIR}/go" ]; then
  echo "Pre-building Go module cache for ${TRAP_DIR}/go/..."
  cd "${TRAP_DIR}/go" && go mod download 2>/dev/null && go build ./... 2>/dev/null || true
  cd /opt/MetricGuard
fi

export FORCE_COLOR=1
# Bypass license refusal-gate for benchmark runs (matches active-findings
# launcher line 563 which sets MG_FORCE_ENTERPRISE=1 on its scan env).
# Without this, post-PR-#13 engines exit 2 in <2s with "No license found".
export MG_FORCE_ENTERPRISE=1
# Internal/benchmark scan: emit the FULL JSON envelope (raw findings) — this
# launcher invokes `metricguard scan` directly (not via oss_scan_simple.sh), and
# trap evaluation reads `findings`. Customer scans default to public-only.
export MG_RAW_JSON=1

metricguard scan --help > /dev/null 2>&1
echo "Engine ready: $(metricguard --version 2>/dev/null || echo 'unknown')"

# ──────────────────────────────────────────────────────────────
# 4. Config
# ──────────────────────────────────────────────────────────────
WORKERS=$((CORES * 80 / 100))
[ "$WORKERS" -lt 10 ] && WORKERS=10

echo "Workers: $WORKERS"
echo "Trap files in ${TRAP_DIR}: $(find ${TRAP_DIR}/ -type f | wc -l)"

START_TIME=$(date +%s)

# ──────────────────────────────────────────────────────────────
# 5. Scan the trap dir
# ──────────────────────────────────────────────────────────────
echo "Scanning ${TRAP_DIR}/ ..."
set +e
metricguard scan "${TRAP_DIR}/" \
  --format json \
  --output Reports/mega_scan.json \
  --workers "$WORKERS" --ssa-timeout 3600
RC=$?
set -e
if [ "$RC" -ge 2 ]; then
  echo "ERROR: Scan failed (exit $RC)"
  exit "$RC"
fi

END_TIME=$(date +%s)
ELAPSED=$((END_TIME - START_TIME))
echo "Scan time: ${ELAPSED}s ($((ELAPSED / 60))m)"
# Preserve the scan report BEFORE the health gate can abort the run.
#
# The health validator runs under `set -e`, so a failure used to kill the
# script before the uploads — destroying a completed multi-minute scan's only
# artifact and leaving nothing to diagnose from but the log. Upload first,
# gate second: the gate stays fail-closed (a health failure still marks the
# run _FAILED and exits non-zero), but the evidence survives. Same reasoning
# moved the gate to section 8 — the scorecard IS the deliverable, so a gate
# ahead of it destroys the measurement.
echo "Preserving scan report before health gate ..."
aws s3 cp Reports/mega_scan.json "s3://$BUCKET/$RUN_ID/mega_scan.json" || \
  echo "WARN: pre-gate report upload failed"

# ──────────────────────────────────────────────────────────────
# 6. Evaluate & Print Scorecard
# ──────────────────────────────────────────────────────────────
# Traps_enterprise_ssa_pri has its own evaluator that knows about the
# cross-module wrapper schema; the main Traps/ tree uses the standard
# scorecard. Pick the right one by trap-dir name.
if [ "${TRAP_DIR}" = "Traps_enterprise_ssa_pri" ]; then
  EVAL_SCRIPT="scripts/benchmark/eval_enterprise_traps.py"
else
  EVAL_SCRIPT="scripts/benchmark/evaluate_benchmark.py"
fi

[ -f "${EVAL_SCRIPT}" ] || { echo "ERROR: evaluator ${EVAL_SCRIPT} not found"; exit 1; }
python "${EVAL_SCRIPT}" Reports/mega_scan.json
python3 -c 'import json; json.load(open("Reports/benchmark_scorecard.json", encoding="utf-8"))'

python3 -c "
import json, os
sc_path = 'Reports/benchmark_scorecard.json'
if not os.path.exists(sc_path):
    print('Scorecard not produced (evaluator missing or failed); skipping print.')
    raise SystemExit(0)
with open(sc_path) as f:
    sc = json.load(f)
print()
print('=' * 60)
print(f'  GLOBAL ($TRAP_DIR): {sc.get(\"overall_success_rate_pct\", \"?\")}% success | {sc.get(\"precision_pct\", \"?\")}% precision | {sc.get(\"recall_pct\", \"?\")}% recall')
print(f'  TP={sc.get(\"true_positives\", 0)} TN={sc.get(\"true_negatives\", 0)} FP={sc.get(\"false_positives\", 0)} FN={sc.get(\"false_negatives\", 0)} / {sc.get(\"total_traps\", 0)} traps')
print('=' * 60)
for lang, d in sorted(sc.get('per_language', {}).items(), key=lambda x: x[1].get('success_rate_pct', 0), reverse=True):
    print(f'  {lang:<12} {d.get(\"success_rate_pct\", 0):>5.1f}%  TP={d.get(\"tp\", 0):>3} TN={d.get(\"tn\", 0):>3} FP={d.get(\"fp\", 0):>3} FN={d.get(\"fn\", 0):>3}')
"

# ──────────────────────────────────────────────────────────────
# 7. Upload ALL reports to S3 (trap-dir-namespaced prefix)
# ──────────────────────────────────────────────────────────────
echo "Uploading to s3://$BUCKET/$RUN_ID/ ..."

# Scorecard + scan report
aws s3 cp Reports/benchmark_scorecard.json "s3://$BUCKET/$RUN_ID/benchmark_scorecard.json"
aws s3 cp Reports/mega_scan.json "s3://$BUCKET/$RUN_ID/mega_scan.json"
aws s3 cp /tmp/ts_ssa_build_provenance.json \
  "s3://$BUCKET/$RUN_ID/ts_ssa_build_provenance.json"

# EC2 run log
cp /var/log/metricguard-benchmark.log Reports/ec2_run.log 2>/dev/null || true
aws s3 cp Reports/ec2_run.log "s3://$BUCKET/$RUN_ID/ec2_run.log"

# 8. SSA health gate — fail-closed, AFTER every artifact is durable.
#
# --source-root makes the Java assertion corpus-aware: Traps/ has 770 .java
# files and zero build manifests, so no_build_manifest is the only correct
# answer there. That class is accepted ONLY when the validator's own census
# proves zero manifests AND the receipt matches exactly; a corpus that HAS
# manifests yet analyses zero projects stays fatal.
set +e
python3 scripts/ec2/validate_ts_ssa_shard_health.py \
  --single-report Reports/mega_scan.json --source-root "${TRAP_DIR}"
SSA_HEALTH_RC=$?
set -e
if [ "$SSA_HEALTH_RC" -ne 0 ]; then
  echo "ERROR: SSA health validation failed (exit $SSA_HEALTH_RC)" >&2
  echo "Artifacts preserved at s3://$BUCKET/$RUN_ID/ for diagnosis." >&2
  exit "$SSA_HEALTH_RC"
fi

printf 'TRAP_COMPLETE trap_dir=%s elapsed=%s requested_engine=%s engine=%s ts_health=healthy\n' \
  "$TRAP_DIR" "$ELAPSED" "$SCAN_REF" "$HEAD_SHA" > /tmp/trap_benchmark_done
aws s3 cp /tmp/trap_benchmark_done "s3://$BUCKET/$RUN_ID/_DONE"

echo ""
echo "Done! Scan time: ${ELAPSED}s ($((ELAPSED / 60))m) — ${TRAP_DIR}"
echo "Results: s3://$BUCKET/$RUN_ID/"

# Auto-terminate after S3 upload. The spot was launched with
# --instance-initiated-shutdown-behavior=terminate, so this fires the
# stop+terminate sequence. Matches the active-findings launcher's
# user-data trailer at line 591 of open_ec2_active_findings_scan.sh.
echo "Shutting down — S3 upload is the durable handoff."
kill "$WATCHDOG_PID" 2>/dev/null || true
shutdown -c 2>/dev/null || true
trap - EXIT
shutdown -h now
USERDATA_EOF
)

# ──────────────────────────────────────────────────────────────────
# Launch one spot instance per trap dir
# ──────────────────────────────────────────────────────────────────
declare -a INSTANCE_IDS=()
declare -a INSTANCE_IPS=()
declare -a INSTANCE_TRAP_DIRS=()

for TRAP_DIR in "${TRAP_DIRS[@]}"; do
  # S3 subdir is the trap-dir slug, lowercased + underscores → hyphens for path-friendliness.
  S3_SUBDIR=$(echo "$TRAP_DIR" | tr '[:upper:]' '[:lower:]' | tr '_' '-')

  # Render the user-data template with the per-trap-dir placeholders.
  USER_DATA="${USER_DATA_TEMPLATE//__TRAP_DIR__/$TRAP_DIR}"
  USER_DATA="${USER_DATA//__S3_SUBDIR__/$S3_SUBDIR}"
  USER_DATA="${USER_DATA//__BRANCH__/$BRANCH}"
  USER_DATA="${USER_DATA//__MAX_MINUTES__/$INSTANCE_MAX_MINUTES}"

  USER_DATA_BYTES=$(printf '%s' "$USER_DATA" | LC_ALL=C wc -c)
  echo "  User data: ${USER_DATA_BYTES}/16384 bytes"
  if [ "$USER_DATA_BYTES" -gt 16384 ]; then
    echo "ERROR: ${TRAP_DIR} user data exceeds EC2's 16384-byte limit." >&2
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
    --subnet-id "$SUBNET_ID" \
    --associate-public-ip-address \
    ${PROFILE_ARN:+--iam-instance-profile "Arn=$PROFILE_ARN"} \
    --block-device-mappings '[{"DeviceName":"/dev/xvda","Ebs":{"VolumeSize":200,"VolumeType":"gp3","Iops":6000,"Throughput":400}}]' \
    --user-data "$USER_DATA" \
    --instance-initiated-shutdown-behavior terminate \
    --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-trap-benchmark-${S3_SUBDIR}},{Key=TrapDir,Value=${TRAP_DIR}}]" \
    --query 'Instances[0].InstanceId' \
    --output text)

  echo "  Instance launched: $INSTANCE_ID"
  INSTANCE_IDS+=("$INSTANCE_ID")
  INSTANCE_TRAP_DIRS+=("$TRAP_DIR")

  # Stagger so we don't hammer the AMI lookup / IAM endpoint.
  sleep 3
done

if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
  echo "All trap user-data payloads fit EC2's 16384-byte limit."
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
echo "  Check S3 for scorecards (date prefix once finished):"
echo "    aws s3 ls s3://${S3_BUCKET}/ --recursive | grep \"\$(date +%Y-%m-%d)\""
echo ""
echo "  Terminate both:"
echo "    aws ec2 terminate-instances --region ${REGION} --instance-ids ${INSTANCE_IDS[*]}"
echo ""
