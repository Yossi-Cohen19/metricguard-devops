#!/bin/bash
# ──────────────────────────────────────────────────────────────────
# MetricGuard — Active Findings Scan (CANONICAL, active corpus: 437 repos)
# Source: repos_with_active_findings/ — the consolidated full active-findings
#   corpus (formerly the r953 + r954_part2 + r955_part3 subset trees, merged
#   2026-06-17 per CLAUDE.md § Source-binding). Dedup by repo name.
#
# 2026-06-20: promoted to the canonical name `open_ec2_active_findings_scan.sh`.
# The previous 263-repo subset launcher (pre-r953 corpus) is archived at
#   scripts/ec2/archive/open_ec2_active_findings_scan_263repo_legacy.sh
# Use THIS script for any full active-findings corpus scan / canary.
#
# Languages: Go, Python, Java, C#, TypeScript, Rust, Elixir, Ruby,
#            Kotlin, Scala, C++, PHP, HCL, YAML, SQL, Shell, Swift...
# Uses c7g.8xlarge (32 vCPU, 64GB RAM) — ARM64 Graviton3.
# 40 shards × 32 vCPU = 1,280 vCPU total (fits the 2,600-vCPU spot quota).
# Workers: 30 per shard (32 cores, 2 reserved for OS + SSA engines).
# Sharding: LPT (longest-processing-time) bin-packing by per-repo measured
#   EC2 scan time (REPO_WEIGHTS_SEC; verification box, earlier round-1058
#   attempt, round 1057). See the regeneration recipe above the table.
#   Regenerate whenever a box or round adds measurements.
#   Repos scan SEQUENTIALLY within a shard, so a
#   shard's wall == sum of its repos' scan times; LPT assigns each repo
#   (heaviest first) to the currently-lightest shard. Deterministic (stable
#   sort + lowest-index tie-break) so an MG_ONLY_SHARDS rescue relaunch
#   reproduces the identical shard composition. NUM_SHARDS stays a one-line
#   knob — LPT re-packs for any count.
#
# WHY 40 × c7g.8xlarge (RULED, Yossi 2026-08-04, round1044+; supersedes the
#   2026-07-29 "28 stays" ruling which bound the 16xlarge shape): cheaper
#   spot fleet — 40 × 8xlarge costs ~29% less per hour than 28 × 16xlarge
#   while keeping MORE shards for repository isolation / failure blast
#   radius. Unsplittable heavy repos dominate the makespan; inspect the current
#   MG_PRINT_SPLIT forecast because their identities change with classifier cost.
#   Extra shards can cost idle time without reducing the heaviest repo's wall.
#   The aggregators/monitors are
#   shard-count-agnostic (per-shard exact `_DONE` keys; census tools glob
#   shard dirs) — the only shard-count authority is NUM_SHARDS here; keep
#   monitoring expectations in sync with it (40 `_DONE` markers expected).
#   The MG_PRINT_SPLIT "fewer shards would be cheaper" WARN remains expected
#   and is NOT a defect.
#   Preview the plan WITHOUT launching (prints the floor + spread):
#   MG_PRINT_SPLIT=1 bash scripts/ec2/open_ec2_active_findings_scan.sh <round>
#   Required before a fleet launch: render and size every shard without AWS:
#   MG_VALIDATE_USER_DATA_ONLY=1 MG_SCAN_BRANCH=<full-sha> \
#     bash scripts/ec2/open_ec2_active_findings_scan.sh <fresh-round>
#   Add MG_USER_DATA_REPORT=/tmp/user-data.tsv for a machine-readable table.
# The sourced shard helper is required in the exact pinned checkout. Historical
# pins 33fb4db65, 57cccf687, 87d9bdc85, and b23a5dec4 predate that helper; the
# in-user-data readability guard below makes those launcher/engine mismatches
# fail loudly before ``source`` rather than hanging or uploading a false green.
# Est. scan wall: use MG_PRINT_SPLIT with the current cost-based weights,
#   plus clone/build/bootstrap time. Historical 1.3-1.8h estimates are stale.
# Disk: 400GB gp3 (large repos + clone + scan artifacts).
# Usage: bash scripts/ec2/open_ec2_active_findings_scan.sh [round_number]
# ──────────────────────────────────────────────────────────────────
set -uo pipefail

CHECKED_PRIOR_ATTEMPT=""
CHECKED_SEQUENCE=""
ORIGINAL_REPOS_FILE=""
if [ "$#" -eq 4 ] && [ "$2" = "--recover-from" ]; then
  CHECKED_PRIOR_ATTEMPT="$3"
  CHECKED_SEQUENCE="$4"
  if ! [[ "$CHECKED_PRIOR_ATTEMPT" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ &&
          "$CHECKED_SEQUENCE" =~ ^[1-9][0-9]{9,19}$ ]]; then
    echo "ERROR: --recover-from needs a prior shard attempt and the next sequence base." >&2
    exit 2
  fi
elif [ "$#" -eq 3 ] && [ "$2" = "--supplement-from" ]; then
  ORIGINAL_REPOS_FILE="$3"
  if [ -z "${MG_REPOS_FILE:-}" ] || [ -n "${MG_ONLY_SHARDS:-}" ] || [ ! -r "$ORIGINAL_REPOS_FILE" ]; then
    echo "ERROR: --supplement-from needs the original corpus file and MG_REPOS_FILE and cannot recover shards." >&2
    exit 2
  fi
elif [ "$#" -gt 1 ]; then
  echo "ERROR: launcher accepts a round and either --recover-from attempt sequence or --supplement-from original-corpus." >&2
  exit 2
fi

# Customer-shape overrides (round-1012c): MG_INSTANCE_TYPE + MG_WORKERS let a
# leg run on customer-sized hardware (e.g. c7g.2xlarge @ 6 workers ≈ a beefy
# CI runner) to measure customer-perceived scan wall. Defaults unchanged.
INSTANCE_TYPE="${MG_INSTANCE_TYPE:-c7g.8xlarge}"   # 32 vCPU, 64GB RAM, ARM64 Graviton3 (Yossi 2026-08-04: cheaper spot)
KEY_NAME="metricguard-benchmark"
# Explicit placement diversity for a targeted Spot diagnostic. These three
# same-VPC public subnets were verified with an active IGW route; do not accept
# arbitrary/private subnet IDs. The default remains the original 1a subnet.
SUBNET_SPREAD="${MG_SCAN_SUBNET_SPREAD-0}"
case "$SUBNET_SPREAD" in
  0|1) ;;
  *) echo "ERROR: MG_SCAN_SUBNET_SPREAD must be 0 or 1." >&2; exit 2 ;;
esac
if [ "$SUBNET_SPREAD" = "1" ] && [ "${MG_SCAN_SUBNET_ID+x}" = "x" ]; then
  echo "ERROR: MG_SCAN_SUBNET_SPREAD=1 cannot be combined with MG_SCAN_SUBNET_ID." >&2
  echo "For recovery placement, unset spread (or set 0) and set MG_SCAN_SUBNET_ID." >&2
  exit 2
fi
SCAN_SUBNET_IDS=(subnet-REDACTED00000001 subnet-REDACTED00000002 subnet-REDACTED00000003)
SCAN_SUBNET_AZS=(us-east-1a us-east-1b us-east-1c)
SUBNET_ID="${MG_SCAN_SUBNET_ID:-subnet-REDACTED00000001}"
case "$SUBNET_ID" in
  subnet-REDACTED00000001|subnet-REDACTED00000002|subnet-REDACTED00000003) ;;
  *) echo "ERROR: MG_SCAN_SUBNET_ID must be one of the three verified public scan subnets." >&2; exit 2 ;;
esac
# Placement depends on the original shard number, including MG_ONLY_SHARDS
# recovery. Explicit recovery placement can choose any verified subnet with
# spread disabled; subnet/AZ are operational metadata, not recovery identity.
select_shard_subnet() {
  local _subnet_index
  if [ "$SUBNET_SPREAD" = "1" ]; then
    _subnet_index=$(( ($1 - 1) % 3 ))
  else
    case "$SUBNET_ID" in
      subnet-REDACTED00000001) _subnet_index=0 ;;
      subnet-REDACTED00000002) _subnet_index=1 ;;
      subnet-REDACTED00000003) _subnet_index=2 ;;
    esac
  fi
  SHARD_SUBNET_ID="${SCAN_SUBNET_IDS[$_subnet_index]}"
  SHARD_AZ="${SCAN_SUBNET_AZS[$_subnet_index]}"
}
# Opt-in on-demand market for long shards. A shard whose planned load (the
# REPO_WEIGHTS_SEC sum shown as "~Nm est scan") is at least this many minutes
# launches without --instance-market-options; others stay one-time spot.
# Unset or empty keeps every shard spot with byte-identical run-instances argv
# and user data. Spot reclaims long shards (4 of 6 in 1-4 h, us-east-1a,
# 2026-11-02); the on-demand Standard quota is 600 vCPU (18 x c7g.8xlarge).
ONDEMAND_MIN_EST_MINUTES="${MG_ONDEMAND_MIN_EST_MINUTES:-}"
if [ -n "$ONDEMAND_MIN_EST_MINUTES" ] && ! [[ "$ONDEMAND_MIN_EST_MINUTES" =~ ^[1-9][0-9]{0,5}$ ]]; then
  echo "ERROR: MG_ONDEMAND_MIN_EST_MINUTES must be empty or an integer from 1 to 999999." >&2
  exit 2
fi
# Cost-line constants (USD per instance-hour). ON-DEMAND: c7g.8xlarge Linux
# on-demand list price in us-east-1 as recorded 2026-11-03 (no live price API
# call). SPOT: the launcher's existing flat spot estimate, unchanged.
ONDEMAND_HOURLY_USD="1.1562"
SPOT_HOURLY_USD="0.60"
# Instance reserves in minutes, named once: bootstrap, engine clone/build and
# source clones before the first scan (the weights manifest's
# bootstrap_clone_build_reserve_seconds), and the final upload before the deadline.
BOOTSTRAP_RESERVE_MINUTES=60
UPLOAD_RESERVE_MINUTES=2
# Weight for repos outside the corpus weight table (e.g. canary-only repos).
# A launch refuses any unsized repo unless this gives it a weight.
UNSIZED_REPO_SECONDS="${MG_UNSIZED_REPO_SECONDS:-}"
if [ -n "$UNSIZED_REPO_SECONDS" ] && ! [[ "$UNSIZED_REPO_SECONDS" =~ ^[1-9][0-9]{0,6}$ ]]; then
  echo "ERROR: MG_UNSIZED_REPO_SECONDS must be empty or a positive integer of seconds." >&2
  exit 2
fi
REGION="us-east-1"
NUM_SHARDS=40
WORKERS="${MG_WORKERS:-30}"   # 32 vCPU - 2 reserved for OS + SSA engines
S3_BUCKET="s3://metricguard-mega-scans-REDACTED"
S3_BUCKET_NAME="${S3_BUCKET#s3://}"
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
if ! [[ "${ROUND}" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]]; then
  echo "ERROR: round name contains unsupported characters." >&2
  exit 2
fi
BRANCH="${MG_SCAN_BRANCH:-}"
if ! [[ "${BRANCH}" =~ ^[0-9a-fA-F]{40}$ ]]; then
  echo "ERROR: MG_SCAN_BRANCH must be a full 40-hex commit SHA." >&2
  exit 2
fi
# Normalize once so local validation, remote checkout, S3 markers, and EC2 tags
# all carry one exact engine identity.
BRANCH="$(printf '%s' "${BRANCH}" | tr 'A-F' 'a-f')"
# Keep an unset override distinct from an explicit value in launch receipts.
# Validate before rendering or any AWS preflight; empty is not an unset value.
SOURCE_NAMESPACE_MEMO="${MG_SOURCE_NAMESPACE_MEMO-default}"
case "$SOURCE_NAMESPACE_MEMO" in
  0|1) SOURCE_NAMESPACE_MEMO_ENV="export MG_SOURCE_NAMESPACE_MEMO=${SOURCE_NAMESPACE_MEMO}" ;;
  default)
    [ "${MG_SOURCE_NAMESPACE_MEMO+x}" != "x" ] || {
      echo "ERROR: MG_SOURCE_NAMESPACE_MEMO must be 0 or 1 when set." >&2; exit 2;
    }
    SOURCE_NAMESPACE_MEMO_ENV="unset MG_SOURCE_NAMESPACE_MEMO" ;;
  *) echo "ERROR: MG_SOURCE_NAMESPACE_MEMO must be 0 or 1 when set." >&2; exit 2 ;;
esac
# A correction-lane canary must exercise an unpushed commit without weakening
# the pinned-SHA contract. When set, the immutable git bundle is fetched from
# S3, hash-verified, and used only to materialize BRANCH after the ordinary
# authenticated repository clone. Full rounds normally leave both empty.
ENGINE_BUNDLE_S3_URI="${MG_ENGINE_BUNDLE_S3_URI:-}"
ENGINE_BUNDLE_SHA256="${MG_ENGINE_BUNDLE_SHA256:-}"
if [ -n "$ENGINE_BUNDLE_S3_URI" ] || [ -n "$ENGINE_BUNDLE_SHA256" ]; then
  if ! [[ "$ENGINE_BUNDLE_S3_URI" =~ ^s3://[^[:space:]]+$ ]] || \
     ! [[ "$ENGINE_BUNDLE_SHA256" =~ ^[0-9a-fA-F]{64}$ ]]; then
    echo "ERROR: engine bundle override requires an s3:// URI and 64-hex SHA-256." >&2
    exit 2
  fi
fi
ENGINE_BUNDLE_BOOTSTRAP=""
if [ -n "$ENGINE_BUNDLE_S3_URI" ]; then
  ENGINE_BUNDLE_BOOTSTRAP=$(cat <<BUNDLE_EOF
aws s3 cp "$ENGINE_BUNDLE_S3_URI" /tmp/mg.bundle --region "\$REGION" --only-show-errors
echo "$ENGINE_BUNDLE_SHA256  /tmp/mg.bundle" | sha256sum -c -
git fetch /tmp/mg.bundle "\$ENGINE_REV"
BUNDLE_EOF
)
fi
# D20 opt-in warm-~/.m2 lane; empty (default) disables it. Default-init is
# load-bearing under `set -u`: a bare ${MG_M2_S3_CACHE} inside the unquoted
# user-data heredoc would abort the heredoc CAPTURE and silently launch
# every shard with EMPTY user-data (adversarial-review BLOCKER, lane-5).
MG_M2_S3_CACHE="${MG_M2_S3_CACHE:-}"
# Per-repo scan timeout (4h). Pre-R910 we hit 7200 on shards covering huge
# monorepos (aspnetcore, elasticsearch, grafana, ToolJet, ray, tensorflow,
# vllm, …); the combined corpus pulls in even more (apache/spark, dotnet/
# runtime, kubernetes/kubernetes, polkadot-sdk, etc.) so the 4h cap stays.
SCAN_TIMEOUT="${MG_SCAN_TIMEOUT:-14400}"
DISK_SIZE=400
# The hard deadline is mandatory, including two minutes for partial upload.
# Its shutdown arm remains alive after _DONE until the machine terminates.
INSTANCE_MAX_MINUTES="${MG_INSTANCE_MAX_MINUTES:-600}"
if ! [[ "$INSTANCE_MAX_MINUTES" =~ ^[1-9][0-9]*$ ]] || [ "$INSTANCE_MAX_MINUTES" -lt 3 ]; then
  echo "ERROR: MG_INSTANCE_MAX_MINUTES must be at least 3 (including upload reserve)." >&2
  exit 2
fi
# Emit per-phase scanner timing by default for EC2 corpus rounds. Override with
# MG_SCAN_PHASE_TIMING=0 only for intentionally quiet runs.
SCAN_PHASE_TIMING="${MG_SCAN_PHASE_TIMING:-1}"
# Process digests default on for corpus rounds; explicit zero omits the digest.
# Structured guard heartbeats always ride the existing uploader, without argv.
PROCESS_HEARTBEAT_OPT_IN="${MG_EC2_PROCESS_HEARTBEAT:-1}"
if [ "$PROCESS_HEARTBEAT_OPT_IN" != "0" ] && [ "$PROCESS_HEARTBEAT_OPT_IN" != "1" ]; then
  echo "ERROR: MG_EC2_PROCESS_HEARTBEAT must be 0 or 1." >&2
  exit 2
fi
PROCESS_HEARTBEAT_BOOTSTRAP=""
if [ "$PROCESS_HEARTBEAT_OPT_IN" = "1" ]; then
  PROCESS_HEARTBEAT_BOOTSTRAP=": > /run/mg_ec2_process_heartbeat_enabled"
fi
# The scanner auto-tunes TS project fanout from process-visible CPU and memory,
# so corpus hosts and customer machines use the same bounded policy. This is an
# optional explicit override for controlled experiments and emergency rollback.
TS_SSA_PROJECT_PARALLEL="${MG_TS_SSA_PROJECT_PARALLEL:-}"
if [ -n "$TS_SSA_PROJECT_PARALLEL" ] && ! [[ "$TS_SSA_PROJECT_PARALLEL" =~ ^[1-9][0-9]*$ ]]; then
  echo "ERROR: MG_TS_SSA_PROJECT_PARALLEL must be empty or a positive decimal integer." >&2
  exit 2
fi
# Validate before rendering because the value crosses two shell boundaries.
TS_SSA_HEAP_EXPORT=""
if [ "${MG_TS_SSA_MAX_OLD_SPACE_MB+x}" = "x" ]; then
  if ! [[ "$MG_TS_SSA_MAX_OLD_SPACE_MB" =~ ^[1-9][0-9]{3,4}$ ]] ||
     [ "$MG_TS_SSA_MAX_OLD_SPACE_MB" -lt 1024 ] || [ "$MG_TS_SSA_MAX_OLD_SPACE_MB" -gt 32768 ]; then
    echo "ERROR: MG_TS_SSA_MAX_OLD_SPACE_MB must be a decimal integer from 1024 to 32768 when set." >&2
    exit 2
  fi
  TS_SSA_HEAP_EXPORT="export MG_TS_SSA_MAX_OLD_SPACE_MB=$MG_TS_SSA_MAX_OLD_SPACE_MB"$'\n'
fi
# Render and byte-check every shard payload without creating instances. EC2
# rejects user data above 16 KiB; use this preflight whenever bootstrap content
# changes so a launch cannot fail shard-by-shard after capacity is requested.
VALIDATE_USER_DATA_ONLY="${MG_VALIDATE_USER_DATA_ONLY:-0}"
if [ "$VALIDATE_USER_DATA_ONLY" != "0" ] && [ "$VALIDATE_USER_DATA_ONLY" != "1" ]; then
  echo "ERROR: MG_VALIDATE_USER_DATA_ONLY must be 0 or 1." >&2
  exit 2
fi
# Opt in to monitoring a targeted or partial launch using its accepted shards.
# Every launch the checked runbook prints opts in (round_two_step_check.py).
TRACK_CURRENT_SCAN="${MG_TRACK_CURRENT_SCAN:-0}"
if [ "$TRACK_CURRENT_SCAN" != "0" ] && [ "$TRACK_CURRENT_SCAN" != "1" ]; then
  echo "ERROR: MG_TRACK_CURRENT_SCAN must be 0 or 1." >&2
  exit 2
fi
PRINT_SPLIT_JSON="${MG_PRINT_SPLIT_JSON:-}"
if [ -n "$PRINT_SPLIT_JSON" ] && [ -z "${MG_PRINT_SPLIT:-}" ]; then
  echo "ERROR: MG_PRINT_SPLIT_JSON requires MG_PRINT_SPLIT=1." >&2
  exit 2
fi
USER_DATA_REPORT="${MG_USER_DATA_REPORT:-}"
USER_DATA_DIR="${MG_USER_DATA_DIR:-}"
if [ -n "$USER_DATA_DIR" ]; then
  [ "$VALIDATE_USER_DATA_ONLY" = "1" ] || { echo "ERROR: MG_USER_DATA_DIR requires validation-only." >&2; exit 2; }
fi
if [ -n "$USER_DATA_REPORT" ] && [ "$VALIDATE_USER_DATA_ONLY" != "1" ]; then
  echo "ERROR: MG_USER_DATA_REPORT requires MG_VALIDATE_USER_DATA_ONLY=1." >&2
  exit 2
fi
USER_DATA_LIMIT_BYTES=16384
# The same stdlib guard must exist BEFORE clone. Its compressed source costs
# ~7KB; retain a separate budget below EC2's hard 16KiB ceiling.
USER_DATA_INTERNAL_BUDGET_BYTES=15000
USER_DATA_WARNING_PERCENT=90
# Ceiling of limit * 90%, so the warning starts at the first integer byte that
# reaches the configured percentage without weakening the EC2 hard stop.
USER_DATA_WARNING_BYTES=$((
  (USER_DATA_LIMIT_BYTES * USER_DATA_WARNING_PERCENT + 99) / 100
))

# The checker compares this interpreter receipt in both the render and its
# guarded launch command. The paths here are local and never enter user data.
LAUNCH_PYTHON=$(command -v python3) || { echo "ERROR: python3 is missing from PATH." >&2; exit 2; }
PYTHON_ID=$("$LAUNCH_PYTHON" -I -B -c 'import hashlib,json,os,pathlib,sys; p=os.path.realpath(sys.executable); print(json.dumps([p,sys.version,hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()]))') || {
  echo "ERROR: cannot hash the launch interpreter ($LAUNCH_PYTHON)." >&2
  exit 2
}
if ! [[ "$PYTHON_ID" =~ ,\ \"[0-9a-f]{64}\"\]$ ]]; then
  echo "ERROR: invalid SHA-256 in the launch interpreter receipt ($LAUNCH_PYTHON)." >&2
  exit 2
fi
printf 'Launcher Python: %s\n' "$PYTHON_ID"

# Embed the actual guard, rather than a second bootstrap implementation.
GUARD_PAYLOAD=$("$LAUNCH_PYTHON" -I -B - "$(dirname "$0")/stall_guard.py" <<'PY'
import ast, base64, pathlib, sys, bz2

# Type annotations are diagnostic-only here. Omit them from the embedded
# bootstrap to retain the existing user-data headroom; keep executable bodies.
class Bootstrap(ast.NodeTransformer):
    def visit_FunctionDef(self, node):
        self.generic_visit(node)
        node.returns = None
        for arg in [*node.args.posonlyargs, *node.args.args, *node.args.kwonlyargs]:
            arg.annotation = None
        for arg in (node.args.vararg, node.args.kwarg):
            if arg is not None:
                arg.annotation = None
        return node

    def visit_AnnAssign(self, node):
        return ast.copy_location(
            ast.Assign(targets=[node.target], value=node.value) if node.value is not None else ast.Pass(), node,
        )

tree = Bootstrap().visit(ast.parse(pathlib.Path(sys.argv[1]).read_text()))
tree.body = [node for node in tree.body if not (
    isinstance(node, ast.ImportFrom) and node.module in ("typing", "__future__")
)]
# Bootstrap never serves CLI help. Omit documentation strings as well as
# annotations; retain every executable statement and the unchanged hard cap.
for node in ast.walk(tree):
    if (isinstance(node, (ast.Module, ast.FunctionDef, ast.ClassDef)) and node.body
            and isinstance(node.body[0], ast.Expr)
            and isinstance(node.body[0].value, ast.Constant)
            and isinstance(node.body[0].value.value, str)):
        node.body = node.body[1:] or [ast.Pass()]
source = ast.unparse(tree)
print(base64.b85encode(bz2.compress(source.encode(), 9)).decode())
PY
) || exit 2
for _guard_limit in MG_REPO_IDLE_SECONDS MG_BOOT_IDLE_SECONDS MG_BOOT_MAX_SECONDS \
  MG_CLONE_IDLE_SECONDS MG_CLONE_MAX_SECONDS MG_BUILD_IDLE_SECONDS MG_BUILD_MAX_SECONDS; do
  _guard_value="${!_guard_limit:-}"
  if [ -n "$_guard_value" ] && ! [[ "$_guard_value" =~ ^[1-9][0-9]*$ ]]; then
    echo "ERROR: $_guard_limit must be a positive integer." >&2; exit 2
  fi
done
if ! [[ "$SCAN_TIMEOUT" =~ ^[1-9][0-9]*$ ]]; then
  echo "ERROR: MG_SCAN_TIMEOUT must be a positive integer." >&2; exit 2
fi
ATTEMPT_ID="${MG_SCAN_ATTEMPT_ID:-$(date -u +%Y%m%dT%H%M%SZ)-$$}"
if ! [[ "$ATTEMPT_ID" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]]; then
  echo "ERROR: MG_SCAN_ATTEMPT_ID contains unsupported characters." >&2
  exit 2
fi
if [ "${MG_EC2_UPLOAD:-0}" != "0" ]; then
  echo "ERROR: MG_EC2_UPLOAD is disabled for provenance-gated fleet runs; " \
    "per-repository upload occurs before shard completion." >&2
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

# ──────────────────────────────────────────────────────────────────
# 437 repos — union of repos_with_active_findings_r953/+_r954_part2/+_r955_part3/
# minus the ratified exclusion manifest (16 basenames) and the R-1 duplicate-tree
# dedupe (armon-go-metrics, zeebe). Dedup by repo name (case-sensitive). LPT
# rebalances the actual shards below; the "── S<n> (N) ──" inline block headers
# preserve origin/legacy provenance ONLY — their counts are historical and are
# NOT the shard plan (use MG_PRINT_SPLIT=1 for the real plan).
# ──────────────────────────────────────────────────────────────────
REPOS=(
  # ── LPT seed: kibana (~0h59m scan) ──
  "https://github.com/elastic/kibana.git"  # r955_part3
  # ── S3 (17) — proj 0h49m scan — ANCHOR: AppMetrics ──
  "https://github.com/AppMetrics/AppMetrics.git"  # r953
  "https://github.com/DataDog/browser-sdk.git"  # r954_part2
  "https://github.com/certbot/certbot.git"  # r955_part3
  "https://github.com/prometheus/client_golang.git"  # r955_part3
  "https://github.com/grafana/k6.git"  # r955_part3
  "https://github.com/influxdata/kapacitor.git"  # r953
  "https://github.com/m3db/m3.git"  # r953
  "https://github.com/moodle/moodle.git"  # r954_part2
  "https://github.com/Arize-ai/phoenix.git"  # r953
  "https://github.com/PrefectHQ/prefect.git"  # r954_part2
  "https://github.com/RasaHQ/rasa.git"  # r954_part2
  "https://github.com/envoyproxy/ratelimit.git"  # r953
  "https://github.com/getsentry/sentry-python.git"  # r954_part2
  "https://github.com/sst/sst.git"  # r955_part3
  "https://github.com/xtdb/xtdb.git"  # r954_part2
  "https://github.com/openzipkin/zipkin.git"  # r954_part2
  # ── S4 (17) — proj 0h49m scan — ANCHOR: agent ──
  "https://github.com/grafana/agent.git"  # r953
  "https://github.com/bitnami/charts.git"  # r953
  "https://github.com/cyclops-ui/cyclops.git"  # r955_part3
  "https://github.com/apache/dubbo.git"  # r953
  "https://github.com/BerriAI/litellm.git"  # r953
  "https://github.com/google/mtail.git"  # r954_part2
  "https://github.com/hashicorp/nomad-autoscaler.git"  # r953
  "https://github.com/VictoriaMetrics/operator.git"  # r953
  "https://github.com/prometheus/prometheus.git"  # r953
  "https://github.com/crossplane/provider-aws.git"  # r954_part2
  "https://github.com/apache/rocketmq-connect.git"  # r954_part2
  "https://github.com/microsoft/semantic-kernel.git"  # r953
  "https://github.com/syncthing/syncthing.git"  # r953
  "https://github.com/palantir/tritium.git"  # r955_part3
  # ── S5 (19) — proj 0h49m scan — ANCHOR: amazon-cloudwatch-agent ──
  "https://github.com/aws/amazon-cloudwatch-agent.git"  # r954_part2
  "https://github.com/apache/apisix.git"  # r954_part2
  "https://github.com/dexidp/dex.git"  # r955_part3
  "https://github.com/forem/forem.git"  # r954_part2
  "https://github.com/grpc/grpc-go.git"  # r955_part3
  "https://github.com/highlight/highlight.git"  # r953
  "https://github.com/dropwizard/metrics.git"  # r953
  "https://github.com/micrometer-metrics/micrometer.git"  # r953
  "https://github.com/mongodb/mongo.git"  # r955_part3
  "https://github.com/prometheus/node_exporter.git"  # r953
  "https://github.com/open-telemetry/opentelemetry-go-contrib.git"  # r953
  "https://github.com/Radarr/Radarr.git"  # r954_part2
  "https://github.com/seata/seata.git"  # r953
  "https://github.com/apache/shardingsphere.git"  # r953
  "https://github.com/skypilot-org/skypilot.git"  # r953
  "https://github.com/vapor/vapor.git"  # r955_part3
  # ── S6 (21) — proj 0h49m scan — ANCHOR: argo-events ──
  "https://github.com/argoproj/argo-events.git"  # r954_part2
  "https://github.com/dotnet/aspire.git"  # r953
  "https://github.com/aws-observability/aws-otel-collector.git"  # r953
  "https://github.com/backstage/backstage.git"  # r953
  "https://github.com/camunda/camunda.git"  # r953
  "https://github.com/crowdsecurity/crowdsec.git"  # r953
  "https://github.com/dagster-io/dagster.git"  # r955_part3
  "https://github.com/DataDog/datadog-operator.git"  # r953
  "https://github.com/DataDog/dd-trace-java.git"  # r953
  "https://github.com/kubernetes-sigs/external-dns.git"  # r953
  "https://github.com/inngest/inngest.git"  # r954_part2
  "https://github.com/DataDog/integrations-core.git"  # r953
  "https://github.com/micronaut-projects/micronaut-micrometer.git"  # r953
  "https://github.com/netbirdio/netbird.git"  # r953
  "https://github.com/paritytech/polkadot-sdk.git"  # r953
  "https://github.com/apache/samza.git"  # r953
  "https://github.com/getsentry/sentry-go.git"  # r955_part3
  "https://github.com/Netflix/spectator.git"  # r954_part2
  "https://github.com/ToolJet/ToolJet.git"  # r953
  "https://github.com/typeorm/typeorm.git"  # r955_part3
  # ── S7 (21) — proj 0h49m scan — ANCHOR: airflow ──
  "https://github.com/apache/airflow.git"  # r953
  "https://github.com/caddyserver/caddy.git"  # r953
  "https://github.com/apache/camel.git"  # r953
  "https://github.com/dapr/dapr.git"  # r955_part3
  "https://github.com/discourse/discourse.git"  # r954_part2
  "https://github.com/dittofeed/dittofeed.git"  # r954_part2
  "https://github.com/apache/druid.git"  # r954_part2
  "https://github.com/Azure/durabletask.git"  # r954_part2
  "https://github.com/open-policy-agent/gatekeeper.git"  # r955_part3
  "https://github.com/apache/hudi.git"  # r953
  "https://github.com/ory/hydra.git"  # r955_part3
  "https://github.com/akuity/kargo.git"  # r954_part2
  "https://github.com/kata-containers/kata-containers.git"  # r953
  "https://github.com/go-kit/kit.git"  # r955_part3
  "https://github.com/prometheus/mysqld_exporter.git"  # r953
  "https://github.com/open-telemetry/opentelemetry-operator.git"  # r953
  "https://github.com/vapor/queues.git"  # r953
  "https://github.com/Sonarr/Sonarr.git"  # r954_part2
  "https://github.com/spring-projects/spring-kafka.git"  # r955_part3
  "https://github.com/trufflesecurity/trufflehog.git"  # r953
  # ── S8 (21) — proj 0h49m scan — ANCHOR: activepieces ──
  "https://github.com/activepieces/activepieces.git"  # r954_part2
  "https://github.com/kubernetes/apiserver.git"  # r953
  "https://github.com/elastic/apm-agent-python.git"  # r953
  "https://github.com/hibiken/asynq.git"  # r955_part3
  "https://github.com/Netflix/conductor.git"  # r954_part2
  "https://github.com/coredns/coredns.git"  # r955_part3
  "https://github.com/electric-sql/electric.git"  # r953
  "https://github.com/knative/eventing.git"  # r953
  "https://github.com/grpc-ecosystem/go-grpc-prometheus.git"  # r954_part2
  "https://github.com/apache/iceberg.git"  # r953
  "https://github.com/Kong/kong.git"  # r954_part2
  "https://github.com/kubernetes/kube-state-metrics.git"  # r954_part2
  "https://github.com/nmap/nmap.git"  # r955_part3
  "https://github.com/openhab/openhab-core.git"  # r953
  "https://github.com/open-telemetry/opentelemetry-java-instrumentation.git"  # r955_part3
  "https://github.com/pulumi/pulumi.git"  # r955_part3
  "https://github.com/risingwavelabs/risingwave.git"  # r953
  "https://github.com/dart-lang/sdk.git"  # r954_part2
  "https://github.com/sensu/sensu-go.git"  # r953
  "https://github.com/spiffe/spire.git"  # r955_part3
  "https://github.com/spring-cloud/spring-cloud-gateway.git"  # r955_part3
  # ── S9 (21) — proj 0h49m scan — ANCHOR: argo-cd ──
  "https://github.com/argoproj/argo-cd.git"  # r953
  "https://github.com/centrifugal/centrifugo.git"  # r953
  "https://github.com/distribution/distribution.git"  # r953
  "https://github.com/emitter-io/emitter.git"  # r955_part3
  "https://github.com/openfaas/faas.git"  # r955_part3
  "https://github.com/open-feature/flagd.git"  # r953
  "https://github.com/gitlabhq/gitlabhq.git"  # r953
  "https://github.com/grafana/grafana-operator.git"  # r953
  "https://github.com/DataDog/integrations-extras.git"  # r954_part2
  "https://github.com/keycloak/keycloak.git"  # r953
  "https://github.com/kubernetes/minikube.git"  # r955_part3
  "https://github.com/mysql-net/MySqlConnector.git"  # r953
  "https://github.com/nerves-hub/nerves_hub_web.git"  # r953
  "https://github.com/nodejs/node.git"  # r955_part3
  "https://github.com/apache/pinot.git"  # r953
  "https://github.com/pytorch/pytorch.git"  # r955_part3
  "https://github.com/getsentry/snuba.git"  # r953
  "https://github.com/apache/solr.git"  # r954_part2
  "https://github.com/planetscale/vitess-operator.git"  # r953
  # ── S10 (21) — proj 0h49m scan — ANCHOR: alloy ──
  "https://github.com/grafana/alloy.git"  # r953
  "https://github.com/runatlantis/atlantis.git"  # r955_part3
  "https://github.com/Infisical/infisical.git"  # r953
  "https://github.com/jina-ai/jina.git"  # r954_part2
  "https://github.com/provectus/kafka-ui.git"  # r955_part3
  "https://github.com/kserve/kserve.git"  # r953
  "https://github.com/Cysharp/MagicOnion.git"  # r953
  "https://github.com/metriport/metriport.git"  # r955_part3
  "https://github.com/newrelic/node-newrelic.git"  # r955_part3
  "https://github.com/open-telemetry/opentelemetry-demo.git"  # r953
  "https://github.com/tektoncd/pipeline.git"  # r955_part3
  "https://github.com/pixie-io/pixie.git"  # r953
  "https://github.com/apache/rocketmq.git"  # r953
  "https://github.com/apollographql/router.git"  # r954_part2
  "https://github.com/dotnet/runtime.git"  # r953
  "https://github.com/signalfx/signalfx-go-tracing.git"  # r955_part3
  # ── S11 (21) — proj 0h49m scan — ANCHOR: cadvisor ──
  "https://github.com/google/cadvisor.git"  # r955_part3
  "https://github.com/alibaba/canal.git"  # r954_part2
  "https://github.com/concourse/concourse.git"  # r953
  "https://github.com/hyperledger/fabric.git"  # r953
  "https://github.com/grafana/grafana.git"  # r953
  "https://github.com/infinispan/infinispan.git"  # r953
  "https://github.com/kubernetes-sigs/kustomize.git"  # r955_part3
  "https://github.com/pydantic/logfire.git"  # r955_part3
  "https://github.com/alibaba/nacos.git"  # r953
  "https://github.com/aws-observability/observability-best-practices.git"  # r953
  "https://github.com/plotly/plotly.py.git"  # r955_part3
  "https://github.com/percona/pmm.git"  # r953
  "https://github.com/prometheus-net/prometheus-net.git"  # r955_part3
  "https://github.com/saltstack/salt.git"  # r955_part3
  "https://github.com/triton-inference-server/server.git"  # r955_part3
  "https://github.com/zalando/skipper.git"  # r953
  "https://github.com/thanos-io/thanos.git"  # r953
  "https://github.com/triggerdotdev/trigger.dev.git"  # r954_part2
  "https://github.com/unkeyed/unkey.git"  # r953
  "https://github.com/volcano-sh/volcano.git"  # r953
  # ── S12 (21) — proj 0h49m scan — ANCHOR: boundary ──
  "https://github.com/hashicorp/boundary.git"  # r955_part3
  "https://github.com/influxdata/chronograf.git"  # r954_part2
  "https://github.com/circonus-labs/circonus-unified-agent.git"  # r955_part3
  "https://github.com/cloudnative-pg/cloudnative-pg.git"  # r953
  "https://github.com/confident-ai/deepeval.git"  # r954_part2
  "https://github.com/django/django.git"  # r954_part2
  "https://github.com/envoyproxy/envoy.git"  # r954_part2
  "https://github.com/OpenFeign/feign.git"  # r953
  "https://github.com/apache/flink.git"  # r953
  "https://github.com/fluxcd/flux.git"  # r955_part3
  "https://github.com/javalin/javalin.git"  # r954_part2
  "https://github.com/grafana/loki.git"  # r953
  "https://github.com/mage-ai/mage-ai.git"  # r953
  "https://github.com/metallb/metallb.git"  # r953
  "https://github.com/GoogleCloudPlatform/monitoring-dashboard-samples.git"  # r954_part2
  "https://github.com/prometheus-operator/prometheus-operator.git"  # r953
  "https://github.com/temporalio/sdk-go.git"  # r955_part3
  "https://github.com/tensorflow/tensorflow.git"  # r953
  "https://github.com/pingcap/tidb.git"  # r953
  # ── S13 (21) — proj 0h49m scan — ANCHOR: authelia ──
  "https://github.com/authelia/authelia.git"  # r954_part2
  "https://github.com/grpc-ecosystem/go-grpc-middleware.git"  # r955_part3
  "https://github.com/great-expectations/great_expectations.git"  # r953
  "https://github.com/apache/hive.git"  # r953
  "https://github.com/immich-app/immich.git"  # r954_part2
  "https://github.com/mastodon/mastodon.git"  # r954_part2
  "https://github.com/meilisearch/meilisearch.git"  # r953
  "https://github.com/netdata/netdata.git"  # r953
  "https://github.com/quarkusio/quarkus.git"  # r953
  "https://github.com/readysettech/readyset.git"  # r953
  "https://github.com/resilience4j/resilience4j.git"  # r955_part3
  "https://github.com/SeldonIO/seldon-core.git"  # r953
  "https://github.com/prometheus/snmp_exporter.git"  # r954_part2
  "https://github.com/spring-projects/spring-batch.git"  # r953
  "https://github.com/vectordotdev/vector.git"  # r953
  "https://github.com/vllm-project/vllm.git"  # r953
  "https://github.com/wildfly/wildfly.git"  # r955_part3
  # ── S14 (21) — proj 0h49m scan — ANCHOR: appsmith ──
  "https://github.com/ArroyoSystems/arroyo.git"  # r954_part2
  "https://github.com/grpc/grpc.git"  # r955_part3
  "https://github.com/apache/hadoop.git"  # r953
  "https://github.com/prometheus/haproxy_exporter.git"  # r954_part2
  "https://github.com/goharbor/harbor.git"  # r953
  "https://github.com/newrelic/helm-charts.git"  # r954_part2
  "https://github.com/http4k/http4k.git"  # r955_part3
  "https://github.com/langfuse/langfuse.git"  # r954_part2
  "https://github.com/elastic/logstash.git"  # r954_part2
  "https://github.com/kubernetes-sigs/metrics-server.git"  # r954_part2
  "https://github.com/neondatabase/neon.git"  # r955_part3
  "https://github.com/open-telemetry/opentelemetry-js-contrib.git"  # r955_part3
  "https://github.com/openyurtio/openyurt.git"  # r953
  "https://github.com/tikv/pd.git"  # r953
  "https://github.com/apache/pulsar.git"  # r953
  "https://github.com/rancher/rancher.git"  # r953
  "https://github.com/getsentry/sentry-javascript.git"  # r954_part2
  "https://github.com/slok/sloth.git"  # r955_part3
  "https://github.com/Unleash/unleash.git"  # r953
  # ── S15 (21) — proj 0h49m scan — ANCHOR: beyla ──
  "https://github.com/grafana/beyla.git"  # r953
  "https://github.com/projectcalico/calico.git"  # r953
  "https://github.com/CnosDB/cnosdb.git"  # r954_part2
  "https://github.com/influxdata/community-templates.git"  # r953
  "https://github.com/containerd/containerd.git"  # r953
  "https://github.com/cosmos/cosmos-sdk.git"  # r953
  "https://github.com/dotnet/dotnet-monitor.git"  # r954_part2
  "https://github.com/EventStore/EventStore.git"  # r953
  "https://github.com/fluxcd/flagger.git"  # r955_part3
  "https://github.com/prometheus-community/helm-charts.git"  # r954_part2
  "https://github.com/grafana/jsonnet-libs.git"  # r953
  "https://github.com/minio/minio.git"  # r953
  "https://github.com/moleculerjs/moleculer.git"  # r955_part3
  "https://github.com/open-telemetry/opentelemetry-rust.git"  # r955_part3
  "https://github.com/Quartznet/quartznet.git"  # r953
  "https://github.com/getsentry/sentry.git"  # r953
  "https://github.com/supabase/supabase.git"  # r955_part3
  "https://github.com/gravitational/teleport.git"  # r953
  "https://github.com/grafana/tempo.git"  # r953
  # ── S16 (21) — proj 0h49m scan — ANCHOR: argo-workflows ──
  "https://github.com/argoproj/argo-workflows.git"  # r954_part2
  "https://github.com/automatisch/automatisch.git"  # r954_part2
  "https://github.com/cerbos/cerbos-sdk-node.git"  # r954_part2
  "https://github.com/glasskube/glasskube.git"  # r955_part3
  "https://github.com/VictoriaMetrics/helm-charts.git"  # r954_part2
  # k3s REMOVED from the scoring corpus 2026-09-02 (Yossi ruling #7: 0 confirmed TPs in tp_confirmed_per_repo/repos/K/k3s.md,
  # structural shard SSA-health failure — same profile as terraform-provider-aws, removed 2026-08-12).
  # It STAYS in scripts/ec2/canary/prelaunch_canary_repos.txt as the pre-launch canary's only true-negative.
  "https://github.com/kamon-io/kamon.git"  # r955_part3
  "https://github.com/metabase/metabase.git"  # r954_part2
  "https://github.com/grafana/mimir.git"  # r953
  "https://github.com/zalando/nakadi.git"  # r953
  "https://github.com/NuGet/NuGetGallery.git"  # r953
  "https://github.com/getredash/redash.git"  # r953
  "https://github.com/DataDog/terraform-provider-datadog.git"  # r954_part2
  "https://github.com/baptisteArno/typebot.io.git"  # r954_part2
  # ── S17 (21) — proj 0h49m scan — ANCHOR: aws-cdk ──
  "https://github.com/aws/aws-cdk.git"  # r954_part2
  "https://github.com/apache/camel-k.git"  # r953
  "https://github.com/bitwarden/clients.git"  # r955_part3
  "https://github.com/elastic/cloud-on-k8s.git"  # r953
  "https://github.com/hashicorp/consul.git"  # r953
  "https://github.com/DataDog/dd-trace-py.git"  # r954_part2
  "https://github.com/voxel51/fiftyone.git"  # r955_part3
  "https://github.com/Netflix/genie.git"  # r953
  "https://github.com/solo-io/gloo.git"  # r955_part3
  "https://github.com/istio/istio.git"  # r953
  "https://github.com/laudspeaker/laudspeaker.git"  # r954_part2
  "https://github.com/llvm/llvm-project.git"  # r954_part2
  "https://github.com/traceloop/openllmetry.git"  # r955_part3
  "https://github.com/open-telemetry/opentelemetry-collector-contrib.git"  # r953
  "https://github.com/jenkinsci/prometheus-plugin.git"  # r953
  "https://github.com/apache/spark.git"  # r954_part2
  "https://github.com/supabase/supavisor.git"  # r953
  "https://github.com/cilium/tetragon.git"  # r953
  # ── S18 (16) — proj 0h49m scan — ANCHOR: apm-agent-java ──
  "https://github.com/elastic/apm-agent-java.git"  # r954_part2
  "https://github.com/argoproj/argo-rollouts.git"  # r953
  "https://github.com/honeycombio/beeline-go.git"  # r955_part3
  "https://github.com/DataDog/dd-trace-go.git"  # r954_part2
  "https://github.com/directus/directus.git"  # r955_part3
  "https://github.com/dragonflyoss/Dragonfly2.git"  # r953
  "https://github.com/prometheus-community/elasticsearch_exporter.git"  # r953
  "https://github.com/falcosecurity/falcosidekick.git"  # r953
  "https://github.com/microsoft/onnxruntime.git"  # r955_part3
  "https://github.com/open-policy-agent/opa.git"  # r955_part3
  "https://github.com/pomerium/pomerium.git"  # r953
  "https://github.com/PostHog/posthog.git"  # r953
  "https://github.com/oliver006/redis_exporter.git"  # r953
  "https://github.com/prometheus-community/windows_exporter.git"  # r954_part2
  # ── S19 (18) — proj 0h49m scan — ANCHOR: aptabase ──
  "https://github.com/aptabase/aptabase.git"  # r954_part2
  "https://github.com/determined-ai/determined.git"  # r953
  "https://github.com/flipt-io/flipt.git"  # r955_part3
  "https://github.com/kubernetes/ingress-nginx.git"  # r953
  "https://github.com/apache/kafka.git"  # r953
  "https://github.com/danielqsj/kafka_exporter.git"  # r953
  "https://github.com/matomo-org/matomo.git"  # r954_part2
  "https://github.com/Shopify/sarama.git"  # r953
  "https://github.com/scylladb/scylladb.git"  # r955_part3
  "https://github.com/signoz/signoz.git"  # r953
  "https://github.com/Stirling-Tools/Stirling-PDF.git"  # r953
  "https://github.com/strimzi/strimzi-kafka-operator.git"  # r953
  "https://github.com/tikv/tikv.git"  # r953
  "https://github.com/micrometer-metrics/tracing.git"  # r954_part2
  "https://github.com/ydb-platform/ydb.git"  # r955_part3
  "https://github.com/Netflix/zuul.git"  # r953
  # ── S20 (18) — proj 0h49m scan — ANCHOR: ansible ──
  "https://github.com/ansible/awx.git"  # r953
  "https://github.com/cert-manager/cert-manager.git"  # r953
  "https://github.com/chaos-mesh/chaos-mesh.git"  # r953
  "https://github.com/cypress-io/cypress.git"  # r955_part3
  # DEDUPE R-1 (2026-07-29): armon/go-metrics REMOVED — duplicate tree of
  # hashicorp/go-metrics (the upstream moved orgs). Evidence: round1036-attempt6
  # repo_shas.json records BOTH clones at HEAD 0f8560f2c9afb58e0221c83cb9043a58
  # 88f22749, so scanning both double-counted one codebase in the denominator.
  # hashicorp/go-metrics (below, S21 block) is the surviving copy.
  "https://github.com/http4s/http4s.git"  # r953
  "https://github.com/Netflix/Hystrix.git"  # r954_part2
  "https://github.com/clastix/kamaji.git"  # r955_part3
  "https://github.com/kedacore/keda.git"  # r953
  "https://github.com/linkerd/linkerd2.git"  # r953
  "https://github.com/JasperFx/marten.git"  # r953
  "https://github.com/MaterializeInc/materialize.git"  # r953
  "https://github.com/meshery/meshery.git"  # r955_part3
  "https://github.com/hashicorp/nomad.git"  # r953
  "https://github.com/OpenAPITools/openapi-generator.git"  # r955_part3
  "https://github.com/open-telemetry/opentelemetry-go.git"  # r955_part3
  "https://github.com/openrewrite/rewrite.git"  # r953
  # ── S21 (19) — proj 0h49m scan — ANCHOR: aptos-core ──
  "https://github.com/aptos-labs/aptos-core.git"  # r953
  "https://github.com/apache/beam.git"  # r953
  "https://github.com/firebase/firebase-js-sdk.git"  # r954_part2
  "https://github.com/hashicorp/go-metrics.git"  # r954_part2
  "https://github.com/jaegertracing/jaeger-operator.git"  # r955_part3
  "https://github.com/jooby-project/jooby.git"  # r955_part3
  "https://github.com/go-kratos/kratos.git"  # r955_part3
  "https://github.com/MassTransit/MassTransit.git"  # r953
  "https://github.com/vercel/next.js.git"  # r955_part3
  "https://github.com/thanos-io/objstore.git"  # r955_part3
  "https://github.com/open-telemetry/opentelemetry-java.git"  # r955_part3
  "https://github.com/open-telemetry/opentelemetry-js.git"  # r955_part3
  "https://github.com/apple/swift.git"  # r954_part2
  "https://github.com/vitessio/vitess.git"  # r953
  # ── S22 (20) — proj 0h49m scan — ANCHOR: alertmanager ──
  "https://github.com/prometheus/alertmanager.git"  # r953
  "https://github.com/bentoml/BentoML.git"  # r955_part3
  "https://github.com/uber/cadence.git"  # r955_part3
  "https://github.com/calcom/cal.com.git"  # r955_part3
  "https://github.com/cilium/cilium.git"  # r953
  "https://github.com/GoogleCloudPlatform/cloud-foundation-fabric.git"  # r954_part2
  "https://github.com/elastic/elasticsearch.git"  # r953
  "https://github.com/external-secrets/external-secrets.git"  # r953
  "https://github.com/deepset-ai/haystack.git"  # r954_part2
  "https://github.com/ory/keto.git"  # r955_part3
  "https://github.com/marqo-ai/marqo.git"  # r953
  "https://github.com/meteor/meteor.git"  # r955_part3
  "https://github.com/ray-project/ray.git"  # r953
  "https://github.com/knative/serving.git"  # r955_part3
  "https://github.com/traefik/traefik.git"  # r953
  "https://github.com/tsenart/vegeta.git"  # r953
  # ── S23 (20) — proj 0h49m scan — ANCHOR: apm-agent-nodejs ──
  "https://github.com/elastic/apm-agent-nodejs.git"  # r955_part3
  "https://github.com/Azure/azure-monitor-baseline-alerts.git"  # r954_part2
  "https://github.com/cortexproject/cortex.git"  # r953
  "https://github.com/etcd-io/etcd.git"  # r953
  "https://github.com/rancher/fleet.git"  # r953
  "https://github.com/hummingbird-project/hummingbird.git"  # r953
  "https://github.com/codenotary/immudb.git"  # r953
  "https://github.com/Netflix/mantis.git"  # r953
  "https://github.com/prestodb/presto.git"  # r955_part3
  "https://github.com/spring-projects/spring-boot.git"  # r953
  "https://github.com/tailscale/tailscale.git"  # r953
  "https://github.com/microsoft/vscode.git"  # r954_part2
  "https://github.com/wandb/wandb.git"  # r955_part3
  # ── S24 (20) — proj 0h49m scan — ANCHOR: bagisto ──
  "https://github.com/apache/cassandra.git"  # r953
  "https://github.com/cloudflare/cloudflared.git"  # r953
  "https://github.com/go-micro/go-micro.git"  # r953
  "https://github.com/jaegertracing/jaeger-ui.git"  # r954_part2
  "https://github.com/liqotech/liqo.git"  # r953
  "https://github.com/kube-logging/logging-operator.git"  # r953
  "https://github.com/mlflow/mlflow.git"  # r955_part3
  "https://github.com/numpy/numpy.git"  # r955_part3
  "https://github.com/cloudflare/pint.git"  # r954_part2
  "https://github.com/prometheus/pushgateway.git"  # r954_part2
  "https://github.com/robusta-dev/robusta.git"  # r953
  "https://github.com/SonarSource/sonarqube.git"  # r953
  "https://github.com/influxdata/telegraf.git"  # r955_part3
  "https://github.com/uptrace/uptrace.git"  # r953
  "https://github.com/vitest-dev/vitest.git"  # r955_part3
  # DEDUPE R-1 (2026-07-29): camunda/zeebe REMOVED — duplicate tree of
  # camunda/camunda (zeebe was absorbed into the camunda monorepo). Evidence:
  # round1036-attempt6 repo_shas.json records BOTH clones at HEAD
  # 4761c2beb5e7fc01c8425978accceb9edaaa31ec, so scanning both double-counted
  # one codebase in the denominator. camunda/camunda is the surviving copy.
  # ── S25 (20) — proj 0h49m scan — ANCHOR: aws-load-balancer-controller ──
  "https://github.com/kubernetes-sigs/aws-load-balancer-controller.git"  # r953
  "https://github.com/camunda/camunda-bpm-platform.git"  # r955_part3
  "https://github.com/openshift/cluster-monitoring-operator.git"  # r954_part2
  "https://github.com/wundergraph/cosmo.git"  # r953
  "https://github.com/apache/dubbo-go.git"  # r953
  "https://github.com/FerretDB/FerretDB.git"  # r953
  "https://github.com/apache/geode.git"  # r953
  "https://github.com/hatchet-dev/hatchet.git"  # r953
  "https://github.com/kubernetes/kubernetes.git"  # r953
  "https://github.com/mem0ai/mem0.git"  # r955_part3
  "https://github.com/moby/moby.git"  # r955_part3
  "https://github.com/openfga/openfga.git"  # r955_part3
  "https://github.com/openobserve/openobserve.git"  # r953
  "https://github.com/sofastack/sofa-rpc.git"  # r953
  # ── S26 (20) — proj 0h49m scan — ANCHOR: ApplicationInsights-dotnet ──
  "https://github.com/microsoft/ApplicationInsights-dotnet.git"  # r955_part3
  "https://github.com/home-assistant/core.git"  # r955_part3
  "https://github.com/DataDog/datadog-agent.git"  # r953
  "https://github.com/Effect-TS/effect.git"  # r954_part2
  "https://github.com/google/go-cloud.git"  # r955_part3
  "https://github.com/elastic/go-elasticsearch.git"  # r955_part3
  "https://github.com/ethereum/go-ethereum.git"  # r955_part3
  "https://github.com/kyverno/kyverno.git"  # r953
  "https://github.com/milvus-io/milvus.git"  # r953
  "https://github.com/apache/nifi.git"  # r953
  "https://github.com/ory/oathkeeper.git"  # r953
  "https://github.com/rclone/rclone.git"  # r953
  "https://github.com/facebook/react-native.git"  # r954_part2
  "https://github.com/supabase/realtime.git"  # r953
  "https://github.com/spring-projects/spring-amqp.git"  # r955_part3
  "https://github.com/prometheus/statsd_exporter.git"  # r953
  "https://github.com/weaviate/weaviate.git"  # r953
  "https://github.com/zulip/zulip.git"  # r955_part3
  # ── S27 (20) — proj 0h49m scan — ANCHOR: artillery ──
  "https://github.com/artilleryio/artillery.git"  # r953
  "https://github.com/kubernetes/autoscaler.git"  # r953
  "https://github.com/Azure/azure-webjobs-sdk.git"  # r954_part2
  "https://github.com/prometheus/blackbox_exporter.git"  # r954_part2
  "https://github.com/bytebase/bytebase.git"  # r955_part3
  "https://github.com/kubernetes-sigs/cluster-api.git"  # r953
  "https://github.com/coder/coder.git"  # r953
  "https://github.com/crossplane/crossplane.git"  # r953
  "https://github.com/DataDog/dd-trace-js.git"  # r954_part2
  "https://github.com/jaegertracing/jaeger.git"  # r954_part2
  "https://github.com/magento/magento2.git"  # r955_part3
  "https://github.com/dotnet/orleans.git"  # r953
  "https://github.com/authzed/spicedb.git"  # r954_part2
  "https://github.com/grafana/synthetic-monitoring-agent.git"  # r953
  "https://github.com/softwaremill/tapir.git"  # r955_part3
  "https://github.com/VictoriaMetrics/VictoriaMetrics.git"  # r953
  "https://github.com/grafana/xk6-browser.git"  # r955_part3
  # ── S28 (20) — proj 0h49m scan — ANCHOR: armeria ──
  "https://github.com/Budibase/budibase.git"  # r954_part2
  "https://github.com/flutter/flutter.git"  # r954_part2
  "https://github.com/fatedier/frp.git"  # r955_part3
  "https://github.com/envoyproxy/gateway.git"  # r953
  "https://github.com/github/gh-ost.git"  # r955_part3
  "https://github.com/zeromicro/go-zero.git"  # r955_part3
  "https://github.com/oracle/helidon.git"  # r953
  "https://github.com/ipfs/kubo.git"  # r955_part3
  "https://github.com/mattermost/mattermost.git"  # r953
  "https://github.com/n8n-io/n8n.git"  # r953
  "https://github.com/Odoo/odoo.git"  # r954_part2
  "https://github.com/kubecost/opencost.git"  # r953
  "https://github.com/App-vNext/Polly.git"  # r953
  "https://github.com/prometheus-community/postgres_exporter.git"  # r953
  "https://github.com/timescale/promscale.git"  # r953
  "https://github.com/RocketChat/Rocket.Chat.git"  # r953
)

# ── REPO_WEIGHTS_SEC — measured planning weights (seconds) ────────────────
# ONE integer per REPOS[] entry, SAME ORDER (437 values). Repos run
# sequentially inside a shard; LPT sums these planning weights. Regenerated
# 2026-11-24 (ROUND-PREP, then ROUND-PREP-2: every time rounded up) from
# measured EC2 scan times; it replaces the 2026-11-03 L126 cost forecast
# (144,533 s in all), which under-predicted the earlier round-1058 attempt by
# a factor of about 4.
#
# Inputs (named files only; the generator reads nothing else):
#   * the verification box of 2026-11-22 (engine 61c826736e, c7g.8xlarge
#     spot, one repository at a time, 30 workers): its TIMING.tsv;
#   * the earlier round-1058 attempt (engine e7d12163, 2026-11-07): its shard
#     folders (repo_status.json, terminal shard-S<N>.log SCAN_RESULT,
#     heartbeat.json and live-log SCAN_WRAPPER_HEARTBEAT of running scans;
#     a heartbeat.json written by a guarded step, such as the shard wrapper or
#     finalize, is not read as a scan's time, and a guard stop is read at its
#     own elapsed time);
#   * round 1057 (main + S25 supplement): SCAN_RESULT elapsed and the
#     developer reports' rows by language (baseline_reports below);
#   * optionally, finished rounds that covered some repositories through
#     MG_REPOS_FILE (--partial-round, e.g. step 1 below): the newest
#     measurement of exactly the repositories of their own _corpus.txt,
#     ordered by their own launch records and applied after every box (a box
#     file carries no time), so one overrides a box run of the same
#     repository; the summary names each such override;
#   * scripts/ec2/measured_weights_policy.json: limits, thresholds, prices,
#     step 1's extra repositories and the engine changes after the newest box
#     (rules only, no times).
# Every time is rounded up to whole seconds; two readings of one scan give
# the larger. Weight of a repository, first rule that applies:
#   1. near_final: the newest box or partial round completed it (OK): its time;
#   2. slower_engine_upper_bound: the attempt completed it: max(attempt
#      elapsed + the margin, round-1057 elapsed, any lower bound). The margin
#      is the largest excess a newer completion showed over its own attempt
#      time, at most the policy's attempt_excess_cap_seconds (300); a larger
#      excess refuses unless that repository is acknowledged with a reason
#      (--acknowledge-excess), and then it is left out of the margin. Not
#      scaled down: box/attempt spans 0.07-0.87 on completed rows and exceeds
#      1 on short ones; the manifest prints the scaled variant's total;
#   3. unmeasured: max(round-1057 elapsed x the largest box/round-1057 ratio
#      of its language class over every completed box or partial-round run
#      (all classes if the class has none; never below 1), every lower bound
#      or failure time on either engine).
# No weight exceeds the policy's scan timeout (the scan is stopped there);
# a capped weight is flagged. A repository is flagged when it is planned
# over 7,200 s, when any time on the earlier attempt or a later run is over
# 7,200 s, when a run of it started on a recent engine and none completed,
# when its newest run did not complete, when it is at or above the doubt
# threshold without a newest completed time, or when that time is within 10%
# of 7,200 s. A repository no recent run reached is marked never_reached;
# it is selected for step 1 only to fill room under the cap, heaviest
# estimate first. Every estimate names its ratio and the run that set it.
#
# This launcher starts the plain plan: one LPT launch of all NUM_SHARDS
# shards from this table. The two-step round 1058 is two ordinary launches
# run by the operator: step 1, the generator's --step1-repos file (every
# flagged repository plus the policy's extras, filled with never-reached
# repositories up to the policy's first_step_max_instances; writing a longer
# list refuses) through MG_REPOS_FILE with MG_NUM_SHARDS equal to its line
# count, under its own round id, one repository per instance; then this
# table regenerated with --partial-round <step 1's round folder>; step 2, the
# plain plan.
#
# Regenerate (no network; one command; add a --box-timing for each newer box,
# oldest first; point --attempt at the newest full-round attempt). Before
# step 1, the table and step 1's list:
#   python3 scripts/ec2/generate_active_findings_weights.py \
#     --measured-policy scripts/ec2/measured_weights_policy.json \
#     --round "$REPORTS/scans/round1057-r7-main-bf92fac06-20260925T0258Z" \
#     --round "$REPORTS/scans/round1057-r7-s25-main-035864bfe-20260925T0723Z" \
#     --attempt "$LANES/perf1058/evidence/r1058_s3_logs" \
#     --box-timing "$LANES/coordinator-host-runs/verify-box-20261122-results/box/TIMING.tsv" \
#     --manifest "$OUTPUT/weights.json" --times-tsv "$OUTPUT/measured_times.tsv" \
#     --plan-json "$OUTPUT/plan.json" --step1-repos "$OUTPUT/step1_repos.txt" \
#     --write-launcher
# After step 1, step 2's table: the same command WITHOUT --step1-repos (the
#     recomputed step-1 list is not launched, and writing it can refuse over
#     the cap), plus --partial-round <absolute step-1 round folder> and
#     --partial-round-engine <the full SHA step 1 ran> (required with it).
#     Partial rounds go in any order: they are ordered by their own launch
#     records, after every box. If it refuses an excess above the cap,
#     investigate that repository, and only on a decision add
#     --acknowledge-excess <repo> "<reason>" (recorded verbatim). Run it in a
#     checkout at that SHA, with absolute paths. The summary then names what
#     step 2 holds on an estimate, and each box run a partial round overrides.
# scripts/ec2/round_two_step_check.py (step1, between, step2) checks each step
# locally, without AWS, regenerates into a scratch folder, keeps the round id,
# commit and table SHA-256 in a state file, and prints the launch command
# without running it.
# REPORTS is the main checkout's Reports directory; LANES the lanes folder
# (/Users/yossi/mg-worktrees.noindex/r7rec-20261023/_lanes). Names follow
# COLLISION_NAMES and PINNED_COLLISION_NAMES below (hashicorp-go-metrics stays
# prefixed, trigger.dev keeps its dotted basename); round 1057 and the attempt
# must cover exactly the launcher's names, a box or partial round only names
# in it, and every attempt or partial-round URL must match its REPOS entry.
# The cost mode (--cost-file) remains for forecasts from classifier samples.
#
# Launch limits are explicit overrides, not silent changes to existing defaults.
# The plan file states them per step: MG_SCAN_TIMEOUT=14400 (owner ruling);
# step 2 MG_INSTANCE_MAX_MINUTES >= max(1.5x the heaviest shard plus the
# bootstrap and upload reserves; for every shard, its load minus its lightest
# repository plus the timeout and kill allowance, plus the reserves; 180
# minutes, E-FLEET-22); step 1 (one repository per instance) >= the timeout
# and kill allowance plus the reserves, and 180 minutes.
# Re-render with the exact round/attempt ids and optional flags before launch:
# their lengths consume the existing 15,000-byte internal user-data budget.
REPO_WEIGHTS_SEC=(
  # 437 positional measured planning weights; generated by generate_active_findings_weights.py.
  # Single-space-joined SHA256: 769d9187c115c5145894a6d4ba684c4b93d8901b11242816f8c02131643ee464
  6688 341 151 121 101 201 121 261 952 301 621 251 91 91 161 187
  231 652 474 91 221 1913 81 131 1112 1102 161 187 711 3564 111 181
  71 101 121 131 771 141 451 1222 632 161 611 111 161 938 71 191
  1382 81 711 2713 321 401 191 521 121 1252 541 121 341 4165 101 111
  388 701 121 1352 461 4365 1159 901 202 291 271 131 221 221 251 601
  81 311 131 71 721 111 411 5286 841 71 91 161 381 441 231 91
  341 81 111 161 664 1732 751 231 381 181 141 101 471 461 131 163
  101 131 1162 111 151 661 111 241 731 241 1092 3842 251 261 111 872
  131 3665 121 271 201 281 251 121 151 271 181 151 151 6107 132 111
  231 161 191 4636 181 101 91 271 191 121 673 211 971 152 161 921
  3554 531 571 261 151 111 161 241 151 151 101 1202 101 71 2773 151
  201 81 141 171 982 1412 151 131 401 261 311 661 81 651 1232 111
  121 406 91 111 121 2133 626 111 111 511 81 201 71 131 3924 201
  111 141 491 141 681 521 411 751 91 371 291 541 71 91 331 391
  331 1012 121 81 91 1762 121 101 192 1142 631 3304 1082 241 201 81
  101 71 141 461 1132 101 671 101 231 331 421 101 1162 131 1782 131
  1062 161 251 551 376 781 81 2172 81 211 1332 361 141 131 591 351
  181 591 361 401 2138 171 281 14400 172 271 211 501 141 141 451 81
  131 162 91 611 1082 141 251 321 10573 299 172 151 181 1432 71 141
  111 161 211 631 521 4896 1872 2043 2853 371 581 571 411 81 101 111
  161 1472 1172 141 251 141 221 948 241 111 241 581 1482 71 701 3088
  251 131 71 181 701 181 171 81 91 131 1983 271 181 71 241 421
  241 691 251 3346 201 331 131 251 91 151 121 1015 181 811 81 81
  231 221 3604 171 181 231 271 1552 131 111 561 651 6904 531 631 521
  1182 101 261 321 2894 451 101 951 121 311 2123 1642 131 161 700 311
  111 91 3415 202 141 611 321 171 291 161 1744 151 891 141 611 641
  261 121 91 311 131 1422 201 81 181 91 131 341 284 1502 4065 1853
  714 211 401 181 571
)

# Basename collisions (the SAME repo name under different orgs) are AUTO-DETECTED
# from the final REPOS array below (after any MG_REPOS_FILE override), so the list
# can never go stale. A hardcoded list previously missed `helm-charts` (newrelic /
# prometheus-community / VictoriaMetrics) and `go-metrics` (armon / hashicorp),
# letting them collide into a single mg_<name>.json that read as one repo "split"
# across shards. Colliding basenames get org-prefixed (e.g. newrelic-helm-charts)
# so every repo produces a unique output and is scanned exactly once in one shard.
# Auto-detection is unioned with PINNED_COLLISION_NAMES (below) so that removing
# one side of a collision cannot silently rename the survivor's report.

# Keep the default corpus so overrides can resolve positional weights by URL.
CORPUS_REPOS=("${REPOS[@]}")

# A targeted list uses the same balancer. One repository per shard preserves
# list order, since the checked step-1 plan assigns each repository by line.
if [ -n "${MG_REPOS_FILE:-}" ]; then
  _repo_list_contents=$(cat -- "$MG_REPOS_FILE") || {
    echo "ERROR: MG_REPOS_FILE not readable: $MG_REPOS_FILE" >&2
    exit 2
  }
  REPOS=()
  while IFS= read -r _u || [ -n "$_u" ]; do
    case "$_u" in https://*) REPOS+=("$_u");; esac
  done <<< "$_repo_list_contents"
  [ -n "${REPOS[0]:-}" ] || { echo "ERROR: MG_REPOS_FILE has no https:// URLs" >&2; exit 2; }
  NUM_SHARDS="${MG_NUM_SHARDS:-28}"
  [ "${NUM_SHARDS}" -gt "${#REPOS[@]}" ] && NUM_SHARDS="${#REPOS[@]}"
  echo ">>> MG_REPOS_FILE override: ${#REPOS[@]} repos across ${NUM_SHARDS} shards (targeted scan)"
fi

# Both tools emit the same single record when hashing stdin. Always feed
# stdin, including for files, so filenames never enter the digest record.
if command -v sha256sum >/dev/null 2>&1; then
  SHA256_COMMAND=(sha256sum)
elif command -v shasum >/dev/null 2>&1; then
  SHA256_COMMAND=(shasum -a 256)
else
  echo "ERROR: install sha256sum or shasum (SHA-256) and put it on the launcher PATH." >&2
  exit 2
fi

hash_input() {
  local output digest
  # Read with NUL as delimiter to reject it before command substitution.
  # Preserve the newline so extra records cannot be stripped away.
  if ! output=$("${SHA256_COMMAND[@]}" | (
    if IFS= read -r -d '' record; then
      printf 'NUL in digest output'
    else
      printf '%s.' "$record"
    fi
  )); then
    echo "ERROR: SHA-256 failed for $1 using ${SHA256_COMMAND[0]}." >&2
    return 2
  fi
  digest=${output%$'  -\n.'}
  if ! [[ "$output" == "$digest"$'  -\n.' && "$digest" =~ ^[0-9a-f]{64}$ ]]; then
    echo "ERROR: invalid SHA-256 output for $1 from ${SHA256_COMMAND[0]}." >&2
    return 2
  fi
  printf '%s\n' "$digest"
}

# PINNED_COLLISION_NAMES — basenames that MUST stay org-prefixed even after they
# stop colliding. Auto-detection alone is not enough once a corpus edit removes
# one side of a collision: the surviving repo would silently start reporting
# under its bare basename, renaming mg_<name>.json / the SCAN_RESULT repo key and
# breaking TP-ledger keys plus every round-over-round join. R-1 (2026-07-29)
# deduped armon/go-metrics out, so `go-metrics` no longer auto-collides —
# hashicorp's surviving copy is pinned here to keep the canonical report name
# `hashicorp-go-metrics` stable across rounds. Space-separated; a pinned name
# with no matching repo in REPOS is a harmless no-op.
PINNED_COLLISION_NAMES="go-metrics"

# Cross-org basename collisions, unioned with the pinned names (Bash 3.2).
collision_names() {
  local _u _bn _org _p
  {
    for _u in "$@"; do
      _bn="$(basename "$_u" .git)"
      _org="$(printf '%s\n' "$_u" | sed -E 's|.*github\.com/([^/]+)/.*|\1|')"
      printf '%s %s\n' "$_bn" "$_org"
    done | sort -u | awk '{print $1}' | uniq -d
    for _p in ${PINNED_COLLISION_NAMES}; do printf '%s\n' "$_p"; done
  } | grep -v '^$' | sort -u | tr '\n' ' ' | sed -E 's/ +$//'
}

# A reviewed assignment declares the complete round, including every selected
# URL, its forecast seconds and its original shard number. A sparse recovery
# still reads the whole assignment. Probe/supplement overrides keep their path.
FLEET_ASSIGNMENT="${MG_FLEET_ASSIGNMENT:-}"
FLEET_ASSIGNMENT_SHA256="${MG_FLEET_ASSIGNMENT_SHA256:-}"
FLEET_STEP=""
FLEET_SOURCE_SHA=""
if [ -n "$FLEET_ASSIGNMENT$FLEET_ASSIGNMENT_SHA256" ]; then
  if [ -z "$FLEET_ASSIGNMENT" ] || ! [[ "$FLEET_ASSIGNMENT_SHA256" =~ ^[0-9a-f]{64}$ ]] || \
     [ -z "${MG_REPO_PINS_FILE:-}" ] || [ -n "${MG_REPOS_FILE:-}${MG_NUM_SHARDS:-}$ORIGINAL_REPOS_FILE" ]; then
    echo "ERROR: fleet assignment requires its reviewed SHA-256 and repository pins, with no probe overrides." >&2
    exit 2
  fi
  if [ -n "$ONDEMAND_MIN_EST_MINUTES" ]; then
    echo "ERROR: a reviewed fleet assignment uses Spot on all shards." >&2
    exit 2
  fi
  _fleet_rows=$(printf '%s\n' "${CORPUS_REPOS[@]}" | "$LAUNCH_PYTHON" -I -B \
    "$(dirname "$0")/fleet_assignment.py" "$FLEET_ASSIGNMENT" "$FLEET_ASSIGNMENT_SHA256" "$ROUND" "$BRANCH" \
    "$PINNED_COLLISION_NAMES" "$NUM_SHARDS" "${MG_REPO_PINS_FILE}" "$SCAN_TIMEOUT") || exit 2
  REPOS=()
  FLEET_WEIGHTS=(); FLEET_MEMBERS=(); FLEET_MINUTES=()
  while IFS='|' read -r _kind _one _two _three; do
    case "$_kind" in
      1|2) FLEET_STEP="$_kind"; _fleet_pins_sha="$_one" ;;
      repo) REPOS+=("$_one"); FLEET_WEIGHTS+=("$_two") ;;
      shard) FLEET_MEMBERS[_one]="$_two"; FLEET_MINUTES[_one]="$_three" ;;
      transport) FLEET_SOURCE_SHA="$FLEET_ASSIGNMENT_SHA256" ;;
    esac
  done <<< "$_fleet_rows"
  printf 'Fleet assignment: step=%s sha256=%s\n' "$FLEET_STEP" "$FLEET_ASSIGNMENT_SHA256"
fi

# ── Repository lists travel through S3, not user data (L118d) ──
# Each shard downloads and checks its repos.txt against the map hash. The
# round corpus lets the shard helper refuse any URL outside the round
# before cloning, without growing the user-data payload.
CORPUS_KEY="${ROUND}/_corpus.txt"
CORPUS_SHA256=$(printf '%s\n' "${REPOS[@]}" | hash_input 'repository corpus') || exit 2

# ── MG_REPO_PINS_FILE — pin each clone to an exact commit (default: OFF) ──
# A round that must reproduce an EARLIER round's exact source lines (a re-scan
# canary whose expectations are keyed on `file_path:line_number`) cannot clone
# the default branch: upstream moves, the lines shift, and every exact-line
# expectation silently misses. When MG_REPO_PINS_FILE points at a JSON object
# mapping the shard-side repo NAME (the org-prefixed basename used for
# mg_<name>.json) to a full 40-hex commit, the remote clone loop checks that
# commit out and FAILS THE SHARD if it cannot — a canary that quietly scans a
# different tree than its expectations is worse than a canary that does not run.
# Unset => byte-identical behaviour to before this knob existed (clone HEAD).
REPO_PIN_LINES=""
REPO_PINS_SHA256=""
REPO_PINS_KEY="${ROUND}/_repo_pins.txt"
REPO_PINS_PROVENANCE=""
REPO_PINS_PROVENANCE_ARG=""
REPO_PINS_ENV=""
REPO_PIN_BOOTSTRAP=""
if [ -n "${MG_REPO_PINS_FILE:-}" ]; then
  [ -r "${MG_REPO_PINS_FILE}" ] || { echo "ERROR: MG_REPO_PINS_FILE not readable: ${MG_REPO_PINS_FILE}" >&2; exit 2; }
  REPO_PIN_LINES="$(python3 -c '
import json, re, sys
raw = json.load(open(sys.argv[1]))
if not isinstance(raw, dict) or not raw:
    sys.exit("MG_REPO_PINS_FILE must be a non-empty JSON object {repo_name: sha}")
for name, sha in sorted(raw.items()):
    if not re.fullmatch(r"[0-9a-f]{40}", str(sha)):
        sys.exit(f"MG_REPO_PINS_FILE: {name} pin is not a full 40-hex sha: {sha!r}")
    if not re.fullmatch(r"[A-Za-z0-9._-]+", str(name)):
        sys.exit(f"MG_REPO_PINS_FILE: unsafe repo name {name!r}")
    print(f"{name} {sha}")
' "${MG_REPO_PINS_FILE}")" || exit 2
  REPO_PINS_SHA256=$(printf '%s\n' "$REPO_PIN_LINES" | hash_input "MG_REPO_PINS_FILE ($MG_REPO_PINS_FILE)") || exit 2
  if [ -n "$FLEET_STEP" ] && [ "$REPO_PINS_SHA256" != "$_fleet_pins_sha" ]; then
    echo "ERROR: repository pins changed while reading the fleet assignment." >&2
    exit 2
  fi
  REPO_PINS_ENV=$'\n'"export MG_REPO_PINS_SHA256=$REPO_PINS_SHA256"
  REPO_PINS_PROVENANCE='"repo_pins_sha256":"%s",'
  REPO_PINS_PROVENANCE_ARG=" \"\$MG_REPO_PINS_SHA256\""
  # Fetch before even the engine clone, under the existing bootstrap guard.
  # The key is round-scoped and fixed across recovery attempts.
  REPO_PIN_BOOTSTRAP=$'\n'"$(cat <<PINS_EOF
mg_guard repo-pins ${MG_CLONE_IDLE_SECONDS:-180} ${MG_CLONE_MAX_SECONDS:-900} bash -o pipefail -c 'aws s3 cp "\$1" /tmp/mg_pins --region "\$REGION" --only-show-errors && echo "\$2  /tmp/mg_pins" | sha256sum -c -' bash "\${P%/*}/_repo_pins.txt" "\$MG_REPO_PINS_SHA256" || { FAILURE_REASON=repository_pins_fetch_or_hash_failed; exit 1; }
PINS_EOF
)"
  echo ">>> MG_REPO_PINS_FILE: $(printf '%s\n' "${REPO_PIN_LINES}" | grep -c .) clone pins (exact-commit re-scan)"
fi

IDENTITY_REPOS=("${REPOS[@]}")
if [ -n "${ORIGINAL_REPOS_FILE:-}" ]; then
  for _u in "${REPOS[@]}"; do
    if ! grep -Fqx -- "$_u" "$ORIGINAL_REPOS_FILE"; then
      echo "ERROR: supplement repository is missing from the original corpus: $_u" >&2
      exit 2
    fi
  done
  IDENTITY_REPOS=()
  while IFS= read -r _u; do
    case "$_u" in https://github.com/*/*) IDENTITY_REPOS+=("$_u");; esac
  done < "$ORIGINAL_REPOS_FILE"
fi
COLLISION_NAMES="$(collision_names "${IDENTITY_REPOS[@]}")" || exit 2
echo ">>> Auto-detected collision basenames (org-prefixed to avoid mg_<name>.json clobber): ${COLLISION_NAMES:-<none>}"

TOTAL_REPOS=${#REPOS[@]}
if [ "$NUM_SHARDS" -lt 1 ]; then
  echo "ERROR: NUM_SHARDS must be >= 1." >&2
  exit 2
fi

PLAN_NAMES=()
for _u in "${REPOS[@]}"; do
  _name="${_u##*/}"
  _name="${_name%.git}"
  case " $COLLISION_NAMES " in
    *" $_name "*) _org="${_u%/*}"; _name="${_org##*/}-${_name}" ;;
  esac
  if ! [[ "$_name" =~ ^[A-Za-z0-9._-]+$ ]] || [ "$_name" = "." ] || [ "$_name" = ".." ]; then
    echo "ERROR: invalid report name for $_u." >&2
    exit 2
  fi
  PLAN_NAMES+=("$_name")
done

# Build one index-aligned view. Blank denotes an unknown weight; a zero is a
# measured value. Bash 3.2 lacks associative arrays, so use the existing
# Python dependency to join the original URLs to their positional weights.
PLAN_WEIGHTS=()
LPT_WEIGHTED=0
if [ -n "$FLEET_STEP" ]; then
  PLAN_WEIGHTS=("${FLEET_WEIGHTS[@]}")
  LPT_WEIGHTED=1
elif [ "${#REPO_WEIGHTS_SEC[@]}" -eq "${#CORPUS_REPOS[@]}" ]; then
  if [ -z "${MG_REPOS_FILE:-}" ]; then
    PLAN_WEIGHTS=("${REPO_WEIGHTS_SEC[@]}")
  else
    _weights=$(
      printf '%s\n' "${CORPUS_REPOS[@]}" "${REPO_WEIGHTS_SEC[@]}" "${REPOS[@]}" | python3 -c '
import sys
count = int(sys.argv[1])
rows = sys.stdin.read().splitlines()
weights = {url.removesuffix(".git").casefold(): weight
           for url, weight in zip(rows[:count], rows[count:2*count])}
for url in rows[2*count:]:
    print(weights.get(url.removesuffix(".git").casefold(), "-"))
' "${#CORPUS_REPOS[@]}"
    ) || exit 2
    while IFS= read -r _wt; do
      PLAN_WEIGHTS+=("${_wt#-}")
    done <<< "$_weights"
  fi
  LPT_WEIGHTED=1
else
  echo "WARN: the corpus and REPO_WEIGHTS_SEC differ in length; regenerate the weight table." >&2
fi

SHARD_MEMBERS=(); SHARD_EST_MIN=()
if [ -n "$FLEET_STEP" ]; then
  SHARD_MEMBERS=("${FLEET_MEMBERS[@]}")
  SHARD_EST_MIN=("${FLEET_MINUTES[@]}")
elif [ "$LPT_WEIGHTED" = "1" ] && [ "$NUM_SHARDS" -ne "$TOTAL_REPOS" ]; then
  _assign="$(
    for ((_i=0; _i<TOTAL_REPOS; _i++)); do
      _wt="${PLAN_WEIGHTS[$_i]:-}"
      printf '%s %s %s %s\n' "${_wt:-0}" "$_i" "${PLAN_NAMES[$_i]}" "${_wt:+known}"
    done | LC_ALL=C sort -k1,1rn -k2,2n | awk -v K="$NUM_SHARDS" '
      { idx=$2; wt=$1; name=$3;
        m=-1; for (i=0;i<K;i++) {
          if (used[i,name] || used[i,name ".dev"]) {
            conflict = used[i,name] ? name : name ".dev";
            continue;
          }
          if (m<0 || load[i]+0<load[m]+0 || (load[i]==load[m] && !cnt[i] && cnt[m])) m=i;
        }
        if (m<0) {
          print "ERROR: cannot place " name " without a report path collision (mg_" conflict ".json)." > "/dev/stderr";
          invalid=1; exit 2;
        }
        used[m,name]=used[m,name ".dev"]=1;
        load[m]+=wt; members[m]=members[m] " " idx; cnt[m]++;
        if ($4!="known") unknown[m]=1 }
      END { if (!invalid) for (i=0;i<K;i++) printf "%d|%s|%s\n", i,
          unknown[i] ? "unknown" : int(load[i]/60), members[i] }
    '
  )" || exit 2
  while IFS='|' read -r _k _emin _mem; do
    SHARD_MEMBERS[_k]="${_mem# }"
    SHARD_EST_MIN[_k]="${_emin}"
  done <<< "$_assign"
else
  _base=$(( TOTAL_REPOS / NUM_SHARDS )); _extra=$(( TOTAL_REPOS % NUM_SHARDS )); _start=0
  for ((_k=0; _k<NUM_SHARDS; _k++)); do
    _size=$_base; [ "$_k" -lt "$_extra" ] && _size=$(( _size + 1 ))
    _mem=""; _sum=0; _unknown=0
    for ((_j=_start; _j<_start+_size; _j++)); do
      _mem="$_mem $_j"
      _wt="${PLAN_WEIGHTS[$_j]:-}"
      [ -n "$_wt" ] || _unknown=1
      _sum=$(( _sum + ${_wt:-0} ))
    done
    _start=$(( _start + _size ))
    SHARD_MEMBERS[_k]="${_mem# }"
    SHARD_EST_MIN[_k]="$(( _sum / 60 ))"
    [ "$_unknown" = "0" ] || SHARD_EST_MIN[_k]=unknown
  done
fi

# Verify artifact paths even when using the positional fallback.
for ((_k=0; _k<NUM_SHARDS; _k++)); do
  _used=" "
  for _i in ${SHARD_MEMBERS[$_k]}; do
    _name="${PLAN_NAMES[$_i]}"
    for _stem in "$_name" "${_name}.dev"; do
      case "$_used" in
        *" $_stem "*) echo "ERROR: S$(( _k + 1 )) report path collision: mg_${_stem}.json." >&2; exit 2 ;;
      esac
      _used="${_used}${_stem} "
    done
  done
done

select_shard_market() {
  local _k="$1"
  SHARD_MARKET="spot"
  SHARD_PLANNED_MIN="${SHARD_EST_MIN[$_k]:-unknown}"
  [ -n "$ONDEMAND_MIN_EST_MINUTES" ] || return 0
  if [ "$SHARD_PLANNED_MIN" = unknown ]; then
    echo "WARN: S$(( _k + 1 )) planned load unknown; market=spot" >&2
  elif [ "$SHARD_PLANNED_MIN" -ge "$ONDEMAND_MIN_EST_MINUTES" ]; then
    SHARD_MARKET="on-demand"
  fi
}

# MG_PRINT_SPLIT — preview the shard plan (counts + est scan minutes) and exit
# BEFORE any AWS call / launch. Lets you eyeball the balance for a given
# NUM_SHARDS without spending a cent.
if [ -n "${MG_PRINT_SPLIT:-}" ]; then
  echo ">>> Shard plan: ${TOTAL_REPOS} repos / ${NUM_SHARDS} shards (LPT by forecast scan time)"
  _tot=0; _maxm=0; _minm=999999; _summ=0
  for ((_k=0; _k<NUM_SHARDS; _k++)); do
    _c=0; for _x in ${SHARD_MEMBERS[$_k]}; do _c=$(( _c + 1 )); done
    _m=${SHARD_EST_MIN[$_k]:-0}
    if [ "$_m" != unknown ]; then
      [ "${_m}" -gt "${_maxm}" ] && _maxm=${_m}
      [ "${_m}" -lt "${_minm}" ] && _minm=${_m}
      _summ=$(( _summ + _m ))
    fi
    if [ -n "$ONDEMAND_MIN_EST_MINUTES" ]; then
      select_shard_market "${_k}"
      printf '    S%-3d %3d repos  ~%3sm  market=%s\n' "$(( _k + 1 ))" "${_c}" "${_m}" "${SHARD_MARKET}"
    else
      printf '    S%-3d %3d repos  ~%3sm\n' "$(( _k + 1 ))" "${_c}" "${_m}"
    fi
    _tot=$(( _tot + _c ))
  done
  echo ">>> placed ${_tot} repos"
  if [ -n "$ONDEMAND_MIN_EST_MINUTES" ] || [ -n "$PRINT_SPLIT_JSON" ]; then
    # One line per (shard, repo) for the market summary and the plan JSON.
    _plan_rows="$(
      for ((_k=0; _k<NUM_SHARDS; _k++)); do
        select_shard_market "${_k}" 2>/dev/null
        for _x in ${SHARD_MEMBERS[$_k]}; do
          printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$(( _k + 1 ))" "${SHARD_MARKET}" \
            "${SHARD_PLANNED_MIN}" "${REPOS[$_x]}" "${PLAN_WEIGHTS[$_x]:-}" "${PLAN_NAMES[$_x]}"
        done
      done
    )"
    printf '%s\n' "${_plan_rows}" | python3 -c '
import json, sys
threshold, instance, od_rate, spot_rate, out, engine, round_id, reserve = sys.argv[1:9]
shards = {}
for line in sys.stdin.read().splitlines():
    if not line:
        continue
    shard, market, planned, url, weight, name = line.split("\t")
    row = shards.setdefault(int(shard), {"shard": f"S{shard}", "market": market,
                                         "planned_minutes": None if planned == "unknown" else int(planned),
                                         "planned_seconds": 0, "repos": []})
    row["repos"].append({"name": name, "url": url,
                         "estimate_seconds": int(weight) if weight else None})
    if weight and row["planned_seconds"] is not None:
        row["planned_seconds"] += int(weight)
    else:
        row["planned_seconds"] = None
markets = {"spot": [0, 0.0], "on-demand": [0, 0.0]}
for row in shards.values():
    # Instance-hours: planned scan minutes plus the 60-minute bootstrap/clone/
    # build reserve used for MG_INSTANCE_MAX_MINUTES. Unknown loads price at 0.
    hours = ((row["planned_minutes"] or 0) + int(reserve)) / 60
    rate = float(od_rate if row["market"] == "on-demand" else spot_rate)
    markets[row["market"]][0] += 1
    markets[row["market"]][1] += hours * rate
vcpu = 32 if instance == "c7g.8xlarge" else None
if threshold:
    od, spot = markets["on-demand"], markets["spot"]
    od_vcpu = str(od[0] * vcpu) if vcpu else "unknown"
    print(f">>> market split (MG_ONDEMAND_MIN_EST_MINUTES={threshold}): on-demand {od[0]} shards"
          f" ({od_vcpu} vCPU) | spot {spot[0]} shards")
    print(f">>> cost estimate (planned minutes + {reserve} min reserve per shard): on-demand ~USD {od[1]:.2f}"
          f" @ USD {od_rate}/h (c7g.8xlarge us-east-1 on-demand list, 2026-11-03) | spot ~USD"
          f" {spot[1]:.2f} @ USD {spot_rate}/h (launcher flat spot estimate) | total ~USD"
          f" {od[1] + spot[1]:.2f}")
    if instance != "c7g.8xlarge":
        print(f">>> WARN: the on-demand constant prices c7g.8xlarge, not {instance}.")
if out:
    plan = {"schema_version": "metricguard.round_plan.v1", "round": round_id, "engine": engine,
            "instance_type": instance, "ondemand_min_est_minutes": int(threshold) if threshold else None,
            "estimate_unit": "seconds; REPO_WEIGHTS_SEC forecasts, not measurements",
            "shards": [shards[k] for k in sorted(shards)]}
    with open(out, "w") as stream:
        json.dump(plan, stream, indent=2, sort_keys=True)
        stream.write("\n")
    print(f">>> plan JSON: {out}")
' "$ONDEMAND_MIN_EST_MINUTES" "$INSTANCE_TYPE" "$ONDEMAND_HOURLY_USD" "$SPOT_HOURLY_USD" \
      "$PRINT_SPLIT_JSON" "$BRANCH" "$ROUND" "$BOOTSTRAP_RESERVE_MINUTES" || exit 2
  fi
  # The full corpus supplies all estimates used in the makespan floor.
  if [ "${LPT_WEIGHTED}" = "1" ] && [ -z "${MG_REPOS_FILE:-}" ]; then
    # A shard can never finish faster than its single heaviest repo (repos are
    # unsplittable and run sequentially), so the achievable makespan at ANY
    # shard count is max(heaviest_repo, total/NUM_SHARDS). Print both so an
    # unbalanced plan is obvious BEFORE spending money: if ideal < floor, the
    # extra shards are pure idle and NUM_SHARDS should come down toward
    # total/heaviest.
    _heavy=0; _heavy_i=0; _i=0
    while [ "${_i}" -lt "${TOTAL_REPOS}" ]; do
      if [ "${REPO_WEIGHTS_SEC[$_i]:-0}" -gt "${_heavy}" ]; then
        _heavy=${REPO_WEIGHTS_SEC[$_i]}; _heavy_i=${_i}
      fi
      _i=$(( _i + 1 ))
    done
    _heavy_m=$(( _heavy / 60 ))
    _ideal_m=$(( _summ / NUM_SHARDS ))
    echo ">>> heaviest repo: $(basename "${REPOS[$_heavy_i]}" .git) ~${_heavy_m}m  <- unsplittable makespan FLOOR"
    echo ">>> ideal load (total/${NUM_SHARDS}): ~${_ideal_m}m | planned makespan: ~${_maxm}m | lightest shard: ~${_minm}m"
    # Only warn when the idle is worth acting on (>10% of the floor). Some slack
    # under the floor is deliberate — it absorbs repo growth between rounds — so
    # a WARN on every run would just get ignored.
    if [ "${_heavy_m}" -gt 0 ] && [ "${_ideal_m}" -lt "$(( _heavy_m * 9 / 10 ))" ]; then
      # Ceiling, not floor: a fractional shard cannot carry the residual load.
      _sweet=$(( (_summ + _heavy_m - 1) / _heavy_m ))
      echo ">>> WARN: ideal load (~${_ideal_m}m) is well BELOW the floor (~${_heavy_m}m) — shards will idle."
      echo "          ~${_sweet} shards would hit the same makespan for less spot spend."
    fi
  fi
  exit 0
fi

# Validate shard selection before the first AWS call. This intentionally avoids
# associative arrays because the canonical launcher runs under macOS bash 3.2.
ONLY_SHARDS_RAW="${MG_ONLY_SHARDS:-}"
ONLY_SHARDS="${ONLY_SHARDS_RAW}"
ONLY_SHARDS="${ONLY_SHARDS//,/ }"
if [ -n "${ONLY_SHARDS_RAW}" ]; then
  if ! [[ "${ONLY_SHARDS}" =~ ^[[:space:]0-9]+$ ]]; then
    echo "ERROR: MG_ONLY_SHARDS must contain only decimal shard numbers." >&2
    exit 2
  fi
  _validated_only_shards=""
  _seen_only_shards=" "
  for _shard in ${ONLY_SHARDS}; do
    if ! [[ "${_shard}" =~ ^[0-9]+$ ]] || \
       [ "$((10#${_shard}))" -lt 1 ] || \
       [ "$((10#${_shard}))" -gt "$NUM_SHARDS" ]; then
      echo "ERROR: MG_ONLY_SHARDS entry '${_shard}' is outside 1..${NUM_SHARDS}." >&2
      exit 2
    fi
    _canonical_shard="$((10#${_shard}))"
    case "${_seen_only_shards}" in
      *" ${_canonical_shard} "*)
        echo "ERROR: MG_ONLY_SHARDS repeats shard ${_canonical_shard}." >&2
        exit 2
        ;;
    esac
    _validated_only_shards="${_validated_only_shards}${_canonical_shard} "
    _seen_only_shards="${_seen_only_shards}${_canonical_shard} "
  done
  if [ -z "${_validated_only_shards}" ]; then
    echo "ERROR: MG_ONLY_SHARDS must select at least one shard." >&2
    exit 2
  fi
  ONLY_SHARDS="${_validated_only_shards% }"
  echo ">>> MG_ONLY_SHARDS set — launching ONLY shards: ${ONLY_SHARDS}"
fi
if [ -n "$CHECKED_SEQUENCE" ] && ! [[ "$ONLY_SHARDS" =~ ^[0-9]+$ ]]; then
  echo "ERROR: --recover-from requires exactly one selected shard." >&2
  exit 2
fi

shard_repo_list() {
  local member
  for member in ${SHARD_MEMBERS[$(( $1 - 1 ))]}; do
    printf '%s\n' "${REPOS[$member]}" || return 2
  done
}

# Resolve every selected map before render outputs, preflight receipts or AWS.
# Recovery and launch then use the same validated digest for each shard.
declare -a SHARD_MAP_HASHES
for ((_shard=1; _shard<=NUM_SHARDS; _shard++)); do
  if [ -n "$ONLY_SHARDS" ]; then
    case " $ONLY_SHARDS " in *" $_shard "*) ;; *) continue ;; esac
  fi
  SHARD_MAP_HASHES[_shard]=$(shard_repo_list "$_shard" | hash_input "shard S$_shard repository list") || exit 2
done


# The out-of-corpus repo-list check runs from the engine checkout's shard
# helper; refuse an engine commit that predates it (L118e C1). No AWS call.
SHARD_HELPER_CONTRACT_ARGS=()
[ "$VALIDATE_USER_DATA_ONLY" != "1" ] || SHARD_HELPER_CONTRACT_ARGS+=(--validation-only)
[ -z "$FLEET_SOURCE_SHA" ] || SHARD_HELPER_CONTRACT_ARGS+=(--source-transports)
python3 "$(dirname "$0")/preflight_shard_helper_contract.py" "$BRANCH" \
  ${SHARD_HELPER_CONTRACT_ARGS[@]+"${SHARD_HELPER_CONTRACT_ARGS[@]}"} || {
  echo "ERROR: shard helper contract preflight failed; no AWS state was changed." >&2
  exit 2
}

# Limits versus the weight plan (L118e C3, L118f): every selected repo must fit
# MG_SCAN_TIMEOUT and every selected shard's planned minutes plus the bootstrap
# and upload reserves must fit MG_INSTANCE_MAX_MINUTES. MG_REPOS_FILE uses its
# repos' corpus weights; a repo without one needs MG_UNSIZED_REPO_SECONDS or the
# launch refuses. A launch refuses undersized limits before any AWS call unless
# MG_ALLOW_UNDERSIZED_LIMITS=1 (warned, and recorded in _LAUNCH); a render warns.
UNDERSIZED_LIMITS_OVERRIDE="${MG_ALLOW_UNDERSIZED_LIMITS:-0}"
case "$UNDERSIZED_LIMITS_OVERRIDE" in
  0|1) ;;
  *) echo "ERROR: MG_ALLOW_UNDERSIZED_LIMITS must be 0 or 1." >&2; exit 2 ;;
esac
_need_repo_seconds=0; _need_instance_minutes=0; _unsized_repos=0
for ((_k=0; _k<NUM_SHARDS; _k++)); do
  if [ -n "$ONLY_SHARDS" ]; then
    case " $ONLY_SHARDS " in *" $(( _k + 1 )) "*) ;; *) continue ;; esac
  fi
  _shard_load=0
  for _x in ${SHARD_MEMBERS[$_k]}; do
    _wt="${PLAN_WEIGHTS[$_x]:-}"
    if [ -z "$_wt" ]; then
      _unsized_repos=$(( _unsized_repos + 1 ))
      [ -n "$UNSIZED_REPO_SECONDS" ] || continue
      _wt="$UNSIZED_REPO_SECONDS"
    fi
    [ "$_wt" -le "$_need_repo_seconds" ] || _need_repo_seconds=$_wt
    _shard_load=$(( _shard_load + _wt ))
  done
  _shard_minutes=$(( (_shard_load + 59) / 60 + BOOTSTRAP_RESERVE_MINUTES + UPLOAD_RESERVE_MINUTES ))
  [ "$_shard_minutes" -le "$_need_instance_minutes" ] || _need_instance_minutes=$_shard_minutes
done
echo "Limits check: needs MG_SCAN_TIMEOUT>=${_need_repo_seconds} (set ${SCAN_TIMEOUT}) MG_INSTANCE_MAX_MINUTES>=${_need_instance_minutes} (set ${INSTANCE_MAX_MINUTES}; planned minutes + ${BOOTSTRAP_RESERVE_MINUTES} bootstrap + ${UPLOAD_RESERVE_MINUTES} upload)"
if [ "$_unsized_repos" -gt 0 ]; then
  if [ -n "$UNSIZED_REPO_SECONDS" ]; then
    echo "Unsized repos: ${_unsized_repos} selected repos without a corpus weight are sized at MG_UNSIZED_REPO_SECONDS=${UNSIZED_REPO_SECONDS}"
  elif [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
    echo "WARNING: ${_unsized_repos} selected repos have no corpus weight; a launch refuses without MG_UNSIZED_REPO_SECONDS=<seconds>." >&2
  else
    echo "ERROR: ${_unsized_repos} selected repos have no corpus weight; set MG_UNSIZED_REPO_SECONDS=<seconds> to size them. No AWS state was changed." >&2
    exit 2
  fi
fi
if [ "$_need_repo_seconds" -gt "$SCAN_TIMEOUT" ] || [ "$_need_instance_minutes" -gt "$INSTANCE_MAX_MINUTES" ]; then
  _limits_message="limits below the weight plan: need MG_SCAN_TIMEOUT>=${_need_repo_seconds} and MG_INSTANCE_MAX_MINUTES>=${_need_instance_minutes}"
  if [ "$UNDERSIZED_LIMITS_OVERRIDE" = "1" ]; then
    echo "WARNING: ${_limits_message}; accepted by MG_ALLOW_UNDERSIZED_LIMITS=1." >&2
  elif [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
    echo "WARNING: ${_limits_message}; a launch refuses without MG_ALLOW_UNDERSIZED_LIMITS=1." >&2
  else
    echo "ERROR: ${_limits_message}. Raise them or set MG_ALLOW_UNDERSIZED_LIMITS=1; no AWS state was changed." >&2
    exit 2
  fi
fi

GIT_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo "unknown")
GIT_BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "unknown")

echo "================================================================"
echo "  MetricGuard r953+r954+r955 Combined Corpus Scan Launcher"
echo "  Commit:  ${GIT_COMMIT} (${GIT_BRANCH})"
echo "  ${TOTAL_REPOS} repos across ${NUM_SHARDS} shards (LPT-balanced by measured EC2 scan wall time)"
echo "  Instance: ${INSTANCE_TYPE} (ARM64 Graviton3, ${WORKERS} workers)"
echo "  Workers: ${WORKERS} | Timeout: ${SCAN_TIMEOUT}s/repo"
echo "  S3 output: ${S3_BUCKET}/${ROUND}/"
echo "  Est. wall time: ~3-6hr (2x r953-only baseline)"
if [ -n "${V8_DEMOTION_LOGIC}" ]; then
  echo "  MG_V8_DEMOTION_LOGIC=${V8_DEMOTION_LOGIC}  *** BASELINE GATE — NOT a scoring run ***"
fi
echo "  MG_SCAN_PHASE_TIMING=${SCAN_PHASE_TIMING}"
echo "  MG_SOURCE_NAMESPACE_MEMO=${SOURCE_NAMESPACE_MEMO}"
echo "  MG_TS_SSA_PROJECT_PARALLEL=${TS_SSA_PROJECT_PARALLEL:-auto}"
echo "================================================================"
echo ""

# A real launch first renders every selected payload in a no-AWS subprocess.
# This guarantees EC2's 16 KiB user-data limit before S3 marker quarantine or
# any instance creation. Validation-only mode exits after rendering, so it
# cannot recurse and no externally supplied sentinel can bypass the preflight.
if [ "$VALIDATE_USER_DATA_ONLY" != "1" ]; then
  echo ">>> Rendering all selected user-data payloads before AWS preflight..."
  _render_args=("$ROUND")
  if [ -n "$CHECKED_SEQUENCE" ]; then
    _render_args+=(--recover-from "$CHECKED_PRIOR_ATTEMPT" "$CHECKED_SEQUENCE")
  elif [ -n "$ORIGINAL_REPOS_FILE" ]; then
    _render_args+=(--supplement-from "$ORIGINAL_REPOS_FILE")
  fi
  MG_VALIDATE_USER_DATA_ONLY=1 MG_SCAN_ATTEMPT_ID="$ATTEMPT_ID" \
    bash "$0" "${_render_args[@]}" || {
      echo "ERROR: user-data preflight failed; no AWS state was changed." >&2
      exit 2
    }
fi

# ──────────────────────────────────────────────────────────────────
# AWS prerequisites
# ──────────────────────────────────────────────────────────────────
if [ "$VALIDATE_USER_DATA_ONLY" != "1" ]; then
  "$LAUNCH_PYTHON" "$(dirname "$0")/preflight_helper_identity.py" "$BRANCH" || {
    echo "ERROR: helper identity preflight failed; no AWS state was changed." >&2
    exit 2
  }
  # R7-008 / Q18: every accepted input in RULINGS_REGISTER.json accepted_inputs
  # must be in the candidate (ancestor, or a checkable superseded / re-implemented
  # / dropped / priced disposition); a pending row never passes. The only
  # override is MG_INTEGRATION_WAIVER=<register waiver id>: the checker accepts
  # only a register entry that explicitly waives integration completeness for
  # THIS candidate SHA or THIS round and names every failing input it waives;
  # anything else is refused. A passing or waived outcome is recorded in
  # Reports/scans/<round>/ROUND_MANIFEST.json.
  _round_record_dir="$(cd "$(dirname "$0")/../.." && pwd)/Reports/scans/${ROUND}"
  "$LAUNCH_PYTHON" "$(dirname "$0")/preflight_integration_completeness.py" "$BRANCH" \
    --round "$ROUND" \
    --json "${_round_record_dir}/integration_completeness.json" \
    --round-manifest "${_round_record_dir}/ROUND_MANIFEST.json" \
    --waiver "${MG_INTEGRATION_WAIVER:-}" || {
    echo "ERROR: integration completeness preflight failed; no AWS state was changed." >&2
    exit 2
  }
fi
# ──────────────────────────────────────────────────────────────────
# Launch shards
# ──────────────────────────────────────────────────────────────────
declare -a INSTANCE_IDS
declare -a INSTANCE_SHARDS
declare -a INSTANCE_MARKETS
declare -a INSTANCE_PLANNED_MIN
declare -a FAILED_SHARDS
declare -a RECOVERY_SEQUENCE_BASES
declare -a RECOVERY_PRIOR_ATTEMPTS
declare -a RECOVERY_PRIOR_MARKERS
declare -a RECOVERY_PRIOR_ARCHIVES
declare -a USER_DATA_WARNING_ROWS
USER_DATA_WARNING_ROWS=()
declare -a RENDERED_SHARDS RENDERED_PAYLOADS RENDERED_REPORT_ROWS

write_render_artifacts() {
  local shard
  if [ -n "$USER_DATA_DIR" ]; then
    mkdir -p "$USER_DATA_DIR/repo-lists" || return 2
    printf '%s\n' "${REPOS[@]}" > "$USER_DATA_DIR/repo-lists/_corpus.txt" || return 2
    for shard in "${RENDERED_SHARDS[@]}"; do
      printf '%s\n' "${RENDERED_PAYLOADS[$shard]}" > "$USER_DATA_DIR/shard-S${shard}.sh" || return 2
      shard_repo_list "$shard" > "$USER_DATA_DIR/repo-lists/shard-S${shard}.txt" || return 2
    done
  fi
  if [ -n "$USER_DATA_REPORT" ]; then
    printf '%s\n' \
      $'round_id\tengine_sha\tattempt_id\tshard\trepo_count\tbytes\tlimit_bytes\twarning_threshold_bytes\tpercent\tstatus' \
      "${RENDERED_REPORT_ROWS[@]}" > "$USER_DATA_REPORT" || {
        echo "ERROR: cannot write user-data report: $USER_DATA_REPORT" >&2
        return 2
      }
  fi
}

# Resolve every selected S3 target before launching the first instance. A
# collision on a later shard must not be discovered after earlier shards have
# already started. Recovery removes only terminal markers here; the old reports
# remain available until a complete healthy replacement clears the prefix.
if [ "$VALIDATE_USER_DATA_ONLY" != "1" ]; then
  if [ -z "${ONLY_SHARDS}" ]; then
    # `aws s3 ls` exits 1 for a valid, empty/non-existent prefix on current
    # AWS CLI builds.  Use the low-level API so an empty fresh target is a
    # successful zero while permission/network errors still fail closed.
    _round_objects=$(aws s3api list-objects-v2 \
      --bucket "$S3_BUCKET_NAME" \
      --prefix "${ROUND}/" \
      --max-keys 1 \
      --region "$REGION" \
      --query 'KeyCount' \
      --output text 2>&1)
    _round_s3_rc=$?
    if [ "$_round_s3_rc" -ne 0 ] || ! [[ "$_round_objects" =~ ^[0-9]+$ ]]; then
      echo "ERROR: unable to verify fresh S3 target ${S3_BUCKET}/${ROUND}/: ${_round_objects}" >&2
      exit 2
    fi
    if [ "${_round_objects}" -ne 0 ]; then
      echo "ERROR: fresh-run round root is not empty: ${S3_BUCKET}/${ROUND}/" >&2
      echo "Choose a fresh round name; recovery must use explicit MG_ONLY_SHARDS." >&2
      exit 2
    fi
  fi
  for _preflight_shard in $(seq 1 "$NUM_SHARDS"); do
    if [ -n "${ONLY_SHARDS}" ]; then
      _preflight_want=0
      for _selected_shard in ${ONLY_SHARDS}; do
        [ "${_selected_shard}" = "${_preflight_shard}" ] && _preflight_want=1 && break
      done
      [ "${_preflight_want}" = "1" ] || continue
    fi
    _preflight_prefix="${S3_BUCKET}/${ROUND}/shard-S${_preflight_shard}"
    _expected_map_sha="${SHARD_MAP_HASHES[$_preflight_shard]}"
    _expected_count=0
    for _preflight_member in ${SHARD_MEMBERS[$((_preflight_shard - 1))]}; do
      _expected_count=$(( _expected_count + 1 ))
    done
    if [ -z "${ONLY_SHARDS}" ]; then
      _existing_objects=$(aws s3api list-objects-v2 \
        --bucket "$S3_BUCKET_NAME" \
        --prefix "${ROUND}/shard-S${_preflight_shard}/" \
        --max-keys 1 \
        --region "$REGION" \
        --query 'KeyCount' \
        --output text 2>&1)
      _s3_rc=$?
      if [ "$_s3_rc" -ne 0 ] || ! [[ "$_existing_objects" =~ ^[0-9]+$ ]]; then
        echo "ERROR: unable to verify fresh S3 target ${_preflight_prefix}/: ${_existing_objects}" >&2
        exit 2
      fi
      if [ "${_existing_objects}" -ne 0 ]; then
        echo "ERROR: fresh-run target is not empty: ${_preflight_prefix}/" >&2
        echo "Choose a fresh round name; recovery must use explicit MG_ONLY_SHARDS." >&2
        exit 2
      fi
    else
      _launch_listing=$(aws s3 ls "${_preflight_prefix}/_LAUNCH" --region "$REGION" 2>&1)
      _s3_rc=$?
      if [ "$_s3_rc" -ne 0 ] || [ -z "$_launch_listing" ]; then
        echo "ERROR: recovery requires an authoritative ${_preflight_prefix}/_LAUNCH manifest." >&2
        [ -n "$_launch_listing" ] && echo "${_launch_listing}" >&2
        exit 2
      fi
      _launch_body=$(aws s3 cp "${_preflight_prefix}/_LAUNCH" - --region "$REGION" 2>&1)
      _s3_rc=$?
      if [ "$_s3_rc" -ne 0 ]; then
        echo "ERROR: unable to read ${_preflight_prefix}/_LAUNCH: ${_launch_body}" >&2
        exit 2
      fi
      for _required_identity in \
        "round=${ROUND}" \
        "shard=S${_preflight_shard}" \
        "expected=${_expected_count}" \
        "engine=${BRANCH}" \
        "map=${_expected_map_sha}" \
        "source_namespace_memo=${SOURCE_NAMESPACE_MEMO}"; do
        case " $_launch_body " in
          *" ${_required_identity} "*) ;;
          *) echo "ERROR: recovery _LAUNCH identity mismatch (${_required_identity}): $_launch_body" >&2; exit 2 ;;
        esac
      done
      _prior_pins_sha=$(printf '%s\n' "$_launch_body" | sed -n 's/.* repo_pins_sha256=\([^ ]*\).*/\1/p')
      if [ "${_prior_pins_sha:-none}" != "${REPO_PINS_SHA256:-none}" ]; then
        echo "ERROR: recovery _LAUNCH repository pins hash mismatch" >&2; exit 2
      fi
      _prior_assignment_sha=$(printf '%s\n' "$_launch_body" | sed -n 's/.* fleet_assignment_sha256=\([^ ]*\).*/\1/p')
      if [ "$_prior_assignment_sha" != "$FLEET_ASSIGNMENT_SHA256" ]; then
        echo "ERROR: recovery _LAUNCH fleet assignment hash mismatch" >&2; exit 2
      fi
      _launch_attempt=$(printf '%s\n' "$_launch_body" | sed -n 's/.* attempt=\([^ ]*\).*/\1/p')
      if [ -z "$_launch_attempt" ]; then
        echo "ERROR: recovery _LAUNCH is missing its attempt identity: $_launch_body" >&2
        exit 2
      fi
      if [ "$ATTEMPT_ID" = "$_launch_attempt" ]; then
        echo "ERROR: recovery attempt ID must differ from prior attempt ${_launch_attempt}." >&2
        exit 2
      fi
      # Reserve a disjoint sequence range from the verified prior launch.
      # This orders attempts even when recovery replaces the whole instance.
      _prior_base=$(printf '%s\n' "$_launch_body" | sed -n 's/.* sequence_base=\([^ ]*\).*/\1/p')
      _prior_base="${_prior_base:-0}"
      [[ "$_prior_base" =~ ^[0-9]+$ ]] || { echo "ERROR: invalid prior shard sequence base" >&2; exit 2; }
      RECOVERY_SEQUENCE_BASES[_preflight_shard]=$(python3 -c 'import sys; print(int(sys.argv[1]) + 4294967296)' "$_prior_base")
      RECOVERY_PRIOR_ATTEMPTS[_preflight_shard]="$_launch_attempt"
      if [ -n "$CHECKED_SEQUENCE" ] &&
         { [ "$_launch_attempt" != "$CHECKED_PRIOR_ATTEMPT" ] ||
           [ "${RECOVERY_SEQUENCE_BASES[$_preflight_shard]}" != "$CHECKED_SEQUENCE" ]; }; then
        echo "ERROR: checked recovery attempt or sequence differs from the current _LAUNCH." >&2
        exit 2
      fi
      _done_listing=$(aws s3 ls "${_preflight_prefix}/_DONE" --region "$REGION" 2>&1)
      _s3_rc=$?
      # `aws s3 ls <missing key>` exits 1 with EMPTY output — that is the
      # normal "shard did not complete" recovery precondition, not an
      # inspection failure. Only a non-zero exit WITH diagnostic output
      # (auth/network/API errors print to stderr) is fatal.
      if [ "$_s3_rc" -ne 0 ] && [ -n "$_done_listing" ]; then
        echo "ERROR: unable to inspect ${_preflight_prefix}/_DONE: ${_done_listing}" >&2
        exit 2
      fi
      if [ -n "$_done_listing" ]; then
        echo "ERROR: shard S${_preflight_shard} is already COMPLETE; choose a fresh round to rerun it." >&2
        exit 2
      fi
      _terminal_marker=""
      for _candidate_marker in _FAILED _UPLOAD_FAILED _SPOT_INTERRUPTED _FINISHED_WITH_EXCEPTIONS; do
        _terminal_listing=$(aws s3 ls "${_preflight_prefix}/${_candidate_marker}" --region "$REGION" 2>&1)
        _s3_rc=$?
        if [ "$_s3_rc" -ne 0 ] && [ -n "$_terminal_listing" ]; then
          echo "ERROR: unable to inspect ${_preflight_prefix}/${_candidate_marker}: ${_terminal_listing}" >&2
          exit 2
        fi
        if [ -n "$_terminal_listing" ]; then
          [ -z "$_terminal_marker" ] || {
            echo "ERROR: recovery found multiple root terminal markers for S${_preflight_shard}." >&2
            exit 2
          }
          _terminal_marker="$_candidate_marker"
        fi
      done
      if [ -z "$_terminal_marker" ]; then
        echo "ERROR: recovery requires _FAILED, _UPLOAD_FAILED, or _SPOT_INTERRUPTED at ${_preflight_prefix}." >&2
        exit 2
      fi
      if [ "$_terminal_marker" = _FINISHED_WITH_EXCEPTIONS ]; then
        echo "ERROR: S${_preflight_shard} is finished with exceptions; use a fresh, pinned supplement." >&2
        exit 2
      fi
      _terminal_body=$(aws s3 cp "${_preflight_prefix}/${_terminal_marker}" - --region "$REGION" 2>&1)
      _s3_rc=$?
      if [ "$_s3_rc" -ne 0 ]; then
        echo "ERROR: unable to read ${_preflight_prefix}/${_terminal_marker}: ${_terminal_body}" >&2
        exit 2
      fi
      _terminal_body=$(printf '%s' "$_terminal_body" | python3 -c '
import json, sys
body = sys.stdin.read()
if body.lstrip().startswith("{"):
    value = json.loads(body)
    identity = value["attempt_identity"]
    if not (value.get("schema_version") == "metricguard.shard_terminal.v1"
            and isinstance(identity, dict) and isinstance(identity.get("repo"), str) and identity["repo"]
            and all(type(identity.get(k)) is int and identity[k] > 0 for k in ("attempt", "sequence"))
            and isinstance(value.get("message"), str)):
        raise ValueError("invalid versioned terminal marker")
    body = value["message"]
print(body, end="")
') || { echo "ERROR: invalid recovery terminal marker" >&2; exit 2; }
      case " $_terminal_body " in
          *" requested_engine=${BRANCH} "*|*" engine=${BRANCH} "*) ;;
          *) echo "ERROR: recovery engine does not match existing ${_terminal_marker}: $_terminal_body" >&2; exit 2 ;;
      esac
      case " $_terminal_body " in
          *" map=${_expected_map_sha} "*) ;;
          *) echo "ERROR: recovery shard map does not match existing ${_terminal_marker}: $_terminal_body" >&2; exit 2 ;;
      esac
      case " $_terminal_body " in
          *" attempt=${_launch_attempt} "*) ;;
          *) echo "ERROR: recovery attempt does not match existing ${_terminal_marker}: $_terminal_body" >&2; exit 2 ;;
      esac
      RECOVERY_PRIOR_MARKERS[_preflight_shard]="$_terminal_marker"
      case "$_terminal_marker" in
        _FAILED) RECOVERY_PRIOR_ARCHIVES[_preflight_shard]="failed" ;;
        _UPLOAD_FAILED) RECOVERY_PRIOR_ARCHIVES[_preflight_shard]="upload-failed" ;;
        _SPOT_INTERRUPTED) RECOVERY_PRIOR_ARCHIVES[_preflight_shard]="spot-interrupted" ;;
      esac
      _live_prior=$(aws ec2 describe-instances --region "$REGION" \
        --filters \
          "Name=tag:Round,Values=${ROUND}" \
          "Name=tag:Shard,Values=S${_preflight_shard}" \
          "Name=tag:Attempt,Values=${_launch_attempt}" \
          "Name=instance-state-name,Values=pending,running,stopping,stopped,shutting-down" \
        --query 'Reservations[].Instances[].InstanceId' --output text 2>&1)
      _s3_rc=$?
      if [ "$_s3_rc" -ne 0 ]; then
        echo "ERROR: unable to verify prior recovery attempt is terminal: ${_live_prior}" >&2
        exit 2
      fi
      if [ -n "$_live_prior" ] && [ "$_live_prior" != "None" ]; then
        echo "ERROR: prior attempt ${_launch_attempt} is still live (${_live_prior}); recovery refused." >&2
        exit 2
      fi
    fi
  done
fi

# Unchecked legacy recovery commands still need the actual size for every
# selected shard before any security group, role or S3 mutation.
if [ "$VALIDATE_USER_DATA_ONLY" != "1" ] && [ -n "$ONLY_SHARDS" ] && [ -z "$CHECKED_SEQUENCE" ]; then
  for _shard in $ONLY_SHARDS; do
    MG_ONLY_SHARDS="$_shard" MG_VALIDATE_USER_DATA_ONLY=1 MG_SCAN_ATTEMPT_ID="$ATTEMPT_ID" \
      bash "$0" "$ROUND" --recover-from "${RECOVERY_PRIOR_ATTEMPTS[$_shard]}" \
        "${RECOVERY_SEQUENCE_BASES[$_shard]}" || exit 2
  done
fi

if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
  AMI_ID="validation-only"
  VPC_ID="validation-only"
  SG_ID="validation-no-ingress"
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

SECURITY_GROUP_NAME="metricguard-benchmark-no-ingress"
SG_ID=$(aws ec2 describe-security-groups \
  --region "$REGION" \
  --filters "Name=group-name,Values=$SECURITY_GROUP_NAME" "Name=vpc-id,Values=$VPC_ID" \
  --query 'SecurityGroups[0].GroupId' \
  --output text 2>/dev/null)

if [ "$SG_ID" = "None" ] || [ -z "$SG_ID" ]; then
  if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
    SG_ID="validation-no-ingress"
    echo "Security group preflight: would create $SECURITY_GROUP_NAME with no ingress"
  else
    echo "Creating no-ingress security group in VPC $VPC_ID..."
    SG_ID=$(aws ec2 create-security-group \
      --group-name "$SECURITY_GROUP_NAME" \
      --description "MetricGuard benchmark egress only - no inbound access" \
      --vpc-id "$VPC_ID" \
      --region "$REGION" \
      --query 'GroupId' --output text)
  fi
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
  aws iam attach-role-policy --role-name "$PROFILE_NAME" \
    --policy-arn arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore 2>/dev/null || true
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

# Resolve the round corpus object before any launch. A fresh run publishes it;
# recovery verifies the original, or publishes it when an earlier launcher left
# none. Either way it is read back and hashed; any mismatch launches nothing.
if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
  echo "Repository corpus: would write ${S3_BUCKET}/${CORPUS_KEY} sha256=${CORPUS_SHA256} (${#REPOS[@]} repos)"
else
  _corpus_present=0
  if [ -n "$ONLY_SHARDS" ]; then
    _corpus_listing=$(aws s3 ls "${S3_BUCKET}/${CORPUS_KEY}" --region "$REGION" 2>&1)
    _corpus_rc=$?
    if [ "$_corpus_rc" -ne 0 ] && [ -n "$_corpus_listing" ]; then
      echo "ERROR: unable to inspect ${S3_BUCKET}/${CORPUS_KEY}: ${_corpus_listing}" >&2; exit 2
    fi
    [ -z "$_corpus_listing" ] || _corpus_present=1
  fi
  if [ "$_corpus_present" = "0" ]; then
    printf '%s\n' "${REPOS[@]}" | aws s3 cp - "${S3_BUCKET}/${CORPUS_KEY}" --region "$REGION" >/dev/null || {
      echo "ERROR: repo_corpus_publish_failed: ${CORPUS_KEY}; no shard launched" >&2; exit 2;
    }
  fi
  _corpus_readback=$(aws s3 cp "${S3_BUCKET}/${CORPUS_KEY}" - --region "$REGION" |
    hash_input "repository corpus readback ($CORPUS_KEY)") || _corpus_readback=""
  [ "$_corpus_readback" = "$CORPUS_SHA256" ] || {
    echo "ERROR: repo_corpus_unverified: ${CORPUS_KEY} read back as ${_corpus_readback}, expected ${CORPUS_SHA256}; no shard launched" >&2
    exit 2
  }
fi

# Resolve the round's one immutable pins object before any launch/quarantine.
# Recovery reads and verifies it, and never replaces it. The per-shard _LAUNCH
# identities below bind even an unpinned recovery to the original pins state.
if [ -n "$REPO_PINS_SHA256" ]; then
  if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
    echo "Repository pins: would write ${S3_BUCKET}/${REPO_PINS_KEY} sha256=${REPO_PINS_SHA256} (recovery: verify only)"
  elif [ -n "$ONLY_SHARDS" ]; then
    _pins_tmp=$(mktemp) || exit 2
    if ! aws s3 cp "${S3_BUCKET}/${REPO_PINS_KEY}" "$_pins_tmp" --region "$REGION" --only-show-errors; then
      rm -f "$_pins_tmp"
      echo "ERROR: repository_pins_fetch_failed: ${REPO_PINS_KEY}" >&2; exit 2;
    fi
    _round_pins_sha=$(python3 -I -B -c '
import hashlib
import sys

digest = hashlib.sha256()
with open(sys.argv[1], "rb") as pins:
    for chunk in iter(lambda: pins.read(65536), b""):
        digest.update(chunk)
print(digest.hexdigest())
' "$_pins_tmp") || {
      rm -f "$_pins_tmp"
      echo "ERROR: SHA-256 failed for repository pins readback ($REPO_PINS_KEY)." >&2
      exit 2
    }
    rm -f "$_pins_tmp"
    [ "$_round_pins_sha" = "$REPO_PINS_SHA256" ] || {
      echo "ERROR: repository_pins_hash_mismatch: ${REPO_PINS_KEY}" >&2; exit 2;
    }
  else
    _pins_tmp=$(mktemp) || exit 2
    printf '%s\n' "$REPO_PIN_LINES" > "$_pins_tmp" || { rm -f "$_pins_tmp"; exit 2; }
    _pins_rc=0
    aws s3api put-object --bucket "$S3_BUCKET_NAME" --key "$REPO_PINS_KEY" \
      --body "$_pins_tmp" --if-none-match '*' --region "$REGION" >/dev/null || _pins_rc=$?
    rm -f "$_pins_tmp"
    [ "$_pins_rc" -eq 0 ] || {
      echo "ERROR: repository_pins_publish_failed: ${REPO_PINS_KEY}; no shard launched" >&2; exit 2;
    }
  fi
fi

# Publish the same accepted assignment that supplied the shard plan. Its
# content-addressed key is shared by all shards, including sparse recoveries.
if [ -n "${FLEET_SOURCE_SHA:-}" ]; then
  _fleet_source_key="${ROUND}/_fleet_assignment-${FLEET_SOURCE_SHA}.json"
  if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
    echo "Source transports: would use ${S3_BUCKET}/${_fleet_source_key} sha256=${FLEET_SOURCE_SHA}"
  else
    if [ -z "$ONLY_SHARDS" ]; then
      aws s3api put-object --bucket "$S3_BUCKET_NAME" --key "$_fleet_source_key" \
        --body "$FLEET_ASSIGNMENT" --if-none-match '*' --region "$REGION" >/dev/null || exit 2
    fi
    _fleet_source_hash=$(aws s3 cp "${S3_BUCKET}/${_fleet_source_key}" - --region "$REGION" |
      hash_input "source transport assignment readback") || exit 2
    [ "$_fleet_source_hash" = "$FLEET_SOURCE_SHA" ] || {
      echo "ERROR: source transport assignment readback differs; no shard launched." >&2
      exit 2
    }
  fi
fi

stamp_bootstrap_terminal() {
  python3 -c 'import json, sys; json.dump({"schema_version": "metricguard.shard_terminal.v1", "attempt_identity": {"repo": "__bootstrap__", "attempt": 1, "sequence": int(sys.argv[1])}, "message": sys.stdin.read(), "final_log": {"status": "not_started"}}, sys.stdout)' "$SHARD_SEQUENCE_BASE"
}

for SHARD in $(seq 1 "$NUM_SHARDS"); do
  if [ -n "${ONLY_SHARDS}" ]; then
    _want=0
    for _s in ${ONLY_SHARDS}; do [ "${_s}" = "${SHARD}" ] && _want=1 && break; done
    [ "${_want}" = "1" ] || continue
  fi
  idx=$(( SHARD - 1 ))
  SHARD_MEMBER_IDX="${SHARD_MEMBERS[$idx]}"
  SHARD_COUNT=0
  for i in ${SHARD_MEMBER_IDX}; do
    SHARD_COUNT=$(( SHARD_COUNT + 1 ))
  done

  # Expand the empty legacy assignment exactly as before on unpinned runs.
  SHARD_PIN_ASSIGNMENT='REPO_PINS=""'
  if [ -n "$REPO_PINS_SHA256" ]; then
    SHARD_PIN_ASSIGNMENT="REPO_PINS=\$(cat /tmp/mg_pins)"
  fi
  if [ -n "$FLEET_SOURCE_SHA" ]; then
    # The checked-out helper loads the verified pins and assignment. Source
    # from the already-verified cwd to keep this variant under 15,000 bytes.
    SHARD_PIN_ASSIGNMENT="MG_FLEET_SOURCE=$FLEET_SOURCE_SHA"
  fi

  select_shard_subnet "$SHARD"
  select_shard_market "$idx"
  _planned_display="unknown"
  [ "$SHARD_PLANNED_MIN" = unknown ] || _planned_display="~${SHARD_PLANNED_MIN}m"
  echo "Shard S${SHARD}: ${SHARD_COUNT} repos (${_planned_display} est scan) market=${SHARD_MARKET} subnet=${SHARD_SUBNET_ID} az=${SHARD_AZ}"
  SHARD_MAP_SHA="${SHARD_MAP_HASHES[$SHARD]}"
  SHARD_SEQUENCE_BASE="${RECOVERY_SEQUENCE_BASES[$SHARD]:-${CHECKED_SEQUENCE:-1}}"

  # UserData notes (kept OUT of the heredoc: every byte inside it counts
  # against EC2's 16384-byte UserData limit, and the shard runs at ~99% of it):
  #  * rolling wrapper log — the scan security group intentionally has no
  #    ingress, so a rolling copy of the wrapper log is published to S3 for VS
  #    Code tasks to tail without opening SSH; the terminal path later replaces
  #    it with the final log.
  #  * bootstrap FIRST, manifest SECOND (why: mg_create_source_manifest).
  #  * canonical source provenance is checked before starting the scan.
  #  * clone pins (MG_REPO_PINS_FILE) are applied in the clone loop before the
  #    SHA capture, and fail the shard rather than fall through to branch HEAD.
  #  * P/D/G/M/A/F/L/V/X are payload-local aliases for repeated paths and IDs;
  #    canonical names are restored before the pinned shard helper is sourced.
  # The writer, Spot monitor, watchdog and EXIT arbitrate on one local link.
  # The watchdog and bootstrap failure owners exclude the finished writer.
  # On a refused put the same owner retries the same marker, since a lost
  # acknowledgement could already have left those bytes at the root key.
  # The independent hard shutdown never writes a marker or needs the claim.
  WATCHDOG_USER_DATA=$(cat << WATCHDOG_EOF
( [ ! -e /tmp/mg_deadline_cancelled ]||exit; sleep $(( INSTANCE_MAX_MINUTES * 60 - 120 )) & _timer=\$!;echo "\$_timer">/run/mg_ec2_watchdog_sleep.pid;wait "\$_timer"||:;[ ! -e /tmp/mg_deadline_cancelled ]&&ln -sn watchdog "\$O" 2>/dev/null||exit;touch /tmp/mg_watchdog_fired;sg finalize "\$L" INSTANCE_DEADLINE;printf 'FAILED reason=watchdog_timeout exit=124 requested_engine=%s map=%s attempt=%s\\n' "\$ENGINE_REV" "\$M" "\$A">"\$X.watchdog";sg stamp-marker "\$X.watchdog" "\$X";snap;r=0;cp3 "\$X" "\$P/_FAILED"||cp3 "\$X" "\$P/_FAILED"||r=\$?;timeout 60 aws s3 sync "\$D/" "\$F/reports/" --region "\$REGION" --only-show-errors||true;cp3 "\$L" "\$P/shard-S${SHARD}.log"||:;exit "\$r" ) &
WATCHDOG_PID=\$!
WATCHDOG_EOF
)
  USER_DATA=$(cat << USERDATA_EOF
#!/bin/bash
L=/var/log/metricguard-shard-S${SHARD}-active.log
exec >"\$L" 2>&1
set -euo pipefail
set -x

ROUND="${ROUND}"
SHARD="${SHARD}"
SHARD_COUNT="${SHARD_COUNT}"
S3_BUCKET="${S3_BUCKET}"
ENGINE_REV="${BRANCH}"
P="\$S3_BUCKET/\$ROUND/shard-S\$SHARD"
D="/opt/MetricGuard/Reports/oss_\$ROUND"
M="${SHARD_MAP_SHA}"
A="${ATTEMPT_ID}"
G=/tmp/mg_guard
V=/tmp/shard_provenance.json
X=/tmp/shard_failed
O=/tmp/mg_terminal_owner
F="\$P/attempt-\$A-failed"
FAILURE_REASON="bootstrap_or_upload_failure"
${SOURCE_NAMESPACE_MEMO_ENV}${REPO_PINS_ENV}
export REGION="${REGION}" MG_SCAN_ROUND="\$ROUND" MG_SCAN_SHARD_ID="S\$SHARD" \
MG_SCAN_ATTEMPT_ID="\$A" MG_SCAN_SEQUENCE_BASE="${SHARD_SEQUENCE_BASE}" MG_SCAN_REQUESTED_ENGINE="\$ENGINE_REV" \
MG_SCAN_SHARD_MAP_SHA256="\$M"
printf '{"schema_version":"metricguard.shard_provenance.v1","engine":{"requested_revision":"%s","revision":null},"rules":{"content_root":null},"source_manifest":{"status":"not_created"},"artifact":{"status":"diagnostic-only","completion_status":"in_progress","shard_id":"%s","attempt_id":"%s","round_id":"%s","shard_map_sha256":"%s"}${REPO_PINS_PROVENANCE:+,}${REPO_PINS_PROVENANCE%,}}\n' \
"\$ENGINE_REV" "S\$SHARD" "\$A" "\$ROUND" "\$M"${REPO_PINS_PROVENANCE_ARG}>"\$V"
cp3(){ timeout 20 aws s3 cp "\$@" --region "\$REGION" --cli-connect-timeout 5 --cli-read-timeout 10; }
snap(){ local f;for f in repo_status.json heartbeat.json;do cp3 "\$G/\$f" "\$P/\$f"||:;done; }
( sleep $(( INSTANCE_MAX_MINUTES * 60 )); timeout 15 /sbin/shutdown -h now || true; sleep 10; halt -f ) &
HARD_DEADLINE_PID=\$!
sg(){ python3 /tmp/mg_stall_guard.py "\$@"; }
active_shard_exit() {
  _r=\$?
  trap - EXIT
  [ "\$_r" -ne 0 ]||return
  set +e
  ln -sn failure "\$O" 2>/dev/null
  case "\$(readlink "\$O")" in
    (spot) wait "\${SPOT_WATCH_PID:-0}" 2>/dev/null;return;;
    (watchdog) wait "\${WATCHDOG_PID:-0}" 2>/dev/null;return;;
    (failure) ;;
    (publication) [ -f /tmp/mg_finished_marker_absent ]||return;;
    (*) echo "Terminal claim failed";return;;
  esac
  kill "\${WATCHDOG_PID:-}" "\${LIVE_LOG_UPLOAD_PID:-}" \
"\${REPORT_UPLOAD_PID:-}" "\${SPOT_WATCH_PID:-}" 2>/dev/null||true
  wait "\${LIVE_LOG_UPLOAD_PID:-}" 2>/dev/null||true
  [ ! -e /tmp/mg_spot_interrupted ]||return
  _e="\${HEAD_SHA:-unverified}"
  _m="\${EXPECTED_MAP_SHA:-\$M}"
  _p="\${PROVENANCE_EXIT_PREFIX:-\$F}"
  printf 'SHARD_S${SHARD}_FAILED reason=%s exit=%s expected=${SHARD_COUNT} requested_engine=%s engine=%s map=%s attempt=%s\n' \
"\$FAILURE_REASON" "\$_r" "\$ENGINE_REV" "\$_e" "\$_m" "\$A">"\$X.exit"
  sg stamp-marker "\$X.exit" "\$X"||return
  if declare -F mg_publish_active_shard_failure >/dev/null 2>&1; then
    mg_publish_active_shard_failure "\$D" "\$_p" "\$P" "\$A"
  else
    cp3 "\$V" "\$_p/shard_provenance.json"
    cp3 "\$L" "\$P/shard-S${SHARD}.log"
    cp3 "\$X" "\$_p/_FAILED"
    cp3 "\$X" "\$P/_FAILED"||cp3 "\$X" "\$P/_FAILED"
  fi
  sg finalize "\$L" FAILED||true
  snap
  shutdown -h now||true
}
trap active_shard_exit EXIT
export MG_INSTANCE_MAX_MINUTES="${INSTANCE_MAX_MINUTES}" MG_GUARD_DIR="\$G"
export MG_REPO_IDLE_SECONDS="${MG_REPO_IDLE_SECONDS:-600}"
python3 -c 'import base64,bz2;open("/tmp/mg_stall_guard.py","wb").write(bz2.decompress(base64.b85decode("${GUARD_PAYLOAD}")))'
_rf(){ FAILURE_REASON=repo_list_\$1;exit 1;}
timeout 120 aws s3 cp "\$P/repos.txt" /tmp/mg_repos --region "\$REGION"||_rf fetch_failed
echo "\$M  /tmp/mg_repos"|sha256sum -c --quiet -||_rf hash_mismatch
[ -s /tmp/mg_repos ]||_rf empty
SHARD_REPOS=();while read -r u;do SHARD_REPOS+=("\$u");done</tmp/mg_repos
sg init --collisions "${COLLISION_NAMES}" "\${SHARD_REPOS[@]}"
sg probe
chmod -R a+rwX "\$G"
mg_guard() {
  gp=\$1 gi=\$2 gm=\$3
  shift 3
  gl="/tmp/mg_guard/\$gp.log" gr=0
  python3 /tmp/mg_stall_guard.py run --phase "\$gp" --idle "\$gi" --maximum "\$gm" --log "\$gl" -- "\$@">"\$gl" 2>&1||gr=\$?
  cat "\$gl"
  return "\$gr"
}


( set +x
  while true; do
    timeout 20 aws s3 cp "\$L" "\$P/shard-S${SHARD}.live.log" \
--region ${REGION} --only-show-errors >/dev/null 2>&1 || true
    for s in "\$G"/heartbeat.json "\$G"/repo_status.json "\$G"/*.stacks.json "\$G"/*.python-stacks.txt;do
      [ -f "\$s" ]&&cp3 "\$s" "\$P/\${s##*/}"||:
    done
    sleep 10
  done ) &
LIVE_LOG_UPLOAD_PID=\$!

${WATCHDOG_USER_DATA}${REPO_PIN_BOOTSTRAP}

echo "\$ROUND Shard S\$SHARD/${NUM_SHARDS} (\$SHARD_COUNT repos)"

PKGS="python3.14 python3.14-pip python3.14-devel git jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu"
mg_guard boot-packages ${MG_BOOT_IDLE_SECONDS:-300} ${MG_BOOT_MAX_SECONDS:-1800} bash -c 'dnf install -y -q "\$@" || yum install -y -q "\$@"' bash \$PKGS
echo "=== dnf/yum install done ==="
systemctl enable --now amazon-ssm-agent || true

mg_guard boot-go ${MG_BOOT_IDLE_SECONDS:-300} ${MG_BOOT_MAX_SECONDS:-1800} bash -o pipefail -c 'curl -fsSL https://go.dev/dl/go1.27.0.linux-arm64.tar.gz | tar -C /usr/local -xz'
ln -sf /usr/local/go/bin/go /usr/local/bin/go
go version || :

mg_guard boot-dotnet ${MG_BOOT_IDLE_SECONDS:-300} ${MG_BOOT_MAX_SECONDS:-1800} bash -c 'curl -fsSL -m 60 --retry 2 -o /tmp/d https://dot.net/v1/dotnet-install.sh&&timeout 480 bash /tmp/d -c 10.0 -i /usr/share/dotnet'||:
ln -sf /usr/share/dotnet/dotnet /usr/local/bin/dotnet || true
export DOTNET_ROOT=/usr/share/dotnet

set +x
GH_TOKEN=\$(timeout 120 aws secretsmanager get-secret-value --secret-id metricguard/staging/github-token --region "\$REGION" --query SecretString --output text)
[ -z "\$GH_TOKEN" ] && { echo "ERROR: No GitHub token"; exit 1; }
export GONOSUMCHECK=* GONOSUMDB=* GOFLAGS=-mod=mod GOPRIVATE=github.com/*

cd /opt
GH_AUTH=\$(printf 'x-access-token:%s' "\$GH_TOKEN" | base64 -w0)
echo "=== cloning pinned MetricGuard commit \$ENGINE_REV ==="
mg_guard engine-clone ${MG_CLONE_IDLE_SECONDS:-180} ${MG_CLONE_MAX_SECONDS:-900} git clone \\
-c http."https://github.com/".extraheader="AUTHORIZATION: basic \$GH_AUTH" \\
"https://github.com/Yossi-Cohen19/MetricGuard.git" || { echo "ERROR: MetricGuard clone failed"; exit 1; }
cd MetricGuard || { echo "ERROR: cd MetricGuard"; exit 1; }
${ENGINE_BUNDLE_BOOTSTRAP}
mg_guard engine-checkout ${MG_CLONE_IDLE_SECONDS:-180} ${MG_CLONE_MAX_SECONDS:-900} git checkout --detach "\$ENGINE_REV"
HEAD_SHA=\$(git rev-parse HEAD)
HEAD_SHA_NORMALIZED=\$(printf '%s' "\$HEAD_SHA" | tr 'A-F' 'a-f')
if [ "\$HEAD_SHA_NORMALIZED" != "\$ENGINE_REV" ]; then
  echo "ERROR: checked-out HEAD \$HEAD_SHA does not match pinned commit \$ENGINE_REV"
  exit 1
fi
echo "MetricGuard HEAD verified at \$HEAD_SHA"
export MG_ENGINE_COMMIT="\$HEAD_SHA"
${PROCESS_HEARTBEAT_BOOTSTRAP}
source scripts/ec2/provenance_upload.sh
source scripts/ec2/active_findings_artifact_upload.sh
EXPECTED_MAP_SHA="\$M"
mg_start_spot_interruption_monitor "\$P" "\$A" "\$D" "\$L" "\${ENGINE_REV}" "\${EXPECTED_MAP_SHA}"
unset GH_TOKEN GH_AUTH
set -x

ACTIVE_SHARD_PREFIX="\$P"
REPORT_DIR="\$D"
ATTEMPT_ID="\$A"
PROVENANCE_EXIT_PREFIX="\$F"
MG_M2_S3_CACHE="${MG_M2_S3_CACHE:-}"
MG_EC2_UPLOAD="${MG_EC2_UPLOAD:-0}"
MG_SEMGREP_EXPERIMENTAL="${MG_SEMGREP_EXPERIMENTAL:-0}"
MG_GO_CLOSED_SET_INDEX="${MG_GO_CLOSED_SET_INDEX:-1}"
MG_GO_TRACE_PARALLEL="${MG_GO_TRACE_PARALLEL:-0}"
MG_COFIRE_TIE_DEBUG="${MG_COFIRE_TIE_DEBUG:-1}"
MG_SEMGREP_FILE_BUDGET_S="${MG_SEMGREP_FILE_BUDGET_S:-300}"
MG_JAVA_AUTO_RESOLVE_DEPS="${MG_JAVA_AUTO_RESOLVE_DEPS:-1}"
MG_CS_AUTO_RESTORE_DEPS="${MG_CS_AUTO_RESTORE_DEPS:-1}"
TS_SSA_PROJECT_PARALLEL="${TS_SSA_PROJECT_PARALLEL}"
${TS_SSA_HEAP_EXPORT}V8_ENV_PREFIX="${V8_ENV_PREFIX}"
SCAN_PHASE_TIMING="${SCAN_PHASE_TIMING}"
SCAN_TIMEOUT="${SCAN_TIMEOUT}"
MG_CLONE_IDLE_SECONDS="${MG_CLONE_IDLE_SECONDS:-180}"
MG_CLONE_MAX_SECONDS="${MG_CLONE_MAX_SECONDS:-900}"
MG_BUILD_IDLE_SECONDS="${MG_BUILD_IDLE_SECONDS:-600}"
MG_BUILD_MAX_SECONDS="${MG_BUILD_MAX_SECONDS:-3600}"
WORKERS="${WORKERS}"

COLLISION_NAMES="${COLLISION_NAMES}"
${SHARD_PIN_ASSIGNMENT}

$(if [ -n "$FLEET_SOURCE_SHA" ]; then
  printf '%s\n' 'source scripts/ec2/run_active_findings_shard.sh'
else
  cat <<'SHARD_HELPER_EOF'
[ -r /opt/MetricGuard/scripts/ec2/run_active_findings_shard.sh ] || { echo "ERROR: shard helper missing or unreadable"; exit 1; }
source /opt/MetricGuard/scripts/ec2/run_active_findings_shard.sh
SHARD_HELPER_EOF
fi)
USERDATA_EOF
)

  # Shell indentation and blank lines are cosmetic. The embedded Python is
  # compressed, so trimming all modes preserves its indentation and behavior.
  USER_DATA=$(printf '%s\n' "$USER_DATA" | sed 's/^[[:blank:]]*//; /^$/d') || exit 2
  USER_DATA_BYTES=$(printf '%s' "$USER_DATA" | LC_ALL=C wc -c | tr -d '[:space:]')
  echo "  User data: ${USER_DATA_BYTES}/${USER_DATA_LIMIT_BYTES} bytes"
  USER_DATA_PERCENT=$(awk -v bytes="$USER_DATA_BYTES" -v limit="$USER_DATA_LIMIT_BYTES" \
    'BEGIN { printf "%.2f", (100 * bytes) / limit }')
  USER_DATA_STATUS="OK"
  if [ -z "${MG_REPOS_FILE:-}" ] && [ -z "${MG_NUM_SHARDS:-}" ] && \
     [ "$USER_DATA_BYTES" -gt "$USER_DATA_INTERNAL_BUDGET_BYTES" ]; then
    USER_DATA_STATUS="OVER_INTERNAL_BUDGET"
  elif [ "$USER_DATA_BYTES" -gt "$USER_DATA_LIMIT_BYTES" ]; then
    USER_DATA_STATUS="OVER_LIMIT"
  elif [ "$USER_DATA_BYTES" -ge "$USER_DATA_WARNING_BYTES" ]; then
    USER_DATA_STATUS="WARN"
  fi
  if [ -n "$USER_DATA_REPORT" ]; then
    printf -v _render_row '%s\t%s\t%s\tS%s\t%s\t%s\t%s\t%s\t%s\t%s' \
      "$ROUND" "$BRANCH" "$ATTEMPT_ID" "$SHARD" "$SHARD_COUNT" \
      "$USER_DATA_BYTES" "$USER_DATA_LIMIT_BYTES" "$USER_DATA_WARNING_BYTES" \
      "$USER_DATA_PERCENT" "$USER_DATA_STATUS" || exit 2
    RENDERED_REPORT_ROWS+=("$_render_row")
  fi
  if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
    _user_data_sha=$(printf '%s' "$USER_DATA" | hash_input "shard S$SHARD user data") || exit 2
    if [ -n "$USER_DATA_DIR" ]; then
      printf '%s\n' "$USER_DATA" | bash -n || exit 2
      RENDERED_SHARDS+=("$SHARD")
      RENDERED_PAYLOADS[SHARD]="$USER_DATA"
    fi
  fi
  if [ "$USER_DATA_STATUS" = "OVER_INTERNAL_BUDGET" ]; then
    echo "ERROR: shard S${SHARD} user data exceeds MetricGuard's ${USER_DATA_INTERNAL_BUDGET_BYTES}-byte internal budget" >&2
  elif [ "$USER_DATA_STATUS" = "OVER_LIMIT" ]; then
    echo "ERROR: shard S${SHARD} user data exceeds EC2's ${USER_DATA_LIMIT_BYTES}-byte limit" >&2
  elif [ "$USER_DATA_STATUS" = "WARN" ]; then
    printf 'WARNING: shard S%s user data uses %s/%s bytes (>= %s%% warning threshold at %s bytes)\n' \
      "$SHARD" "$USER_DATA_BYTES" "$USER_DATA_LIMIT_BYTES" \
      "$USER_DATA_WARNING_PERCENT" "$USER_DATA_WARNING_BYTES" >&2
    USER_DATA_WARNING_ROWS+=("S${SHARD}=${USER_DATA_BYTES}")
  fi
  case "$USER_DATA_STATUS" in
    OVER_*)
      # The checker uses the measured bytes even when it rejects the budget.
      [ "$VALIDATE_USER_DATA_ONLY" != "1" ] || write_render_artifacts
      exit 2
      ;;
  esac
  if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
    echo "  Repo list: repos.txt sha256=$SHARD_MAP_SHA (${SHARD_COUNT} repos) user data sha256=$_user_data_sha"
    continue
  fi

  SHARD_S3_PREFIX="${S3_BUCKET}/${ROUND}/shard-S${SHARD}"
  PRIOR_ATTEMPT="${RECOVERY_PRIOR_ATTEMPTS[$SHARD]:-}"
  PRIOR_MARKER="${RECOVERY_PRIOR_MARKERS[$SHARD]:-_FAILED}"
  PRIOR_ARCHIVE="${RECOVERY_PRIOR_ARCHIVES[$SHARD]:-failed}"
  if [ -n "$PRIOR_ATTEMPT" ]; then
    aws s3 cp "${SHARD_S3_PREFIX}/${PRIOR_MARKER}" \
      "${SHARD_S3_PREFIX}/attempt-${PRIOR_ATTEMPT}-${PRIOR_ARCHIVE}/${PRIOR_MARKER}" \
      --region "$REGION" >/dev/null || {
        echo "ERROR: failed to preserve prior S${SHARD} terminal evidence." >&2
        exit 2
      }
  fi
  # market/ondemand_min_est_minutes/subnet_spread are operational metadata
  # (like subnet/az): recovery identity does not bind them; the round monitor
  # carries the threshold and spread into its supplement command.
  _launch_record=$(printf 'LAUNCH round=%s shard=S%s expected=%s engine=%s map=%s attempt=%s market=%s ondemand_min_est_minutes=%s subnet_spread=%s unsized_s=%s undersized_override=%s source_namespace_memo=%s repo_pins_sha256=%s subnet=%s az=%s sequence_base=%s\n' \
    "$ROUND" "$SHARD" "$SHARD_COUNT" "$BRANCH" "$SHARD_MAP_SHA" "$ATTEMPT_ID" "${SHARD_MARKET:-spot}" "${ONDEMAND_MIN_EST_MINUTES:-none}" "${SUBNET_SPREAD:-0}" "${UNSIZED_REPO_SECONDS:-none}" "${UNDERSIZED_LIMITS_OVERRIDE:-0}" "$SOURCE_NAMESPACE_MEMO" "${REPO_PINS_SHA256:-none}" "$SHARD_SUBNET_ID" "$SHARD_AZ" "$SHARD_SEQUENCE_BASE") || exit 2
  printf '%s report_set=1%s\n' "$_launch_record" "${FLEET_ASSIGNMENT_SHA256:+ fleet_assignment_sha256=$FLEET_ASSIGNMENT_SHA256}" \
    | aws s3 cp - "${SHARD_S3_PREFIX}/_LAUNCH" --region "$REGION" >/dev/null || {
      echo "ERROR: failed to publish ${SHARD_S3_PREFIX}/_LAUNCH; shard not launched." >&2
      exit 2
    }
  # The instance trusts only a repos.txt whose SHA-256 equals M: upload it,
  # read it back and hash it before run-instances. Unverified -> this shard
  # does not launch; it gets a terminal _FAILED for its own attempt, so
  # MG_ONLY_SHARDS can recover it (a prior marker is already archived above).
  _list_readback=""
  _list_hash_failed=0
  if shard_repo_list "$SHARD" | aws s3 cp - "${SHARD_S3_PREFIX}/repos.txt" --region "$REGION" >/dev/null; then
    _list_readback=$(aws s3 cp "${SHARD_S3_PREFIX}/repos.txt" - --region "$REGION" |
      hash_input "shard S$SHARD repository list readback") || {
        _list_readback=""
        _list_hash_failed=1
      }
  fi
  if [ "$_list_readback" != "$SHARD_MAP_SHA" ]; then
    echo "  FAILED S${SHARD}: repo_list_upload_unverified (repos.txt read back as ${_list_readback:-unreadable}, map ${SHARD_MAP_SHA}); not launched"
    if [ -n "$PRIOR_ATTEMPT" ]; then
      aws s3 rm "${SHARD_S3_PREFIX}/${PRIOR_MARKER}" --region "$REGION" >/dev/null || true
    fi
    printf 'SHARD_S%s_FAILED reason=repo_list_upload_unverified exit=2 expected=%s requested_engine=%s engine=unverified map=%s attempt=%s\n' \
      "$SHARD" "$SHARD_COUNT" "$BRANCH" "$SHARD_MAP_SHA" "$ATTEMPT_ID" \
      | stamp_bootstrap_terminal | aws s3 cp - "${SHARD_S3_PREFIX}/_FAILED" --region "$REGION" >/dev/null || \
        echo "ERROR: also failed to publish ${SHARD_S3_PREFIX}/_FAILED" >&2
    # A failed hash pipeline invalidates this invocation after recording custody.
    [ "$_list_hash_failed" -eq 0 ] || exit 2
    FAILED_SHARDS+=("$SHARD")
    continue
  fi
  if [ -n "$PRIOR_ATTEMPT" ]; then
    aws s3 rm "${SHARD_S3_PREFIX}/${PRIOR_MARKER}" --region "$REGION" >/dev/null || {
      echo "ERROR: failed to quarantine prior S${SHARD} terminal marker." >&2
      exit 2
    }
    PRIOR_FAILED_LEFT=$(aws s3 ls "${SHARD_S3_PREFIX}/${PRIOR_MARKER}" --region "$REGION" 2>&1)
    # Missing key after the rm is SUCCESS (aws s3 ls exits 1, empty output).
    # Fatal only when the marker is still listed, or the probe errored with
    # diagnostic output.
    if [ -n "$PRIOR_FAILED_LEFT" ]; then
      echo "ERROR: prior S${SHARD} terminal marker remains after quarantine." >&2
      exit 2
    fi
  fi

  # On-demand omits the market option entirely; spot argv is unchanged. The
  # empty-array guard keeps bash 3.2 `set -u` from rejecting an empty expansion.
  MARKET_ARGS=(--instance-market-options '{"MarketType":"spot","SpotOptions":{"SpotInstanceType":"one-time"}}')
  [ "${SHARD_MARKET:-spot}" != "on-demand" ] || MARKET_ARGS=()
  # Accept a single ID from stdout after a successful call. AWS diagnostics
  # go directly to stderr, including warnings on a successful response.
  if
    INSTANCE_ID=$(aws ec2 run-instances \
    --region "$REGION" \
    --image-id "$AMI_ID" \
    --instance-type "$INSTANCE_TYPE" \
    ${MARKET_ARGS[@]+"${MARKET_ARGS[@]}"} \
    --key-name "$KEY_NAME" \
    --security-group-ids "$SG_ID" \
    --subnet-id "$SHARD_SUBNET_ID" \
    --associate-public-ip-address \
    ${PROFILE_ARN:+--iam-instance-profile "Arn=$PROFILE_ARN"} \
    --block-device-mappings "[{\"DeviceName\":\"/dev/xvda\",\"Ebs\":{\"VolumeSize\":${DISK_SIZE},\"VolumeType\":\"gp3\",\"Iops\":6000,\"Throughput\":400,\"Encrypted\":true}}]" \
    --metadata-options "HttpTokens=required,HttpEndpoint=enabled,HttpPutResponseHopLimit=2" \
    --user-data "$USER_DATA" \
    --instance-initiated-shutdown-behavior terminate \
    --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-${ROUND}-combined-S${SHARD}},{Key=Round,Value=${ROUND}},{Key=Shard,Value=S${SHARD}},{Key=Attempt,Value=${ATTEMPT_ID}},{Key=Wave,Value=combined-r953-r954-r955}]" \
    --query 'Instances[0].InstanceId' \
    --output text) &&
      [[ "$INSTANCE_ID" == i-?* && "$INSTANCE_ID" != *[[:space:]]* ]]
  then
    INSTANCE_IDS+=("$INSTANCE_ID")
    INSTANCE_SHARDS+=("$SHARD")
    INSTANCE_MARKETS+=("${SHARD_MARKET:-spot}")
    INSTANCE_PLANNED_MIN+=("${SHARD_PLANNED_MIN:-0}")
    echo "  Launched: $INSTANCE_ID subnet=${SHARD_SUBNET_ID} az=${SHARD_AZ}"
  else
    echo "  FAILED S${SHARD}: $INSTANCE_ID"
    printf 'SHARD_S%s_FAILED reason=instance_launch_failed exit=2 expected=%s requested_engine=%s engine=unverified map=%s attempt=%s\n' \
      "$SHARD" "$SHARD_COUNT" "$BRANCH" "$SHARD_MAP_SHA" "$ATTEMPT_ID" \
      | stamp_bootstrap_terminal | aws s3 cp - "${SHARD_S3_PREFIX}/_FAILED" --region "$REGION" >/dev/null || \
        echo "ERROR: also failed to publish ${SHARD_S3_PREFIX}/_FAILED" >&2
    FAILED_SHARDS+=("$SHARD")
  fi

  sleep 2  # stagger to avoid clone storms
done

if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
  # Publish render artifacts only after every selected hash has succeeded.
  write_render_artifacts || exit 2
  if [ "${#USER_DATA_WARNING_ROWS[@]}" -gt 0 ]; then
    printf 'WARNING: USER-DATA HEADROOM SUMMARY: %s shard(s) at or above %s%% of %s bytes:\n' \
      "${#USER_DATA_WARNING_ROWS[@]}" "$USER_DATA_WARNING_PERCENT" \
      "$USER_DATA_LIMIT_BYTES" >&2
    for _warning_row in "${USER_DATA_WARNING_ROWS[@]}"; do
      printf 'WARNING:   %s bytes\n' "${_warning_row/=/: }" >&2
    done
  fi
  echo "All selected shard user-data payloads fit EC2's ${USER_DATA_LIMIT_BYTES}-byte limit."
  exit 0
fi

[ ${#FAILED_SHARDS[@]} -gt 0 ] && echo "WARNING: ${#FAILED_SHARDS[@]} shards failed: ${FAILED_SHARDS[*]}"

echo ""
LAUNCHED_SHARD_COUNT=${#INSTANCE_IDS[@]}
LAUNCHED_SHARDS="${INSTANCE_SHARDS[*]:-}"

echo "All ${LAUNCHED_SHARD_COUNT}/${NUM_SHARDS} r953+r954+r955 Combined instances launched. Waiting for IPs..."
if [ "$LAUNCHED_SHARD_COUNT" -eq 0 ]; then
  echo "Kept current_scan unchanged; no instances were accepted."
elif [ "${TRACK_CURRENT_SCAN:-0}" = "1" ] ||
   { [ -z "${FLEET_STEP:-}" ] && [ -z "${MG_REPOS_FILE:-}${MG_NUM_SHARDS:-}" ]; } ||
   { [ "${FLEET_STEP:-}" = 2 ] && [ -z "$ONLY_SHARDS" ] && [ "$LAUNCHED_SHARD_COUNT" -eq "$NUM_SHARDS" ]; }; then
  _pointer="${HOME}/.metricguard/current_scan"
  _pointer_shards="$LAUNCHED_SHARDS"
  # A targeted launch (a recovery) of the fleet the pointer follows, read as
  # exactly the five lines below with this round, region, key and shard count,
  # adds its accepted shards to the listed ones: Tail All Shards opens a viewer
  # only for a listed shard, and the others are still running. Any other
  # pointer is replaced.
  if [ -n "$ONLY_SHARDS" ] && [ -f "$_pointer" ] &&
     _pointer_union=$(awk -v round="$ROUND" -v region="$REGION" -v key="$KEY_NAME" -v count="$NUM_SHARDS" \
       -v launched="$LAUNCHED_SHARDS" '
       NR == 1 && $0 != "ROUND=" round { bad = 1 }
       NR == 2 && $0 != "REGION=" region { bad = 1 }
       NR == 3 && $0 != "KEY_NAME=" key { bad = 1 }
       NR == 4 && $0 != "NUM_SHARDS=" count { bad = 1 }
       NR == 5 { if ($0 ~ /^LAUNCHED_SHARDS="[0-9 ]*"$/) listed = substr($0, 18, length($0) - 18); else bad = 1 }
       END {
         if (bad || NR != 5 || listed !~ /[0-9]/) exit 1
         n = split(listed " " launched, ids, " ")
         for (i = 1; i <= n; i++) {
           if (ids[i] !~ /^[1-9][0-9]*$/ || ids[i] + 0 > count + 0) exit 1
           keep[ids[i] + 0] = 1
         }
         for (k = 1; k <= count + 0; k++) if (k in keep) shards = shards (shards == "" ? "" : " ") k
         print shards
       }' "$_pointer"); then
    _pointer_shards="$_pointer_union"
    echo "current_scan lists ${ROUND} shards ${_pointer_shards} (this launch: ${LAUNCHED_SHARDS})"
  fi
  if mkdir -p "${_pointer%/*}" && [ ! -d "$_pointer" ] &&
     _pointer_tmp=$(mktemp "${_pointer}.XXXXXX"); then
    if cat > "$_pointer_tmp" <<SIDECAR_EOF && mv -f "$_pointer_tmp" "$_pointer"; then
ROUND=${ROUND}
REGION=${REGION}
KEY_NAME=${KEY_NAME}
NUM_SHARDS=${NUM_SHARDS}
LAUNCHED_SHARDS="${_pointer_shards}"
SIDECAR_EOF
      echo "Wrote $_pointer (used by .vscode/tasks.json — Tail All Shards)"
    else
      echo "WARNING: could not publish $_pointer" >&2
      rm -f "$_pointer_tmp"
    fi
  else
    echo "WARNING: could not prepare $_pointer" >&2
  fi
elif [ -n "${FLEET_STEP:-}" ]; then
  echo "Kept current_scan unchanged; use MG_TRACK_CURRENT_SCAN=1 to track this launch."
else
  echo "Skipped current_scan sidecar for probe/test corpus override."
fi

sleep 15

# mg-ssm-registration begin
# Bound both elapsed time and attempts (including when sleep is stubbed in QA).
SSM_STATUS_FILE=$(mktemp) || exit 2
LAUNCH_LOG="${MG_LAUNCH_LOG:-${TMPDIR:-/tmp}/metricguard-${ROUND}-launch.log}"
SSM_ONLINE=""
SSM_END=$(( SECONDS + 600 ))
if [ "$LAUNCHED_SHARD_COUNT" -gt 0 ]; then
  for _ssm_attempt in $(seq 1 61); do
    for _ssm_id in "${INSTANCE_IDS[@]}"; do
      printf '%s\n' "$SSM_ONLINE" | grep -xF -- "$_ssm_id" >/dev/null && continue
      _ssm_remaining=$(( SSM_END - SECONDS ))
      [ "$_ssm_remaining" -gt 0 ] || break
      _ssm_rows=$(AWS_MAX_ATTEMPTS=1 python3 - "$_ssm_remaining" \
        aws ssm describe-instance-information \
        --region "$REGION" --filters "Key=InstanceIds,Values=${_ssm_id}" \
        --query 'InstanceInformationList[].[InstanceId,PingStatus]' --output text \
        --cli-connect-timeout 5 --cli-read-timeout 10 2>/dev/null <<'PY_SSM'
import subprocess, sys
try:
    result = subprocess.run(sys.argv[2:], capture_output=True, text=True,
                            timeout=int(sys.argv[1]), check=False)
except subprocess.TimeoutExpired:
    sys.exit(1)
sys.stdout.write(result.stdout)
sys.exit(result.returncode)
PY_SSM
      ) || _ssm_rows=""
      # Isolate an unregistered id/API error; retain each positive receipt.
      if printf '%s\n' "$_ssm_rows" | awk -v id="$_ssm_id" '$1 == id && $2 == "Online" {ok=1} END {exit !ok}'; then
        SSM_ONLINE="${SSM_ONLINE}${_ssm_id}
"
      fi
    done
    _ssm_missing=0
    for _ssm_id in "${INSTANCE_IDS[@]}"; do
      printf '%s\n' "$SSM_ONLINE" | grep -xF -- "$_ssm_id" >/dev/null || _ssm_missing=1
    done
    [ "$_ssm_missing" = 1 ] && [ "$SECONDS" -lt "$SSM_END" ] || break
    [ "$_ssm_attempt" -lt 61 ] || break
    _ssm_sleep=$(( SSM_END - SECONDS ))
    [ "$_ssm_sleep" -gt 10 ] && _ssm_sleep=10
    [ "$_ssm_sleep" -le 0 ] || sleep "$_ssm_sleep"
  done
  for ((_ssm_i=0; _ssm_i<LAUNCHED_SHARD_COUNT; _ssm_i++)); do
    _ssm_status=NOT-REGISTERED
    printf '%s\n' "$SSM_ONLINE" | grep -xF -- "${INSTANCE_IDS[$_ssm_i]}" >/dev/null && _ssm_status=Online
    printf 'SSM S%s %s %s\n' "${INSTANCE_SHARDS[$_ssm_i]}" "${INSTANCE_IDS[$_ssm_i]}" "$_ssm_status"
  done | tee -a "$LAUNCH_LOG" > "$SSM_STATUS_FILE"
  cat "$SSM_STATUS_FILE"
  echo "SSM registration log: $LAUNCH_LOG"
  aws s3 cp "$SSM_STATUS_FILE" "${S3_BUCKET}/${ROUND}/_ssm_status.txt" \
    --region "$REGION" --only-show-errors || echo "WARNING: SSM status upload failed" >&2
fi
# mg-ssm-registration end

# Cost estimate at ~$0.60/hr spot for c7g.16xlarge × launched shards.
# 5h estimated wall (vs r953-only 3.5h baseline).
HOURLY=$(printf '%.2f' "$(echo "${LAUNCHED_SHARD_COUNT} * 0.60" | bc)")
TOTAL=$(printf '%.2f' "$(echo "${LAUNCHED_SHARD_COUNT} * 0.60 * 5" | bc)")
echo ""
echo "================================================================"
echo "  MetricGuard ${ROUND} — r953+r954+r955 Combined (${LAUNCHED_SHARD_COUNT}/${NUM_SHARDS} shards)"
echo "  ${TOTAL_REPOS} repos | ${INSTANCE_TYPE} (ARM64 Graviton3, ${WORKERS} workers)"
if [ -n "${LAUNCHED_SHARDS}" ]; then
  echo "  Launched shards: ${LAUNCHED_SHARDS}"
fi
if [ -n "$ONDEMAND_MIN_EST_MINUTES" ] && [ "${LAUNCHED_SHARD_COUNT}" -gt 0 ]; then
  # Price each launched shard by its market: planned minutes + bootstrap reserve.
  printf '%s\n' "${INSTANCE_MARKETS[@]}" | paste - <(printf '%s\n' "${INSTANCE_PLANNED_MIN[@]}") \
    | awk -F '\t' -v od="$ONDEMAND_HOURLY_USD" -v sp="$SPOT_HOURLY_USD" -v t="$ONDEMAND_MIN_EST_MINUTES" -v b="$BOOTSTRAP_RESERVE_MINUTES" '
      { m = ($2 ~ /^[0-9]+$/) ? $2 : 0; h = (m + b) / 60
        if ($1 == "on-demand") { n_od++; c_od += h * od; r_od += od } else { n_sp++; c_sp += h * sp; r_sp += sp } }
      END { printf "  Cost (MG_ONDEMAND_MIN_EST_MINUTES=%s): on-demand %d x $%s/h (c7g.8xlarge us-east-1 on-demand list, 2026-11-03) = $%.2f/hr ~$%.2f | spot %d x $%s/h = $%.2f/hr ~$%.2f | ~$%.2f total (planned minutes + %d min per shard)\n", t, n_od, od, r_od, c_od, n_sp, sp, r_sp, c_sp, c_od + c_sp, b }'
elif [ -n "${FLEET_STEP:-}" ] && [ "${LAUNCHED_SHARD_COUNT}" -gt 0 ]; then
  _launched_seconds=0
  for _shard in ${LAUNCHED_SHARDS}; do
    for _member in ${SHARD_MEMBERS[$((_shard - 1))]}; do
      _launched_seconds=$(( _launched_seconds + PLAN_WEIGHTS[_member] ))
    done
  done
  awk -v seconds="$_launched_seconds" -v count="$LAUNCHED_SHARD_COUNT" \
    -v reserve="$BOOTSTRAP_RESERVE_MINUTES" -v rate="$SPOT_HOURLY_USD" \
    'BEGIN {
      hours = seconds / 3600 + count * reserve / 60
      printf "  Spot compute forecast: %.2f instance-hours at USD %s/h, approximately USD %.2f before EBS\n", hours, rate, hours * rate
    }'
else
echo "  Cost: ~\$0.60/hr × ${LAUNCHED_SHARD_COUNT} shards = ~\$${HOURLY}/hr | ~\$${TOTAL} total (5h est.)"
fi
echo "================================================================"

if [ "${LAUNCHED_SHARD_COUNT}" -gt 0 ]; then
for i in $(seq 0 $((LAUNCHED_SHARD_COUNT - 1))); do
  SHARD="${INSTANCE_SHARDS[$i]}"
  IID="${INSTANCE_IDS[$i]}"
  PUBLIC_IP=$(aws ec2 describe-instances \
    --region "$REGION" \
    --instance-ids "$IID" \
    --query 'Reservations[0].Instances[0].PublicIpAddress' \
    --output text 2>/dev/null || echo "pending")
  echo ""
  echo "  Shard S${SHARD}: ${IID} — ${PUBLIC_IP}"
  echo "    SSH: bash scripts/ec2/ssh_shard.sh --round ${ROUND} ${SHARD}"
  if ! printf '%s\n' "$SSM_ONLINE" | grep -xF -- "$IID" >/dev/null; then
    echo "    WARNING: SSM NOT-REGISTERED; check amazon-ssm-agent and AmazonSSMManagedInstanceCore, then retry: bash scripts/ec2/ssh_shard.sh --round ${ROUND} ${SHARD}"
  fi
  echo "    Log: sudo tail -f /var/log/metricguard-shard-S${SHARD}-active.log"
done
fi

echo ""
echo "Tail logs:"
if [ "${LAUNCHED_SHARD_COUNT}" -gt 0 ]; then
for i in $(seq 0 $((LAUNCHED_SHARD_COUNT - 1))); do
  SHARD="${INSTANCE_SHARDS[$i]}"
  echo "  S${SHARD}: bash scripts/ec2/ssh_shard.sh --round ${ROUND} ${SHARD} sudo tail -f /var/log/metricguard-shard-S${SHARD}-active.log"
done
fi
rm -f "$SSM_STATUS_FILE"

echo ""
echo "Check done:  aws s3 ls ${S3_BUCKET}/${ROUND}/ --recursive | grep _DONE"
echo "Upload loss: ${S3_BUCKET}/${ROUND}/shard-S*/_UPLOAD_FAILED"
echo "Spot loss:   ${S3_BUCKET}/${ROUND}/shard-S*/_SPOT_INTERRUPTED"
RECOVERY_KEEP=""
[ -z "$ONDEMAND_MIN_EST_MINUTES" ] || RECOVERY_KEEP="${RECOVERY_KEEP}MG_ONDEMAND_MIN_EST_MINUTES=${ONDEMAND_MIN_EST_MINUTES} "
[ "$SUBNET_SPREAD" != "1" ] || RECOVERY_KEEP="${RECOVERY_KEEP}MG_SCAN_SUBNET_SPREAD=1 "
[ -z "${MG_TS_SSA_MAX_OLD_SPACE_MB:-}" ] || RECOVERY_KEEP="${RECOVERY_KEEP}MG_TS_SSA_MAX_OLD_SPACE_MB=${MG_TS_SSA_MAX_OLD_SPACE_MB} "
if [ -n "${FLEET_STEP:-}" ]; then
  echo "Recover terminal shards only with the checked runbook command and the original assignment."
else
  echo "Recover terminal shards only: ${RECOVERY_KEEP}MG_ONLY_SHARDS=\"<shards>\" MG_SCAN_BRANCH=${BRANCH} bash $0 ${ROUND}"
fi
echo "Pull reports (public JSON + dev JSON + executive .md + logs):"
echo "  aws s3 sync ${S3_BUCKET}/${ROUND}/ Reports/scans/${ROUND}/ --exclude '*_executive.md' --region ${REGION}   # public/dev JSON + logs only"
echo "  aws s3 sync ${S3_BUCKET}/${ROUND}/ Reports/scans/${ROUND}/ --region ${REGION}                              # everything incl. executive reports"
if [ "$LAUNCHED_SHARD_COUNT" -gt 0 ]; then
  echo "Terminate:   aws ec2 terminate-instances --region ${REGION} --instance-ids ${INSTANCE_IDS[*]}"
fi
if [ ${#FAILED_SHARDS[@]} -gt 0 ]; then
  echo "ERROR: one or more shard instances failed to launch." >&2
  exit 2
fi
