#!/usr/bin/env bash
# Resolve a shard's public IP by EC2 tag and tail its scan log.
# Used by .vscode/tasks.json. Reads round/region/key from ~/.metricguard/current_scan
# (written by open_ec2_active_findings_scan.sh).
#
# Usage: tail_shard.sh <shard-number>
set -uo pipefail

SHARD="${1:?usage: tail_shard.sh <shard-number>}"
SIDECAR="${HOME}/.metricguard/current_scan"

if [ ! -f "$SIDECAR" ]; then
  echo "ERROR: $SIDECAR not found." >&2
  echo "       Launch a scan first: scripts/ec2/open_ec2_active_findings_scan.sh <round>" >&2
  exit 1
fi

# shellcheck disable=SC1090
source "$SIDECAR"
: "${ROUND:?ROUND not set in $SIDECAR}"
: "${REGION:?REGION not set in $SIDECAR}"
: "${KEY_NAME:?KEY_NAME not set in $SIDECAR}"

# The launcher's Name-tag MIDDLE segment varies by launcher generation:
# `-active-` (archived 263-repo launcher), `-combined-` (current canonical
# open_ec2_active_findings_scan.sh), etc. Match it with a wildcard (AWS tag
# filters anchor `*` to the FULL value, so `-*-S2` never collides with
# `-S20`/`-S22`) + the Round tag, so this works across launcher generations.
TAG="metricguard-${ROUND}-*-S${SHARD}"
echo "Resolving ${TAG} in ${REGION}..."

IP=""
for attempt in 1 2 3 4 5 6; do
  IP=$(aws ec2 describe-instances \
    --region "$REGION" \
    --filters "Name=tag:Round,Values=${ROUND}" "Name=tag:Name,Values=${TAG}" "Name=instance-state-name,Values=running" \
    --query 'Reservations[0].Instances[0].PublicIpAddress' \
    --output text 2>/dev/null)
  if [ -n "$IP" ] && [ "$IP" != "None" ]; then
    break
  fi
  echo "  attempt ${attempt}/6: IP not ready, sleeping 10s..."
  sleep 10
done

if [ -z "$IP" ] || [ "$IP" = "None" ]; then
  echo "ERROR: could not resolve a running IP for ${TAG}" >&2
  exit 1
fi

echo "S${SHARD} → ${IP}"
echo "----"

# Canonical corpus fleets use an egress-only security group. Avoid looking
# hung after IP resolution when TCP/22 is intentionally unreachable.
if ! ssh \
  -o BatchMode=yes \
  -o ConnectTimeout=5 \
  -o StrictHostKeyChecking=no \
  -o UserKnownHostsFile=/dev/null \
  -i "${HOME}/.ssh/${KEY_NAME}.pem" \
  "ec2-user@${IP}" true >/dev/null 2>&1; then
  echo "EC2 state: running"
  echo "Live SSH tail unavailable: this fleet's security group has zero ingress."
  echo "The instance is working, but VS Code cannot read its private log over port 22."
  echo "Round status: aws s3 ls s3://metricguard-mega-scans-REDACTED/${ROUND}/ --recursive --region ${REGION}"
  exit 3
fi

exec ssh \
  -o ConnectTimeout=8 \
  -o StrictHostKeyChecking=no \
  -o UserKnownHostsFile=/dev/null \
  -o ServerAliveInterval=60 \
  -o ServerAliveCountMax=10 \
  -i "${HOME}/.ssh/${KEY_NAME}.pem" \
  "ec2-user@${IP}" \
  "sudo tail -F /var/log/metricguard-shard-S${SHARD}-active.log"
