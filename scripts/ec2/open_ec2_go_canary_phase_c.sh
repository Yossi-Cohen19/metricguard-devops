#!/bin/bash
# ──────────────────────────────────────────────────────────────────
# MetricGuard — r953 + r954_part2 + r955_part3 combined corpus scan (518 repos)
# Sources:
#   repos_with_active_findings_r953/      (262 repos)
#   repos_with_active_findings_r954_part2/ (119 repos)
#   repos_with_active_findings_r955_part3/ (137 repos)
# Total: 518 unique repos (dedup by repo name; identical-name repos kept once).
#
# Languages: Go, Python, Java, C#, TypeScript, Rust, Elixir, Ruby,
#            Kotlin, Scala, C++, PHP, HCL, YAML, SQL, Shell, Swift...
# Uses c7g.16xlarge (64 vCPU, 128GB RAM) — ARM64 Graviton3.
# 28 shards × 64 vCPU = 1,792 vCPU total.
# Workers: 62 per shard (64 cores, 2 reserved for OS + SSA engines).
# Sharding: LPT (longest-processing-time-first) by measured per-repo scan
#   wall time from round956 (commit f15c20106). Variable shard sizes (1..21
#   repos) — the two giant monorepos that can't be split (azure-sdk-for-net
#   ~93m, kibana ~59m) each get a near-dedicated shard; everything else is
#   greedily packed onto the lightest shard. Projected scan-loop wall: max
#   ~1h33m (azure floor), all other shards ~49m — spread 1.89x (was 4.9x
#   under the old 14×19+14×18 alphabetical split). Repos kept alphabetical
#   WITHIN each shard for readability; shard membership is what changed.
# Est. wall time: ~1.5h scan + ~15m clone/build overhead per shard.
# Disk: 400GB gp3 (large repos + clone + scan artifacts).
# Usage: bash scripts/ec2/open_ec2_r953_r954_r955_combined_scan.sh [round_number]
# ──────────────────────────────────────────────────────────────────
set -uo pipefail

INSTANCE_TYPE="c7g.8xlarge"   # 32 vCPU, 64GB RAM, ARM64 — ample for 1 Go repo; better capacity than 16xlarge
KEY_NAME="metricguard-benchmark"
SUBNET_ID="subnet-REDACTED00000002"   # metricguard-staging-public-us-east-1b (1a spot capacity-short)
REGION="us-east-1"
NUM_SHARDS=4  # R956 Phase C Go canary — 1 repo/shard
WORKERS=30
S3_BUCKET="s3://metricguard-mega-scans-REDACTED"
# Round name is MANDATORY. The previous silent default `round72` caused
# repeated orphaned-instance incidents: a bare launch named every shard
# `metricguard-round72-active-S*`, and when a shard hung past
# `shutdown -h now` it bled spot money for days under that placeholder name.
# Fail fast instead of defaulting.
ROUND="${1:-${MG_SCAN_ROUND:-}}"
if [ -z "${ROUND}" ]; then
  echo "ERROR: round name is required (no silent 'round72' default)." >&2
  echo "  Pass as positional arg OR set MG_SCAN_ROUND, e.g.:" >&2
  echo "    bash $0 round953-combined-r953-r954-r955-\$(date +%Y%m%d-%H%M)" >&2
  echo "    MG_SCAN_ROUND=round953-... bash $0 round953-..." >&2
  exit 2
fi
BRANCH="${MG_SCAN_BRANCH:-main}"
# Per-repo scan timeout (4h). Pre-R910 we hit 7200 on shards covering huge
# monorepos (aspnetcore, elasticsearch, grafana, ToolJet, ray, tensorflow,
# vllm, …); the combined corpus pulls in even more (apache/spark, dotnet/
# runtime, kubernetes/kubernetes, polkadot-sdk, etc.) so the 4h cap stays.
SCAN_TIMEOUT=14400
DISK_SIZE=400
# Boot-time hard-deadline watchdog. The ONLY auto-terminate path is the
# UserData reaching `shutdown -h now` at the end; a hung scan never gets
# there and the spot instance runs forever. Kernel-level `shutdown -h +N`
# armed at BOOT (before the scan), so the instance self-terminates no
# matter what wedges. 10h >> the ~3-6h expected shard wall (62-way
# parallel, 4h/repo cap) but still bounded vs the 29-40h orphan range
# observed for round72. Override with MG_INSTANCE_MAX_MINUTES.
INSTANCE_MAX_MINUTES="${MG_INSTANCE_MAX_MINUTES:-600}"
VALIDATE_USER_DATA_ONLY="${MG_VALIDATE_USER_DATA_ONLY:-0}"
USER_DATA_LIMIT_BYTES=16384
USER_DATA_BUDGET_BYTES=13000
if [ "$VALIDATE_USER_DATA_ONLY" != "0" ] && [ "$VALIDATE_USER_DATA_ONLY" != "1" ]; then
  echo "ERROR: MG_VALIDATE_USER_DATA_ONLY must be 0 or 1." >&2
  exit 2
fi

# R934 Sprint 6 v8 Phase 2.5 — normalized-baseline gate. When
# MG_V8_DEMOTION_LOGIC=0 is set in the launcher env, every shard runs the
# scan with the Phase 5-8 v8 demotion paths gated OFF (scanner still emits
# the v8 per-slot label_name + peer_labels shape, classification stays at
# v7-final). Unset (default) => byte-identical production behaviour (env
# prefix below is empty and scan line is unchanged). NEVER set =0 for a
# scoring run — only for the baseline round.
V8_DEMOTION_LOGIC="${MG_V8_DEMOTION_LOGIC:-}"
if [ -n "${V8_DEMOTION_LOGIC}" ]; then
  V8_ENV_PREFIX="MG_V8_DEMOTION_LOGIC=${V8_DEMOTION_LOGIC} "
else
  V8_ENV_PREFIX=""
fi

# R934 Sprint 6 v8 + r953 bulk-cluster sidecar — the gate is gated by
# ``MG_R934_SIDECAR_AUDIT_MODE``. Internal MetricGuard EC2 audit runs SET
# this to ``1`` so the sidecar loads + the cluster gate fires. Customer
# scans / launches without this var pinned default to OFF (sidecar
# returns empty frozenset). This protects future customer repos from
# accidental file_path_shape overmatch on audited cluster_keys. See:
#   Reports/audits/wave900_active_findings/r934/sprint6_v8/
#     _hybrid_architecture_plan.md §6.5 Risk-1
#   Reports/agent_sync/current.md — Codex Gate A v5 verdict 2026-06-14:
#     "keep MG_R934_SIDECAR_AUDIT_MODE default-off and use this only for
#      canary/audit scoring."
R934_SIDECAR_AUDIT_MODE="${MG_R934_SIDECAR_AUDIT_MODE:-}"
if [ -n "${R934_SIDECAR_AUDIT_MODE}" ]; then
  R934_ENV_PREFIX="MG_R934_SIDECAR_AUDIT_MODE=${R934_SIDECAR_AUDIT_MODE} "
else
  R934_ENV_PREFIX=""
fi

# ──────────────────────────────────────────────────────────────────
# 518 repos — union of repos_with_active_findings_r953/+_r954_part2/+_r955_part3/
# Dedup by repo name (case-sensitive). Alphabetical-by-name sequential
# sharding. Trailing comment tags origin campaign for provenance.
# ──────────────────────────────────────────────────────────────────
REPOS=(
  "https://github.com/spiffe/spire.git"
  "https://github.com/pomerium/pomerium.git"
  "https://github.com/uber/cadence.git"
  "https://github.com/authzed/spicedb.git"
)
# R956 Phase C — pin each repo to its round956 commit so the only
# variable vs the round956-merged baseline is the engine
# (f15c20106 -> f2631c5c2). Consumed in the UserData clone loop.
REPO_PIN_SHAS_SPEC=(
  "spire=7f3b7be45e939ec8689d554cf2a2e7da03a32487"
  "pomerium=a5edba5a6f65cb7b19ff5998b84f6e4155dcaa22"
  "cadence=212375eab3e149b2b41f724a68ba1a4756f51abc"
  "spicedb=50b2c8caf8e349cadf0edc3cffcc1a9e7d9e50f3"
)

# Only one confirmed basename collision across this repo set.
# Same suffix-org collision-fix logic as the original launcher.
COLLISION_NAMES="flux queues operator agent charts connect"

TOTAL_REPOS=${#REPOS[@]}
# Shard sizing: LPT repack by round956 per-repo scan wall time (variable
# 1..21 repos/shard). Counts must sum to 518; SHARD_STARTS is cumulative.
SHARD_SIZES=(1 1 1 1)
SHARD_STARTS=(0 1 2 3)

GIT_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo "unknown")
GIT_BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "unknown")

echo "================================================================"
echo "  MetricGuard r953+r954+r955 Combined Corpus Scan Launcher"
echo "  Commit:  ${GIT_COMMIT} (${GIT_BRANCH})"
echo "  ${TOTAL_REPOS} repos across ${NUM_SHARDS} shards (LPT-balanced by round956 wall time)"
echo "  Instance: ${INSTANCE_TYPE} (64 vCPU, 128GB RAM, ARM64)"
echo "  Workers: ${WORKERS} | Timeout: ${SCAN_TIMEOUT}s/repo (4hr)"
echo "  S3 output: ${S3_BUCKET}/${ROUND}/"
echo "  Est. wall time: ~3-6hr (2x r953-only baseline)"
if [ -n "${V8_DEMOTION_LOGIC}" ]; then
  echo "  MG_V8_DEMOTION_LOGIC=${V8_DEMOTION_LOGIC}  *** BASELINE GATE — NOT a scoring run ***"
fi
if [ -n "${R934_SIDECAR_AUDIT_MODE}" ]; then
  echo "  MG_R934_SIDECAR_AUDIT_MODE=${R934_SIDECAR_AUDIT_MODE}  *** R934 Sprint 6 v8 / r953 cluster-demote sidecar ENABLED (audit mode) ***"
fi
echo "================================================================"
echo ""

# ──────────────────────────────────────────────────────────────────
# AWS prerequisites
# ──────────────────────────────────────────────────────────────────
if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
  AMI_ID="validation-only"
  SG_ID="validation-only"
  PROFILE_ARN="arn:aws:iam::000000000000:instance-profile/validation-only"
  echo "AWS preflight skipped (MG_VALIDATE_USER_DATA_ONLY=1)."
else
AMI_ID=$(aws ec2 describe-images \
  --region "$REGION" \
  --owners amazon \
  --filters "Name=name,Values=al2023-ami-2023*-arm64" "Name=state,Values=available" \
  --query 'Images | sort_by(@, &CreationDate) | [-1].ImageId' \
  --output text)
echo "AMI (ARM64): $AMI_ID"

VPC_ID=$(aws ec2 describe-subnets \
  --region "$REGION" \
  --subnet-ids "$SUBNET_ID" \
  --query 'Subnets[0].VpcId' \
  --output text)
echo "VPC: $VPC_ID"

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
# Launch shards
# ──────────────────────────────────────────────────────────────────
declare -a INSTANCE_IDS
declare -a FAILED_SHARDS

for SHARD in $(seq 1 $NUM_SHARDS); do
  idx=$(( SHARD - 1 ))
  START_IDX=${SHARD_STARTS[$idx]}
  END_IDX=$(( START_IDX + SHARD_SIZES[$idx] ))
  SHARD_COUNT=${SHARD_SIZES[$idx]}

  SHARD_REPO_LIST=""
  for i in $(seq $START_IDX $((END_IDX - 1))); do
    SHARD_REPO_LIST="${SHARD_REPO_LIST}  \"${REPOS[$i]}\""$'\n'
  done

  echo "Shard S${SHARD}: repos ${START_IDX}-$((END_IDX - 1)) (${SHARD_COUNT} repos)"

  USER_DATA=$(cat << USERDATA_EOF
#!/bin/bash
exec > /var/log/metricguard-shard-S${SHARD}-active.log 2>&1
set -x

# ── Boot-time hard-deadline watchdog ──────────────────────────────────
shutdown -h +${INSTANCE_MAX_MINUTES} "MetricGuard watchdog: hard ${INSTANCE_MAX_MINUTES}m deadline" || true
( sleep $(( ${INSTANCE_MAX_MINUTES} * 60 + 120 )); /sbin/shutdown -h now; halt -f ) &

echo "=== MetricGuard ${ROUND} — r953+r954+r955 Combined Shard S${SHARD}/${NUM_SHARDS} (${SHARD_COUNT} repos) ==="
echo "=== Watchdog armed: hard ${INSTANCE_MAX_MINUTES}m deadline ==="
echo "Commit: ${GIT_COMMIT} (${GIT_BRANCH})"
echo "Cores: \$(nproc)"
echo "RAM: \$(free -h | awk '/Mem:/{print \$2}')"

# Install deps (AL2023 ARM64)
dnf install -y -q python3.11 python3.11-pip git jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu > /dev/null 2>&1 || \
yum install -y -q python3.11 python3.11-pip git jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu > /dev/null 2>&1 || true
echo "=== dnf/yum install done ==="

# Install Go 1.27.0
curl -sSL https://go.dev/dl/go1.27.0.linux-arm64.tar.gz | tar -C /usr/local -xz
ln -sf /usr/local/go/bin/go /usr/local/bin/go
echo "Go: \$(go version)"

# Install .NET 10 SDK for C# SSA (ARM64)
curl -sSL https://dot.net/v1/dotnet-install.sh | bash /dev/stdin --channel 10.0 --install-dir /usr/share/dotnet
ln -sf /usr/share/dotnet/dotnet /usr/local/bin/dotnet || true

# Clone MetricGuard
REGION="us-east-1"
set +x  # stop tracing — secret region
GH_TOKEN=\$(aws secretsmanager get-secret-value --secret-id metricguard/staging/github-token --region "\$REGION" --query SecretString --output text)
[ -z "\$GH_TOKEN" ] && { echo "ERROR: No GitHub token"; exit 1; }
export GONOSUMCHECK=* GONOSUMDB=* GOFLAGS=-mod=mod GOPRIVATE=github.com/*

cd /opt
GH_AUTH=\$(printf 'x-access-token:%s' "\$GH_TOKEN" | base64 | tr -d '\n')
# SHA-or-branch clone (round937 launcher post-mortem):
if [[ "${BRANCH}" =~ ^[a-f0-9]{7,40}$ ]]; then
  echo "=== MG_SCAN_BRANCH=${BRANCH} looks like a SHA — clone main + checkout ==="
  git clone \\
    -c http."https://github.com/".extraheader="AUTHORIZATION: basic \${GH_AUTH}" \\
    "https://github.com/Yossi-Cohen19/MetricGuard.git" || { echo "ERROR: MetricGuard clone failed"; exit 1; }
  cd MetricGuard || { echo "ERROR: cd MetricGuard failed after clone"; exit 1; }
  git checkout "${BRANCH}" || { echo "ERROR: git checkout ${BRANCH} failed"; exit 1; }
  HEAD_SHA=\$(git rev-parse HEAD)
  echo "=== MetricGuard HEAD at \${HEAD_SHA} (pinned to ${BRANCH}) ==="
else
  echo "=== MG_SCAN_BRANCH=${BRANCH} looks like a branch/tag — shallow clone --branch ==="
  git clone --depth 1 --branch ${BRANCH} \\
    -c http."https://github.com/".extraheader="AUTHORIZATION: basic \${GH_AUTH}" \\
    "https://github.com/Yossi-Cohen19/MetricGuard.git" || { echo "ERROR: MetricGuard clone failed for branch ${BRANCH}"; exit 1; }
  cd MetricGuard || { echo "ERROR: cd MetricGuard failed after clone"; exit 1; }
fi
unset GH_TOKEN GH_AUTH
set -x

[ "\$(pwd)" = "/opt/MetricGuard" ] || { echo "ERROR: expected CWD=/opt/MetricGuard, got \$(pwd) — venv path will be wrong"; exit 1; }

# Python venv + install
python3.11 -m venv .venv
source .venv/bin/activate
pip install -q --no-cache-dir --upgrade pip
pip install -q --no-cache-dir -e ".[pro]" || pip install -q --no-cache-dir -e ".[semgrep,rich]" || pip install -q --no-cache-dir -e .
echo "=== pip install done ==="

# Build Go SSA binary for Linux ARM64
export HOME=/root GOPATH=/opt/MetricGuard/.go GOMODCACHE=/opt/MetricGuard/.gomodcache GOCACHE=/opt/MetricGuard/.gocache
cd metricguard/scanners/deep_scan/go/analyzer && go build -o mg-go-ssa . 2>&1 || echo "WARN: Go SSA build failed"
cd /opt/MetricGuard

# Build TS SSA engine
cd /opt/MetricGuard/metricguard/scanners/deep_scan/typescript
npm ci --include=dev --ignore-scripts --no-audit --no-fund --silent || { echo "ERROR: TS SSA npm ci failed"; exit 1; }
npm run build --silent || { echo "ERROR: TS SSA build failed"; exit 1; }
git diff --exit-code -- mg-ts-taint.js propagators.js sinks.js sources.js ts_type_checker.js || { echo "ERROR: generated TS SSA JavaScript differs from the pinned commit"; exit 1; }
cd /opt/MetricGuard

# Build Java SSA engine
export JAVA_HOME=/usr/lib/jvm/java-21-amazon-corretto.aarch64
cd /opt/MetricGuard/metricguard/scanners/deep_scan/java
mvn clean package -q 2>&1 && cp target/mg-java-ssa-1.0.0.jar mg-java-ssa.jar || echo "WARN: Java SSA build failed"
cd /opt/MetricGuard

# Build C# SSA engine for Linux ARM64
cd /opt/MetricGuard/metricguard/scanners/deep_scan/csharp
dotnet publish -c Release --self-contained -r linux-arm64 \
  -p:PublishSingleFile=true -p:PublishReadyToRun=false \
  -o /tmp/mg-cs-ssa-publish 2>&1 && cp /tmp/mg-cs-ssa-publish/mg-cs-ssa . || echo "WARN: C# SSA build failed"
cd /opt/MetricGuard

export FORCE_COLOR=1 MG_FORCE_ENTERPRISE=1
export MG_JAVA_AUTO_RESOLVE_DEPS=1
echo "=== Engine ready: \$(metricguard --version) ==="

# ── Clone only this shard's repos ──────────────────────────────────
SHARD_REPOS=(
${SHARD_REPO_LIST})

# R956 Phase C — per-repo round956 commit pins (name=sha).
declare -A REPO_PIN_SHAS=(
  [spire]=7f3b7be45e939ec8689d554cf2a2e7da03a32487
  [pomerium]=a5edba5a6f65cb7b19ff5998b84f6e4155dcaa22
  [cadence]=212375eab3e149b2b41f724a68ba1a4756f51abc
  [spicedb]=50b2c8caf8e349cadf0edc3cffcc1a9e7d9e50f3
)

COLLISION_NAMES="flux queues operator agent charts connect"
REPOS_DIR="/opt/MetricGuard/repos"
mkdir -p "\$REPOS_DIR"

echo "=== Cloning \${#SHARD_REPOS[@]} repos for shard S${SHARD} ==="
SHAS_FILE=/tmp/repo_shas.json
echo "{" > "\$SHAS_FILE"
shas_first=1
for url in "\${SHARD_REPOS[@]}"; do
  name=\$(basename "\$url" .git)
  for collision in \$COLLISION_NAMES; do
    if [ "\$name" = "\$collision" ]; then
      org=\$(echo "\$url" | sed -E "s|.*github\.com/([^/]+)/.*|\1|")
      name="\${org}-\${collision}"
      break
    fi
  done
  dest="\$REPOS_DIR/\$name"
  if [ -d "\$dest/.git" ]; then
    echo "[SKIP] \$name"
  else
    echo "[CLONE] \$name (pinned) ..."
    git clone "\$url" "\$dest" || echo "[FAIL] \$name — clone failed"
    pin="\${REPO_PIN_SHAS[\$name]:-}"
    if [ -n "\$pin" ] && [ -d "\$dest/.git" ]; then
      git -C "\$dest" checkout -q "\$pin" || echo "[FAIL] \$name — checkout \$pin failed"
      echo "[PIN] \$name @ \$pin"
    fi
  fi
  if [ -d "\$dest/.git" ]; then
    sha=\$(git -C "\$dest" rev-parse HEAD 2>/dev/null || echo "unknown")
    if [ "\$shas_first" -eq 1 ]; then
      shas_first=0
    else
      echo "," >> "\$SHAS_FILE"
    fi
    printf '  "%s": "%s"' "\$name" "\$sha" >> "\$SHAS_FILE"
  fi
done
echo "" >> "\$SHAS_FILE"
echo "}" >> "\$SHAS_FILE"
echo "=== Repos cloned: \$(ls -d \$REPOS_DIR/*/ 2>/dev/null | wc -l), SHAs captured ==="
chown -R ec2-user:ec2-user /opt/MetricGuard

# ── Run scan ───────────────────────────────────────────────────────
echo "=== Starting r953+r954+r955 Combined shard S${SHARD} scan ==="
su - ec2-user -c "cd /opt/MetricGuard && source .venv/bin/activate && export PATH=/usr/local/go/bin:\$PATH GOMODCACHE=/opt/MetricGuard/.gomodcache GOCACHE=/opt/MetricGuard/.gocache FORCE_COLOR=1 FORCE_TERMINAL=1 TERM=xterm-256color TZ=Asia/Jerusalem MG_JAVA_AUTO_RESOLVE_DEPS=1 MG_JAVA_MAVEN_TIMEOUT=2400 && ${V8_ENV_PREFIX}${R934_ENV_PREFIX}MG_FORCE_ENTERPRISE=1 MG_SCAN_ROUND=${ROUND} MG_SCAN_TIMEOUT=${SCAN_TIMEOUT} script -qfc 'bash scripts/oss_scan_simple.sh ${WORKERS}' /dev/null"
SCAN_EXIT=\$?
echo "=== Scan exit: \${SCAN_EXIT} ==="

# ── Upload results ─────────────────────────────────────────────────
REPORT_DIR="/opt/MetricGuard/Reports/oss_${ROUND}"
REPORT_COUNT=\$(ls \${REPORT_DIR}/mg_*.json 2>/dev/null | wc -l)
if [ "\${REPORT_COUNT}" -eq 0 ]; then
  for candidate in /opt/MetricGuard/Reports/oss_*/; do
    c=\$(ls "\${candidate}"mg_*.json 2>/dev/null | wc -l)
    if [ "\${c}" -gt 0 ]; then
      REPORT_DIR="\${candidate%/}"
      REPORT_COUNT="\${c}"
      break
    fi
  done
fi
echo "=== Reports: \${REPORT_COUNT} in \${REPORT_DIR} ==="
if [ "\${REPORT_COUNT}" -gt 0 ]; then
  aws s3 sync \${REPORT_DIR}/ ${S3_BUCKET}/${ROUND}/shard-S${SHARD}/ --exclude "oss_round*/*" --region ${REGION}
  echo "SHARD_S${SHARD}_COMPLETE reports=\${REPORT_COUNT} commit=${GIT_COMMIT}" > /tmp/shard_done
else
  echo "SHARD_S${SHARD}_FAILED reports=0 exit=\${SCAN_EXIT} commit=${GIT_COMMIT}" > /tmp/shard_done
fi
aws s3 cp /var/log/metricguard-shard-S${SHARD}-active.log ${S3_BUCKET}/${ROUND}/shard-S${SHARD}/shard-S${SHARD}.log --region ${REGION}
if [ -f /tmp/repo_shas.json ]; then
  aws s3 cp /tmp/repo_shas.json ${S3_BUCKET}/${ROUND}/shard-S${SHARD}/repo_shas.json --region ${REGION}
fi
aws s3 cp /tmp/shard_done ${S3_BUCKET}/${ROUND}/shard-S${SHARD}/_DONE --region ${REGION}

echo "=== r953+r954+r955 Combined Shard S${SHARD} COMPLETE — shutting down ==="
shutdown -h now
USERDATA_EOF
)

  USER_DATA_BYTES=$(printf '%s' "$USER_DATA" | LC_ALL=C wc -c | tr -d '[:space:]')
  echo "  User data: ${USER_DATA_BYTES}/${USER_DATA_LIMIT_BYTES} bytes (budget ${USER_DATA_BUDGET_BYTES})"
  if [ "$USER_DATA_BYTES" -gt "$USER_DATA_BUDGET_BYTES" ]; then
    echo "ERROR: shard S${SHARD} user data exceeds its ${USER_DATA_BUDGET_BYTES}-byte budget (${USER_DATA_BYTES})." >&2
    exit 2
  fi
  if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
    continue
  fi

  INSTANCE_ID=$(aws ec2 run-instances \
    --region "$REGION" \
    --image-id "$AMI_ID" \
    --instance-type "$INSTANCE_TYPE" \
    --key-name "$KEY_NAME" \
    --security-group-ids "$SG_ID" \
    --subnet-id "$SUBNET_ID" \
    --associate-public-ip-address \
    ${PROFILE_ARN:+--iam-instance-profile "Arn=$PROFILE_ARN"} \
    --block-device-mappings "[{\"DeviceName\":\"/dev/xvda\",\"Ebs\":{\"VolumeSize\":${DISK_SIZE},\"VolumeType\":\"gp3\",\"Iops\":6000,\"Throughput\":400}}]" \
    --user-data "$USER_DATA" \
    --instance-initiated-shutdown-behavior terminate \
    --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-${ROUND}-combined-S${SHARD}},{Key=Round,Value=${ROUND}},{Key=Wave,Value=combined-r953-r954-r955}]" \
    --query 'Instances[0].InstanceId' \
    --output text 2>&1)

  if echo "$INSTANCE_ID" | grep -q "^i-"; then
    INSTANCE_IDS+=("$INSTANCE_ID")
    echo "  Launched: $INSTANCE_ID"
  else
    echo "  FAILED S${SHARD}: $INSTANCE_ID"
    FAILED_SHARDS+=("$SHARD")
  fi

  sleep 2  # stagger to avoid clone storms
done

if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
  echo "All Go Phase C user-data payloads fit their ${USER_DATA_BUDGET_BYTES}-byte budget."
  exit 0
fi

[ ${#FAILED_SHARDS[@]} -gt 0 ] && echo "WARNING: ${#FAILED_SHARDS[@]} shards failed: ${FAILED_SHARDS[*]}"

echo ""
echo "All ${NUM_SHARDS} r953+r954+r955 Combined instances launched. Waiting for IPs..."
sleep 15

mkdir -p "${HOME}/.metricguard"
cat > "${HOME}/.metricguard/current_scan" <<SIDECAR_EOF
ROUND=${ROUND}
REGION=${REGION}
KEY_NAME=${KEY_NAME}
NUM_SHARDS=4  # R956 Phase C Go canary — 1 repo/shard
SIDECAR_EOF
echo "Wrote ${HOME}/.metricguard/current_scan (used by .vscode/tasks.json — Tail All Shards)"

# Cost estimate at ~$0.60/hr spot for c7g.16xlarge × 28 shards.
# 5h estimated wall (vs r953-only 3.5h baseline).
HOURLY=$(printf '%.2f' $(echo "${NUM_SHARDS} * 0.60" | bc))
TOTAL=$(printf '%.2f' $(echo "${NUM_SHARDS} * 0.60 * 5" | bc))
echo ""
echo "================================================================"
echo "  MetricGuard ${ROUND} — r953+r954+r955 Combined (${NUM_SHARDS} shards)"
echo "  ${TOTAL_REPOS} repos | ${INSTANCE_TYPE} (64 vCPU, 128GB ARM64)"
echo "  Cost: ~\$0.60/hr × ${NUM_SHARDS} shards = ~\$${HOURLY}/hr | ~\$${TOTAL} total (5h est.)"
echo "================================================================"

ACTUAL_SHARDS=${#INSTANCE_IDS[@]}
declare -a SHARD_IPS
for i in $(seq 0 $((ACTUAL_SHARDS - 1))); do
  SHARD=$((i + 1))
  IID="${INSTANCE_IDS[$i]}"
  PUBLIC_IP=$(aws ec2 describe-instances \
    --region "$REGION" \
    --instance-ids "$IID" \
    --query 'Reservations[0].Instances[0].PublicIpAddress' \
    --output text 2>/dev/null || echo "pending")
  SHARD_IPS[$i]="$PUBLIC_IP"
  echo ""
  echo "  Shard S${SHARD}: ${IID} — ${PUBLIC_IP}"
  echo "    SSH: ssh -o StrictHostKeyChecking=no -i ~/.ssh/${KEY_NAME}.pem ec2-user@${PUBLIC_IP}"
  echo "    Log: sudo tail -f /var/log/metricguard-shard-S${SHARD}-active.log"
done

echo ""
echo "Tail logs:"
for i in $(seq 0 $((ACTUAL_SHARDS - 1))); do
  SHARD=$((i + 1))
  echo "  S${SHARD}: ssh -o StrictHostKeyChecking=no -o ServerAliveInterval=60 -o ServerAliveCountMax=10 -i ~/.ssh/${KEY_NAME}.pem ec2-user@${SHARD_IPS[$i]} \"sudo tail -f /var/log/metricguard-shard-S${SHARD}-active.log\""
done

echo ""
echo "Check done:  aws s3 ls ${S3_BUCKET}/${ROUND}/ --recursive | grep _DONE"
echo "Pull reports (JSON + executive .md + logs):"
echo "  aws s3 sync ${S3_BUCKET}/${ROUND}/ Reports/scans/${ROUND}/ --exclude '*_executive.md' --region ${REGION}   # JSON + logs only"
echo "  aws s3 sync ${S3_BUCKET}/${ROUND}/ Reports/scans/${ROUND}/ --region ${REGION}                              # everything incl. executive reports"
echo "Terminate:   aws ec2 terminate-instances --region ${REGION} --instance-ids ${INSTANCE_IDS[*]}"
