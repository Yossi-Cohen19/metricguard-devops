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
# Branch to clone on the EC2 host. Override with MG_SCAN_BRANCH=<branch> to pin a
# specific fix commit for Gate-B provenance (must be pushed to origin first).
BRANCH="${MG_SCAN_BRANCH:-main}"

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

echo "Starting MetricGuard Trap Benchmark (${TRAP_DIR})..."
CORES=$(nproc)
echo "Detected $CORES cores"
echo "Arch: $(uname -m)"
echo "RAM: $(free -h | awk '/Mem:/{print $2}')"

# ──────────────────────────────────────────────────────────────
# 1. Install Deps (AL2023 ARM64)
# ──────────────────────────────────────────────────────────────
dnf install -y python3.11 python3.11-pip git golang jq nodejs npm gcc gcc-c++ make java-21-amazon-corretto-devel maven icu libicu 2>/dev/null || \
yum install -y python3.11 python3.11-pip git golang jq nodejs npm gcc gcc-c++ make java-21-amazon-corretto-devel maven icu libicu 2>/dev/null || \
echo "WARN: package install had issues, continuing..."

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
git clone --depth 1 --branch __BRANCH__ \
  -c http."https://github.com/".extraheader="AUTHORIZATION: basic ${GH_AUTH}" \
  "https://github.com/Yossi-Cohen19/MetricGuard.git"
unset GH_TOKEN GH_AUTH
set -x  # resume tracing — secret no longer in scope
cd MetricGuard
echo "=== cloned branch __BRANCH__ @ commit $(git rev-parse --short HEAD) ==="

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
npm install typescript 2>&1 || echo "WARN: npm install failed"
npx tsc --project tsconfig.json 2>&1 || echo "WARN: TS SSA build failed"
cd /opt/MetricGuard

# Build Java SSA engine (fat JAR — arch-independent)
echo "=== Building Java SSA ==="
export JAVA_HOME=/usr/lib/jvm/java-21-amazon-corretto.aarch64
cd metricguard/scanners/deep_scan/java
mvn clean package -q 2>&1 && cp target/mg-java-ssa-1.0.0.jar mg-java-ssa.jar || echo "WARN: Java SSA build failed"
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
BUCKET="metricguard-mega-scans-REDACTED"
RUN_ID="run-$(date +%Y-%m-%d-%H%M)-${S3_SUBDIR}"
WORKERS=$((CORES * 80 / 100))
[ "$WORKERS" -lt 10 ] && WORKERS=10

echo "Workers: $WORKERS"
echo "Trap files in ${TRAP_DIR}: $(find ${TRAP_DIR}/ -type f | wc -l)"

START_TIME=$(date +%s)

# ──────────────────────────────────────────────────────────────
# 5. Scan the trap dir
# ──────────────────────────────────────────────────────────────
echo "Scanning ${TRAP_DIR}/ ..."
metricguard scan "${TRAP_DIR}/" \
  --format json \
  --output Reports/mega_scan.json \
  --workers "$WORKERS" --ssa-timeout 3600
RC=$?
if [ "$RC" -ge 2 ]; then
  echo "WARN: Scan failed (exit $RC)"
fi

END_TIME=$(date +%s)
ELAPSED=$((END_TIME - START_TIME))
echo "Scan time: ${ELAPSED}s ($((ELAPSED / 60))m)"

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

if [ -f "${EVAL_SCRIPT}" ]; then
  python "${EVAL_SCRIPT}" Reports/mega_scan.json || echo "WARN: evaluator failed"
else
  echo "WARN: evaluator script ${EVAL_SCRIPT} not found; uploading raw scan only"
fi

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
aws s3 cp Reports/benchmark_scorecard.json "s3://$BUCKET/$RUN_ID/benchmark_scorecard.json" 2>/dev/null || true
aws s3 cp Reports/mega_scan.json "s3://$BUCKET/$RUN_ID/mega_scan.json" || true

# EC2 run log
cp /var/log/metricguard-benchmark.log Reports/ec2_run.log 2>/dev/null || true
aws s3 cp Reports/ec2_run.log "s3://$BUCKET/$RUN_ID/ec2_run.log" || true

echo ""
echo "Done! Scan time: ${ELAPSED}s ($((ELAPSED / 60))m) — ${TRAP_DIR}"
echo "Results: s3://$BUCKET/$RUN_ID/"

# Auto-terminate after S3 upload. The spot was launched with
# --instance-initiated-shutdown-behavior=terminate, so this fires the
# stop+terminate sequence. Matches the active-findings launcher's
# user-data trailer at line 591 of open_ec2_active_findings_scan.sh.
echo "Shutting down — S3 upload is the durable handoff."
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
