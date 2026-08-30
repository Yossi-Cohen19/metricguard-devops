#!/usr/bin/env bash
# Phase-3 counted-fleet RUNNER STAGING — LAUNCHER (one Linux runner per call).
#
# Launches ONE on-demand stock-AL2023 instance pinned to the attestation's
# exact AMI and stages it per factory/runner-fleet/recipe-linux-<arch>.md:
# verify+extract every r8 archive, stage wheelhouse/fixture/dependency
# bundles, operator inputs (factory-gate JWT + CA bundle + rulepack public
# key — NEVER the obfkey or customer license, those are Yossi-custody and
# mounted separately), re-measure every tree against the committed
# attestation, optionally run the Blocker-2 staging-proof F0+fixture-gate
# dress rehearsal (no obfkey, no counted identity), and only then register
# the GitHub Actions runner (name = builder_id) once the operator uploads a
# registration token to the run prefix.
#
# The instance does NOT self-terminate: it becomes a fleet runner. Track it.
#
# Usage:
#   bash scripts/ec2/open_ec2_phase3_runner_stage.sh <run-id> <arch> <replica> [--f0-proof]
#   e.g. bash scripts/ec2/open_ec2_phase3_runner_stage.sh 20260725 amd64 a --f0-proof
set -euo pipefail

RUN_ID="${1:?usage: open_ec2_phase3_runner_stage.sh <run-id> <arch> <replica|control> [--f0-proof]}"
ARCH="${2:?arch: amd64|arm64}"
REPLICA="${3:?replica: a|b|control}"
F0_PROOF=0
[ "${4:-}" = "--f0-proof" ] && F0_PROOF=1
CONTROL=0
[ "$REPLICA" = "control" ] && CONTROL=1

REGION="us-east-1"
KEY_NAME="metricguard-benchmark"
PROFILE_NAME="metricguard-benchmark-role"
S3_BUCKET="s3://metricguard-mega-scans-REDACTED"
FLEET_PREFIX="phase3-fleet-${RUN_ID}"
R8_PREFIX="phase3-provision-20260723-r8"
REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
VALIDATE_USER_DATA_ONLY="${MG_VALIDATE_USER_DATA_ONLY:-0}"
USER_DATA_LIMIT_BYTES=16384
USER_DATA_BUDGET_BYTES=6000
if [ "$VALIDATE_USER_DATA_ONLY" != "0" ] && [ "$VALIDATE_USER_DATA_ONLY" != "1" ]; then
  echo "ERROR: MG_VALIDATE_USER_DATA_ONLY must be 0 or 1." >&2
  exit 2
fi

CARRIER_SHA="cfbeccbf15742ac445a5e8741b5b294d21cf1135"
FREEZE_SHA="d836ffa1971fade53a2df480223db2a752073436"
SOURCE_DATE_EPOCH="1784764787"
LOCK_FILE_SHA256="01c915689adcc8bec8a37edc2f1eababcd5fd6f0e0bb9fef6136fb7655bcc672"
LOCK_PAYLOAD_SHA256="0e5ad4c97d4ce22311319bacc34231df84241695e3adfc92046456cbc9f9a774"

case "$ARCH" in
  amd64) INSTANCE_TYPE="${MG_INSTANCE_TYPE:-m7i.4xlarge}";;
  arm64) INSTANCE_TYPE="${MG_INSTANCE_TYPE:-m8g.4xlarge}";;
  *) echo "bad arch: $ARCH" >&2; exit 64;;
esac
case "$REPLICA" in (a|b|control) ;; (*) echo "bad replica: $REPLICA" >&2; exit 64;; esac

if [ "$CONTROL" = "1" ]; then
  # The control host stages exactly like a replica-a builder but registers
  # with the reconcile labels and its OWN attestation (a distinct file whose
  # sha becomes PHASE3_CONTROL_RUNNER_ATTESTATION_SHA256). Derived from the
  # replica-a attestation: same measured trees, control identity.
  INSTANCE_TYPE="${MG_INSTANCE_TYPE:-m7i.xlarge}"
  if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
    ATTESTATION=$(mktemp)
  else
    ATTESTATION="$REPO_ROOT/factory/runner-fleet/attestations/runner-attestation-linux-$ARCH-control.json"
  fi
  python3 - "$REPO_ROOT/factory/runner-fleet/attestations/runner-attestation-linux-$ARCH-a.json" "$ATTESTATION" <<'PY'
import json, pathlib, sys
source = json.loads(pathlib.Path(sys.argv[1]).read_text())
source["builder_id"] = source["builder_id"].rsplit("-", 1)[0] + "-control"
source["replica"] = "control"
source["allowed_targets"] = []
source["role"] = "reconcile-control"
out = pathlib.Path(sys.argv[2])
out.write_text(json.dumps(source, indent=1, sort_keys=True) + "\n")
PY
else
  ATTESTATION="$REPO_ROOT/factory/runner-fleet/attestations/runner-attestation-linux-$ARCH-$REPLICA.json"
fi
test -f "$ATTESTATION"

# Every expected identity below is DERIVED from the committed attestation +
# recipe — nothing is typed in by hand.
read -r AMI_ID AMI_OWNER ATTESTATION_SHA EGRESS_SHA WHEELHOUSE_SHA FIXTURE_SHA BUILDER_ID < <(python3 - "$ATTESTATION" <<'PY'
import hashlib, json, sys
raw = open(sys.argv[1], "rb").read()
a = json.loads(raw)
print(
    a["image"]["image_id"],
    a["image"]["owner_account_id"],
    hashlib.sha256(raw).hexdigest(),
    a["egress_policy_sha256"],
    a["wheelhouse"]["archive_sha256"],
    a["fixture_bundle"]["archive_sha256"],
    a["builder_id"],
)
PY
)
ARCHIVES_MANIFEST_SHA=$(python3 - "$REPO_ROOT/factory/runner-fleet/recipe-linux-$ARCH.md" <<'PY'
import re, sys
text = open(sys.argv[1]).read()
match = re.search(r"`archives\.sha256` has sha256 `([0-9a-f]{64})`", text)
if not match:
    raise SystemExit("recipe does not pin the archives manifest sha")
print(match.group(1))
PY
)
RUNTIME_BASE_SHA=$(python3 - "$REPO_ROOT/factory/runner-fleet/recipe-linux-$ARCH.md" <<'PY'
import re, sys
text = open(sys.argv[1]).read()
match = re.search(r"runtime-base\.oci\.tar. — sha256 .([0-9a-f]{64}).", text)
if not match:
    raise SystemExit("recipe does not pin the runtime-base archive sha")
print(match.group(1))
PY
)
DEP_BUNDLE_NAMES=$(python3 - "$ATTESTATION" <<'PY'
import json, sys
a = json.load(open(sys.argv[1]))
print(",".join(f"{b['name']}={b['archive_sha256']}" for b in a["dependency_bundles"]))
PY
)
echo "== runner: $BUILDER_ID  AMI: $AMI_ID (owner $AMI_OWNER)  type: $INSTANCE_TYPE"
echo "== attestation sha: $ATTESTATION_SHA"

if [ "$VALIDATE_USER_DATA_ONLY" != "1" ]; then
echo "== one-time fleet inputs (idempotent uploads)"
if ! aws s3 ls "$S3_BUCKET/$FLEET_PREFIX/common/fixture-bundle.tar" --region "$REGION" >/dev/null 2>&1; then
  aws s3 cp ~/phase3-fixture-repositories-bundle/bundle.tar \
    "$S3_BUCKET/$FLEET_PREFIX/common/fixture-bundle.tar" --region "$REGION"
fi
for NAME_SHA in ${DEP_BUNDLE_NAMES//,/ }; do
  NAME="${NAME_SHA%%=*}"
  if ! aws s3 ls "$S3_BUCKET/$FLEET_PREFIX/common/dependency-bundles/$NAME.bundle.tar" --region "$REGION" >/dev/null 2>&1; then
    aws s3 cp ~/phase3-dependency-bundles-matrix-v2/"$NAME"/bundle.tar \
      "$S3_BUCKET/$FLEET_PREFIX/common/dependency-bundles/$NAME.bundle.tar" --region "$REGION"
  fi
done
if ! aws s3 ls "$S3_BUCKET/$FLEET_PREFIX/$ARCH/wheelhouse-bundle.tar" --region "$REGION" >/dev/null 2>&1; then
  aws s3 cp ~/phase3-linux-provision/"$ARCH"/wheelhouse.deterministic.tar \
    "$S3_BUCKET/$FLEET_PREFIX/$ARCH/wheelhouse-bundle.tar" --region "$REGION"
fi
if ! aws s3 ls "$S3_BUCKET/$FLEET_PREFIX/common/repo-stage.tar.gz" --region "$REGION" >/dev/null 2>&1; then
  STAGE_CLONE=$(mktemp -d)/repo
  # Depth must cover every commit the lock verifier resolves locally — the
  # deepest is baseline/scan_commit (~300 back at authoring time).
  git clone --quiet --depth 400 "file://$REPO_ROOT" "$STAGE_CLONE"
  git -C "$STAGE_CLONE" rev-parse --verify "$CARRIER_SHA^{commit}" >/dev/null
  git -C "$STAGE_CLONE" rev-parse --verify "$FREEZE_SHA^{commit}" >/dev/null
  git -C "$STAGE_CLONE" rev-parse --verify "323cc80501d9741d91eab0ef524936969c4374ef^{commit}" >/dev/null
  git -C "$STAGE_CLONE" rev-parse --verify "b23a5dec490eaa0265e31cfa5ba4ad0d8d046d15^{commit}" >/dev/null
  git -C "$STAGE_CLONE" rev-parse --verify "9a9da1965162b4d4ba73f4c784bb75aa2751c9db^{commit}" >/dev/null
  # .git only — the instance re-materializes the working tree with checkout -f.
  # COPYFILE_DISABLE: macOS bsdtar otherwise embeds AppleDouble ._* companions
  # that extract as literal junk files on Linux and dirty the git status.
  COPYFILE_DISABLE=1 tar -czf "$STAGE_CLONE.tar.gz" -C "$(dirname "$STAGE_CLONE")" repo/.git
  aws s3 cp "$STAGE_CLONE.tar.gz" "$S3_BUCKET/$FLEET_PREFIX/common/repo-stage.tar.gz" --region "$REGION"
  rm -rf "$(dirname "$STAGE_CLONE")"
fi
if ! aws s3 ls "$S3_BUCKET/$FLEET_PREFIX/common/factory-gate-license.jwt" --region "$REGION" >/dev/null 2>&1; then
  JWT=~/.metricguard-trustroot/factory_gate_nojti.jwt
  test "$(shasum -a 256 "$JWT" | cut -d' ' -f1)" = \
    "eb004287d5a678bd5938190a43c838fbc9e29b9e378c57ab5af6c53131a32655"
  aws s3 cp "$JWT" "$S3_BUCKET/$FLEET_PREFIX/common/factory-gate-license.jwt" --region "$REGION"
fi
if ! aws s3 ls "$S3_BUCKET/$FLEET_PREFIX/common/rulepack-public.key" --region "$REGION" >/dev/null 2>&1; then
  PUBKEY_RAW=$(mktemp)
  python3 - "$PUBKEY_RAW" <<'PY'
import hashlib, pathlib, sys
hex_text = pathlib.Path.home().joinpath(
    ".metricguard-trustroot/prod_20260721.pub.hex").read_text().strip()
raw = bytes.fromhex(hex_text)
assert len(raw) == 32
digest = hashlib.sha256(raw).hexdigest()
assert digest == "148226058fb24d2249dc9c95655ad8d9a11e288cd42abdfd16c87ed841b7bae9", digest
pathlib.Path(sys.argv[1]).write_bytes(raw)
PY
  aws s3 cp "$PUBKEY_RAW" "$S3_BUCKET/$FLEET_PREFIX/common/rulepack-public.key" --region "$REGION"
  rm -f "$PUBKEY_RAW"
fi
if [ "$CONTROL" = "1" ]; then
  aws s3 cp "$ATTESTATION" \
    "$S3_BUCKET/$FLEET_PREFIX/inputs/runner-attestation-linux-$ARCH-control.json" --region "$REGION"
fi
aws s3 cp "$REPO_ROOT/scripts/ec2/phase3_runner_stage_remote.sh" \
  "$S3_BUCKET/$FLEET_PREFIX/inputs/phase3_runner_stage_remote.sh" --region "$REGION"

echo "== IAM + network (scan-fleet precedent: staging public subnet + no-ingress SG)"
PROFILE_ARN=$(aws iam get-instance-profile --instance-profile-name "$PROFILE_NAME" \
  --query 'InstanceProfile.Arn' --output text)
SUBNET_ID="${MG_SUBNET_ID:-subnet-REDACTED00000001}"
VPC_ID=$(aws ec2 describe-subnets --region "$REGION" --subnet-ids "$SUBNET_ID" \
  --query 'Subnets[0].VpcId' --output text)
SG_ID=$(aws ec2 describe-security-groups --region "$REGION" \
  --filters Name=vpc-id,Values="$VPC_ID" Name=group-name,Values=metricguard-benchmark-no-ingress \
  --query 'SecurityGroups[0].GroupId' --output text)
[ -n "$SG_ID" ] && [ "$SG_ID" != "None" ]
else
  PROFILE_ARN="arn:aws:iam::000000000000:instance-profile/validation-only"
  SUBNET_ID="validation-only"
  SG_ID="validation-only"
  echo "AWS preflight skipped (MG_VALIDATE_USER_DATA_ONLY=1)."
fi

UD=$(mktemp)
cat > "$UD" <<EOF
#!/bin/bash
set -x
exec > /var/log/mg-runner-stage-boot.log 2>&1
dnf -y install awscli-2 || true
aws s3 cp "$S3_BUCKET/$FLEET_PREFIX/inputs/phase3_runner_stage_remote.sh" /root/stage.sh --region $REGION
chmod +x /root/stage.sh
MG_S3_BUCKET="$S3_BUCKET" MG_FLEET_PREFIX="$FLEET_PREFIX" MG_R8_PREFIX="$R8_PREFIX" \
MG_ARCH="$ARCH" MG_REPLICA="$REPLICA" MG_REGION="$REGION" \
MG_BUILDER_ID="$BUILDER_ID" \
MG_RUN_F0_PROOF="$F0_PROOF" \
MG_CARRIER_SHA="$CARRIER_SHA" MG_FREEZE_SHA="$FREEZE_SHA" \
MG_SOURCE_DATE_EPOCH="$SOURCE_DATE_EPOCH" \
MG_LOCK_FILE_SHA256="$LOCK_FILE_SHA256" MG_LOCK_PAYLOAD_SHA256="$LOCK_PAYLOAD_SHA256" \
MG_EXPECT_ATTESTATION_SHA256="$ATTESTATION_SHA" \
MG_EXPECT_EGRESS_SHA256="$EGRESS_SHA" \
MG_EXPECT_WHEELHOUSE_SHA256="$WHEELHOUSE_SHA" \
MG_EXPECT_FIXTURE_SHA256="$FIXTURE_SHA" \
MG_EXPECT_ARCHIVES_MANIFEST_SHA256="$ARCHIVES_MANIFEST_SHA" \
MG_EXPECT_RUNTIME_BASE_SHA256="$RUNTIME_BASE_SHA" \
MG_DEP_BUNDLES="$DEP_BUNDLE_NAMES" \
bash /root/stage.sh
EOF

USER_DATA_BYTES=$(LC_ALL=C wc -c < "$UD" | tr -d '[:space:]')
echo "  [${ARCH}-${REPLICA}] User data: ${USER_DATA_BYTES}/${USER_DATA_LIMIT_BYTES} bytes (budget ${USER_DATA_BUDGET_BYTES})"
if [ "$USER_DATA_BYTES" -gt "$USER_DATA_BUDGET_BYTES" ]; then
  echo "ERROR: ${ARCH}-${REPLICA} user data exceeds its ${USER_DATA_BUDGET_BYTES}-byte budget" >&2
  exit 2
fi
if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
  echo "All Phase 3 runner-stage user-data payloads fit their ${USER_DATA_BUDGET_BYTES}-byte budget."
  exit 0
fi

IID=$(aws ec2 run-instances --region "$REGION" \
  --image-id "$AMI_ID" --instance-type "$INSTANCE_TYPE" --key-name "$KEY_NAME" \
  --subnet-id "$SUBNET_ID" \
  --security-group-ids "$SG_ID" \
  --iam-instance-profile "Arn=$PROFILE_ARN" \
  --associate-public-ip-address \
  --instance-initiated-shutdown-behavior stop \
  --block-device-mappings '[{"DeviceName":"/dev/xvda","Ebs":{"VolumeSize":250,"VolumeType":"gp3","DeleteOnTermination":true}}]' \
  --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=$BUILDER_ID},{Key=mg-run,Value=$FLEET_PREFIX}]" \
  --user-data "file://$UD" \
  --query 'Instances[0].InstanceId' --output text)
echo "== launched: $IID ($BUILDER_ID)"
echo "$IID" >> "/tmp/mg-fleet-instances-$RUN_ID"
echo "poll:  aws s3 ls $S3_BUCKET/$FLEET_PREFIX/$ARCH-$REPLICA/"
echo "gates: _STAGED_OK -> upload runner token to $FLEET_PREFIX/inputs/runner-token-$ARCH-$REPLICA -> _REGISTERED"
echo "fail:  _FAILED.log"
