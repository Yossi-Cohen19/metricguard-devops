#!/bin/bash
# ──────────────────────────────────────────────────────────────────
# MetricGuard — Active Findings Scan (262 repos in repos_with_active_findings/ as of 2026-05-07)
# Sources: repos_with_active_findings/ (all A-Z subdirs)
# Languages: Go, Python, Java, C#, TypeScript, Rust, Elixir, Ruby,
#            Kotlin, Scala, C++, PHP, HCL, YAML, SQL, Shell, Swift...
# Uses c7g.16xlarge (64 vCPU, 128GB RAM) — ARM64 Graviton3
# 28 shards × 64 vCPU = 1,792 vCPU total
# Workers: 62 per shard (64 cores, 2 reserved for OS + SSA engines)
# Shard sizes: 11×10 + 17×9 (= 263 repos across 28 shards, evenly distributed
# by repo count after R908 zero-TP prune; LPT-by-wall-time deferred to next
# round once R908 actual elapsed times are measured for the new corpus)
# Est. wall time: ~2-4hr (mix of small exporters + huge monorepos)
# Disk: 400GB gp3 (large repos + clone + scan artifacts)
# Usage: bash scripts/ec2/open_ec2_active_findings_scan.sh [round_number]
# ──────────────────────────────────────────────────────────────────
set -uo pipefail

INSTANCE_TYPE="c7g.16xlarge"   # 64 vCPU, 128GB RAM, ARM64 Graviton3
KEY_NAME="metricguard-benchmark"
SUBNET_ID="subnet-REDACTED00000002"   # metricguard-staging-public-us-east-1b (1a capacity exhausted)
REGION="us-east-1"
NUM_SHARDS=2  # r952 re-canary: 2 shards for the 7 S15/S18-lost repos
WORKERS=62                     # 64 cores, 62 parallel scan workers
S3_BUCKET="s3://metricguard-mega-scans-REDACTED"
# R934 Sprint 6 v8 — round name is MANDATORY. The previous silent default
# `round72` caused repeated orphaned-instance incidents: a bare launch
# (no $1, no MG_SCAN_ROUND) named every shard `metricguard-round72-active-S*`,
# and when a shard hung past `shutdown -h now` it bled spot money for days
# under that placeholder name. Fail fast instead of defaulting.
ROUND="${1:-${MG_SCAN_ROUND:-}}"
if [ -z "${ROUND}" ]; then
  echo "ERROR: round name is required (no silent 'round72' default)." >&2
  echo "  Pass as positional arg OR set MG_SCAN_ROUND, e.g.:" >&2
  echo "    bash $0 round947-r934-sprint6-v8-baseline-\$(date +%Y%m%d-%H%M)" >&2
  echo "    MG_SCAN_ROUND=round947-... bash $0 round947-..." >&2
  exit 2
fi
BRANCH="${MG_SCAN_BRANCH:-main}"   # override with MG_SCAN_BRANCH=<branch-name> for non-main scans (e.g., r914-fix verification)
SCAN_TIMEOUT=14400             # R910 Fix 15: 4 hours/repo. Pre-R910 we hit 7200 on 5 short shards (S2/S3/S6/S7/S16) covering ~26 repos — aspnetcore, elasticsearch, grafana, ToolJet, ray, tensorflow, vllm and others.
DISK_SIZE=400                  # 400GB — large repos + clone depth
# R934 Sprint 6 v8 — boot-time hard-deadline watchdog. The ONLY auto-
# terminate path is the UserData reaching `shutdown -h now` at the end;
# a hung scan never gets there and the spot instance runs forever. This
# is a kernel-level `shutdown -h +N` armed at BOOT (before the scan), so
# the instance self-terminates no matter what wedges. 8h >> the ~2-4h
# expected shard wall (62-way parallel, 4h/repo cap) but << the 29-40h
# orphan range observed for round72. Override with MG_INSTANCE_MAX_MINUTES.
INSTANCE_MAX_MINUTES="${MG_INSTANCE_MAX_MINUTES:-480}"   # 480 min = 8h hard cap
VALIDATE_USER_DATA_ONLY="${MG_VALIDATE_USER_DATA_ONLY:-0}"
USER_DATA_LIMIT_BYTES=16384
USER_DATA_BUDGET_BYTES=14000
if [ "$VALIDATE_USER_DATA_ONLY" != "0" ] && [ "$VALIDATE_USER_DATA_ONLY" != "1" ]; then
  echo "ERROR: MG_VALIDATE_USER_DATA_ONLY must be 0 or 1." >&2
  exit 2
fi

# R934 Sprint 6 v8 Phase 2.5 — normalized-baseline gate. When
# MG_V8_DEMOTION_LOGIC=0 is set in the launcher env, every shard runs the
# scan with the Phase 5-8 v8 demotion paths gated OFF (the scanner still
# emits the v8 per-slot label_name + peer_labels shape, but classification
# stays at v7-final). This produces the "v8-emission shape, v7
# classification" baseline that scripts/audit/v8_yield_arithmetic.py diffs
# the post-v8 final scan against. Unset (default) => byte-identical
# production behaviour (the env prefix below is empty and the scan line is
# unchanged). NEVER set =0 for a scoring run — only for the baseline round.
V8_DEMOTION_LOGIC="${MG_V8_DEMOTION_LOGIC:-}"
if [ -n "${V8_DEMOTION_LOGIC}" ]; then
  V8_ENV_PREFIX="MG_V8_DEMOTION_LOGIC=${V8_DEMOTION_LOGIC} "
else
  V8_ENV_PREFIX=""
fi

# R934 Sprint 6 v8 Risk-1 mitigation (Codex 2026-06-08 plan PASS-WITH-RISK):
# the cluster-demote sidecar is gated by ``MG_R934_SIDECAR_AUDIT_MODE``.
# Internal MetricGuard EC2 audit runs SET this to ``1`` so the sidecar
# loads + the cluster gate fires.  Customer scans / launches without this
# var pinned default to OFF (sidecar returns empty frozenset).  This
# protects future customer repos from accidental file_path_shape overmatch
# on audited cluster_keys.  See Reports/audits/wave900_active_findings/
# r934/sprint6_v8/_hybrid_architecture_plan.md §6.5 Risk-1.
R934_SIDECAR_AUDIT_MODE="${MG_R934_SIDECAR_AUDIT_MODE:-}"
if [ -n "${R934_SIDECAR_AUDIT_MODE}" ]; then
  R934_ENV_PREFIX="MG_R934_SIDECAR_AUDIT_MODE=${R934_SIDECAR_AUDIT_MODE} "
else
  R934_ENV_PREFIX=""
fi

# ──────────────────────────────────────────────────────────────────
# 262 repos — all repos with confirmed active findings (post-R908: 47 zero-TP repos removed 2026-05-07)
# LPT-balanced by measured wall-time (round922; r921/r920 fallback for ML repos).
# Repacked 2026-05-23: projected makespan ~21.7m/shard (was 49.8m). See _shard_balance note.
# ──────────────────────────────────────────────────────────────────
REPOS=(
  # ── r952 re-canary RS1 (4) — S15 partial-shard loss (loop died mid-strimzi) ──
  "https://github.com/strimzi/strimzi-kafka-operator.git"
  "https://github.com/Netflix/zuul.git"
  "https://github.com/spring-projects/spring-batch.git"
  "https://github.com/uptrace/uptrace.git"
  # ── r952 re-canary RS2 (3) — S18 partial-shard loss (loop died mid-redwood) ──
  "https://github.com/tailscale/tailscale.git"
  "https://github.com/redwoodjs/redwood.git"
  "https://github.com/zalando/skipper.git"
)

# Only one confirmed basename collision across this repo set
COLLISION_NAMES="flux queues operator agent charts connect"

TOTAL_REPOS=${#REPOS[@]}
# Shard sizes regenerated by LPT repack 2026-05-23 (measured round922 times).
SHARD_SIZES=(4 3)
SHARD_STARTS=(0 4)

GIT_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo "unknown")
GIT_BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "unknown")

echo "================================================================"
echo "  MetricGuard Active Findings Scan Launcher"
echo "  Commit:  ${GIT_COMMIT} (${GIT_BRANCH})"
echo "  ${TOTAL_REPOS} repos across ${NUM_SHARDS} shards"
echo "  Instance: ${INSTANCE_TYPE} (64 vCPU, 128GB RAM, ARM64)"
echo "  Workers: ${WORKERS} | Timeout: ${SCAN_TIMEOUT}s/repo (2hr)"
echo "  S3 output: ${S3_BUCKET}/${ROUND}/"
echo "  Est. wall time: ~2-4hr"
if [ -n "${V8_DEMOTION_LOGIC}" ]; then
  echo "  MG_V8_DEMOTION_LOGIC=${V8_DEMOTION_LOGIC}  *** BASELINE GATE — NOT a scoring run ***"
fi
if [ -n "${R934_SIDECAR_AUDIT_MODE}" ]; then
  echo "  MG_R934_SIDECAR_AUDIT_MODE=${R934_SIDECAR_AUDIT_MODE}  *** R934 Sprint 6 v8 cluster-demote sidecar ENABLED (audit mode) ***"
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

shutdown -h +${INSTANCE_MAX_MINUTES} "MetricGuard watchdog: hard ${INSTANCE_MAX_MINUTES}m deadline" || true
( sleep $(( ${INSTANCE_MAX_MINUTES} * 60 + 120 )); /sbin/shutdown -h now; halt -f ) &

echo "=== MetricGuard ${ROUND} — Active Findings Shard S${SHARD}/${NUM_SHARDS} (${SHARD_COUNT} repos) ==="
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
# D3.9: disable shell tracing around the token fetch + clone so the GitHub
# token never lands in the shard log / CloudWatch. The token is passed to the
# private clone via a one-shot http.extraheader (NOT embedded in the URL and
# NOT written to a persistent global insteadOf), and is unset immediately after.
REGION="us-east-1"
set +x  # stop tracing — secret region
GH_TOKEN=\$(aws secretsmanager get-secret-value --secret-id metricguard/staging/github-token --region "\$REGION" --query SecretString --output text)
[ -z "\$GH_TOKEN" ] && { echo "ERROR: No GitHub token"; exit 1; }
export GONOSUMCHECK=* GONOSUMDB=* GOFLAGS=-mod=mod GOPRIVATE=github.com/*

cd /opt
GH_AUTH=\$(printf 'x-access-token:%s' "\$GH_TOKEN" | base64 | tr -d '\n')
# SHA-or-branch clone, per round937 launcher post-mortem:
# ``git clone --depth 1 --branch <ref>`` only accepts BRANCH/TAG names,
# not arbitrary SHAs.  Round937 failed when MG_SCAN_BRANCH=d4e82ec68 was
# passed: clone errored "fatal: Remote branch d4e82ec68 not found in
# upstream origin", the script CONTINUED, ``cd MetricGuard`` silently
# failed, and the venv was created at ``/opt/.venv`` instead of
# ``/opt/MetricGuard/.venv`` — every shard failed with exit=1.
#
# Fix: probe the ref shape and branch the clone strategy.  A 7-40 char
# hex string is treated as a SHA (fetch + checkout); anything else is a
# branch/tag and uses the original shallow --branch path.  Both paths
# fail-fast on missing MetricGuard directory afterwards so a regression
# surfaces immediately instead of cascading.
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
set -x  # resume tracing — secret no longer in scope

# Defensive guard: we MUST be in /opt/MetricGuard at this point so that
# the venv lands at /opt/MetricGuard/.venv (matched at scan time by the
# ``cd /opt/MetricGuard && source .venv/bin/activate`` step below).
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
# R918 FIX #20: auto-resolve Maven deps for Java SSA on EC2. Pre-R918 the
# round917+918 corpus had 8 Java repos (strimzi-kafka-operator, dubbo,
# risingwave/java×3, yugabyte-db×2, vitess/java) emit a warning
# "pom.xml present without target/dependency/ — set MG_JAVA_AUTO_RESOLVE_DEPS=1"
# and skip SSA entirely on those modules. EC2 has Maven installed (line above)
# and unlimited build time, so the recall trade is worth the few-minute
# ``mvn dependency:copy-dependencies`` step.
export MG_JAVA_AUTO_RESOLVE_DEPS=1
echo "=== Engine ready: \$(metricguard --version) ==="

# ── Clone only this shard's repos ──────────────────────────────────
SHARD_REPOS=(
${SHARD_REPO_LIST})

COLLISION_NAMES="flux queues operator agent charts connect"
REPOS_DIR="/opt/MetricGuard/repos"
mkdir -p "\$REPOS_DIR"

echo "=== Cloning \${#SHARD_REPOS[@]} repos for shard S${SHARD} ==="
# R934 Sprint 1 Lane G — capture per-shard repo HEAD SHAs into
# repo_shas.json so round94X+ scorecards / ledger xrefs can bind to
# the exact commit each repo was scanned at.  Eliminates the
# snippet-match fallback the ledger sync had to use for round941+.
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
    echo "[CLONE] \$name ..."
    git clone --depth 1 "\$url" "\$dest" || echo "[FAIL] \$name — clone failed"
  fi
  # Record the HEAD SHA whether the clone was new or pre-existing.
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
echo "=== Starting Active Findings shard S${SHARD} scan ==="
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
# R934 Sprint 1 Lane G — sync per-shard repo HEAD SHAs sidecar.
if [ -f /tmp/repo_shas.json ]; then
  aws s3 cp /tmp/repo_shas.json ${S3_BUCKET}/${ROUND}/shard-S${SHARD}/repo_shas.json --region ${REGION}
fi
aws s3 cp /tmp/shard_done ${S3_BUCKET}/${ROUND}/shard-S${SHARD}/_DONE --region ${REGION}

echo "=== Active Findings Shard S${SHARD} COMPLETE — shutting down ==="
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
    --instance-market-options '{"MarketType":"spot","SpotOptions":{"SpotInstanceType":"one-time"}}' \
    --key-name "$KEY_NAME" \
    --security-group-ids "$SG_ID" \
    --subnet-id "$SUBNET_ID" \
    --associate-public-ip-address \
    ${PROFILE_ARN:+--iam-instance-profile "Arn=$PROFILE_ARN"} \
    --block-device-mappings "[{\"DeviceName\":\"/dev/xvda\",\"Ebs\":{\"VolumeSize\":${DISK_SIZE},\"VolumeType\":\"gp3\",\"Iops\":6000,\"Throughput\":400}}]" \
    --user-data "$USER_DATA" \
    --instance-initiated-shutdown-behavior terminate \
    --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-${ROUND}-active-S${SHARD}},{Key=Round,Value=${ROUND}},{Key=Wave,Value=active}]" \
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
  echo "All R952 re-canary user-data payloads fit their ${USER_DATA_BUDGET_BYTES}-byte budget."
  exit 0
fi

[ ${#FAILED_SHARDS[@]} -gt 0 ] && echo "WARNING: ${#FAILED_SHARDS[@]} shards failed: ${FAILED_SHARDS[*]}"

echo ""
echo "All ${NUM_SHARDS} Active Findings instances launched. Waiting for IPs..."
sleep 15

# Sidecar for .vscode/tasks.json — lets the "Tail All Shards" task resolve IPs by tag.
mkdir -p "${HOME}/.metricguard"
cat > "${HOME}/.metricguard/current_scan" <<SIDECAR_EOF
ROUND=${ROUND}
REGION=${REGION}
KEY_NAME=${KEY_NAME}
NUM_SHARDS=${NUM_SHARDS}
SIDECAR_EOF
echo "Wrote ${HOME}/.metricguard/current_scan (used by .vscode/tasks.json — Tail All Shards)"

HOURLY=$(printf '%.2f' $(echo "${NUM_SHARDS} * 0.60" | bc))
TOTAL=$(printf '%.2f' $(echo "${NUM_SHARDS} * 0.60 * 3.5" | bc))
echo ""
echo "================================================================"
echo "  MetricGuard ${ROUND} — Active Findings (${NUM_SHARDS} shards)"
echo "  ${TOTAL_REPOS} repos | ${INSTANCE_TYPE} (64 vCPU, 128GB ARM64)"
echo "  Cost: ~\$0.60/hr × ${NUM_SHARDS} shards = ~\$${HOURLY}/hr | ~\$${TOTAL} total (3.5hr est.)"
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
