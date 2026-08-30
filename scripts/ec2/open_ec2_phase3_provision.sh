#!/usr/bin/env bash
# Phase-3 runner-material provisioning — LAUNCHER (both linux arches).
#
# Launches ONE on-demand instance per linux arch (amd64: m7i.4xlarge,
# arm64: m8g.4xlarge — provisioning design §3.4), each running
# phase3_provision_remote.sh to stage/smoke/measure the 15 toolchain trees,
# wheelhouse and runtime-base OCI image, then sync everything to S3 and
# self-terminate. The STOCK AL2023 AMI id + owner per arch is resolved here
# and RECORDED — it becomes the attestation's immutable_bases[kind=ami] pin.
#
# Usage: bash scripts/ec2/open_ec2_phase3_provision.sh <run-id>
set -euo pipefail

RUN_ID="${1:?usage: open_ec2_phase3_provision.sh <run-id>}"
REGION="us-east-1"
KEY_NAME="metricguard-benchmark"
PROFILE_NAME="metricguard-benchmark-role"
S3_BUCKET="s3://metricguard-mega-scans-REDACTED"
PREFIX="phase3-provision-${RUN_ID}"
INSTANCE_TYPE_AMD64="${MG_INSTANCE_TYPE_AMD64:-m7i.4xlarge}"
INSTANCE_TYPE_ARM64="${MG_INSTANCE_TYPE_ARM64:-m8g.4xlarge}"
INSTANCE_MAX_MINUTES="${MG_INSTANCE_MAX_MINUTES:-170}"
REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
VALIDATE_USER_DATA_ONLY="${MG_VALIDATE_USER_DATA_ONLY:-0}"
USER_DATA_LIMIT_BYTES=16384
USER_DATA_BUDGET_BYTES=4000
if [ "$VALIDATE_USER_DATA_ONLY" != "0" ] && [ "$VALIDATE_USER_DATA_ONLY" != "1" ]; then
  echo "ERROR: MG_VALIDATE_USER_DATA_ONLY must be 0 or 1." >&2
  exit 2
fi

if [ "$VALIDATE_USER_DATA_ONLY" != "1" ]; then
echo "== inputs: repo slice (measurement library + pyproject + factory data)"
SLICE=$(mktemp -d)/repo-slice.tar.gz
tar -czf "$SLICE" -C "$REPO_ROOT" \
  pyproject.toml \
  scripts/factory/offline_dependency_bundle.py \
  factory/f0-toolchain-requirements.txt \
  factory/f0-fixture-repos.json \
  factory/runner-fleet/egress-policy.json
aws s3 cp "$SLICE" "$S3_BUCKET/$PREFIX/inputs/repo-slice.tar.gz" --region "$REGION"
aws s3 cp "$REPO_ROOT/scripts/ec2/phase3_provision_remote.sh" \
  "$S3_BUCKET/$PREFIX/inputs/phase3_provision_remote.sh" --region "$REGION"

echo "== IAM instance profile"
PROFILE_ARN=$(aws iam get-instance-profile --instance-profile-name "$PROFILE_NAME" \
  --query 'InstanceProfile.Arn' --output text)
echo "profile: $PROFILE_ARN"

echo "== network (scan-fleet precedent: staging public subnet + no-ingress SG)"
SUBNET_ID="${MG_SUBNET_ID:-subnet-REDACTED00000001}"   # metricguard-staging-public-us-east-1a
VPC_ID=$(aws ec2 describe-subnets --region "$REGION" --subnet-ids "$SUBNET_ID" \
  --query 'Subnets[0].VpcId' --output text)
SG_ID=$(aws ec2 describe-security-groups --region "$REGION" \
  --filters Name=vpc-id,Values="$VPC_ID" Name=group-name,Values=metricguard-benchmark-no-ingress \
  --query 'SecurityGroups[0].GroupId' --output text)
[ -n "$SG_ID" ] && [ "$SG_ID" != "None" ] || { echo "no-ingress SG not found in $VPC_ID" >&2; exit 1; }
echo "subnet: $SUBNET_ID  vpc: $VPC_ID  sg: $SG_ID"
else
  PROFILE_ARN="arn:aws:iam::000000000000:instance-profile/validation-only"
  SUBNET_ID="validation-only"
  SG_ID="validation-only"
  echo "AWS preflight skipped (MG_VALIDATE_USER_DATA_ONLY=1)."
fi

launch_one() { # arch instance-type ami-name-filter
  local ARCH="$1" ITYPE="$2" AMIFILTER="$3"
  local AMI_JSON AMI_ID AMI_OWNER AMI_NAME
  if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
    AMI_ID="validation-only"
    AMI_OWNER="validation-only"
    AMI_NAME="$AMIFILTER"
  else
    AMI_JSON=$(aws ec2 describe-images --region "$REGION" --owners amazon \
      --filters "Name=name,Values=$AMIFILTER" "Name=state,Values=available" \
      --query 'sort_by(Images,&CreationDate)[-1].{id:ImageId,owner:OwnerId,name:Name}' --output json)
    AMI_ID=$(echo "$AMI_JSON" | python3 -c 'import json,sys;print(json.load(sys.stdin)["id"])')
    AMI_OWNER=$(echo "$AMI_JSON" | python3 -c 'import json,sys;print(json.load(sys.stdin)["owner"])')
    AMI_NAME=$(echo "$AMI_JSON" | python3 -c 'import json,sys;print(json.load(sys.stdin)["name"])')
  fi
  echo "== $ARCH: AMI $AMI_ID (owner $AMI_OWNER, $AMI_NAME)"
  if [ "$VALIDATE_USER_DATA_ONLY" != "1" ]; then
  printf '{"arch":"%s","ami_id":"%s","owner":"%s","name":"%s","region":"%s","instance_type":"%s"}\n' \
    "$ARCH" "$AMI_ID" "$AMI_OWNER" "$AMI_NAME" "$REGION" "$ITYPE" \
    | aws s3 cp - "$S3_BUCKET/$PREFIX/$ARCH/ami.json" --region "$REGION"
  fi

  local UD
  UD=$(mktemp)
  cat > "$UD" <<EOF
#!/bin/bash
set -x
( sleep $(( INSTANCE_MAX_MINUTES * 60 )); aws s3 cp /var/log/mg-provision.log "$S3_BUCKET/$PREFIX/$ARCH/_WATCHDOG.log" --region $REGION || true; /sbin/shutdown -h now || true; sleep 120; halt -f ) &
dnf -y install awscli-2 curl-minimal || true
aws s3 cp "$S3_BUCKET/$PREFIX/inputs/phase3_provision_remote.sh" /root/provision.sh --region $REGION
chmod +x /root/provision.sh
MG_S3_BUCKET="$S3_BUCKET" MG_PREFIX="$PREFIX" MG_ARCH="$ARCH" MG_REGION="$REGION" bash /root/provision.sh
shutdown -h now
EOF
  local USER_DATA_BYTES
  USER_DATA_BYTES=$(LC_ALL=C wc -c < "$UD" | tr -d '[:space:]')
  echo "  [${ARCH}] User data: ${USER_DATA_BYTES}/${USER_DATA_LIMIT_BYTES} bytes (budget ${USER_DATA_BUDGET_BYTES})"
  if [ "$USER_DATA_BYTES" -gt "$USER_DATA_BUDGET_BYTES" ]; then
    echo "ERROR: ${ARCH} user data exceeds its ${USER_DATA_BUDGET_BYTES}-byte budget" >&2
    exit 2
  fi
  if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
    return
  fi
  local IID
  IID=$(aws ec2 run-instances --region "$REGION" \
    --image-id "$AMI_ID" --instance-type "$ITYPE" --key-name "$KEY_NAME" \
    --subnet-id "$SUBNET_ID" \
    --security-group-ids "$SG_ID" \
    --iam-instance-profile "Arn=$PROFILE_ARN" \
    --associate-public-ip-address \
    --instance-initiated-shutdown-behavior terminate \
    --block-device-mappings '[{"DeviceName":"/dev/xvda","Ebs":{"VolumeSize":120,"VolumeType":"gp3","DeleteOnTermination":true}}]' \
    --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=mg-phase3-provision-$ARCH-$RUN_ID},{Key=mg-run,Value=$PREFIX}]" \
    --user-data "file://$UD" \
    --query 'Instances[0].InstanceId' --output text)
  echo "== $ARCH launched: $IID"
  echo "$IID" >> "/tmp/mg-provision-instances-$RUN_ID"
}

launch_one amd64 "$INSTANCE_TYPE_AMD64" "al2023-ami-2023*-x86_64"
launch_one arm64 "$INSTANCE_TYPE_ARM64" "al2023-ami-2023*-arm64"

if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
  echo "All Phase 3 provision user-data payloads fit their ${USER_DATA_BUDGET_BYTES}-byte budget."
  exit 0
fi

echo
echo "instances: $(cat "/tmp/mg-provision-instances-$RUN_ID" | tr '\n' ' ')"
echo "poll:      aws s3 ls $S3_BUCKET/$PREFIX/amd64/ ; aws s3 ls $S3_BUCKET/$PREFIX/arm64/"
echo "expect:    _DONE per arch; _FAILED.log / _WATCHDOG.log on failure"
echo "terminate: aws ec2 terminate-instances --region $REGION --instance-ids \$(cat /tmp/mg-provision-instances-$RUN_ID)"
