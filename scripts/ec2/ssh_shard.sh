#!/usr/bin/env bash
# SSH through SSM; the fleet security group remains egress-only.
set -uo pipefail
unknown() { echo "ERROR: $*" >&2; exit 2; }
ROUND_OVERRIDE=""
if [ "${1:-}" = "--round" ]; then
  [[ "${2:-}" =~ ^[A-Za-z0-9._-]+$ ]] || unknown 'invalid round override'
  ROUND_OVERRIDE="$2"
  shift 2
fi
[[ "${1:-}" =~ ^[1-9][0-9]*$ ]] || unknown 'usage: ssh_shard.sh [--round <round>] <N> [command…]'
SHARD="$1"
shift
if [ -n "$ROUND_OVERRIDE" ]; then
  ROUND="$ROUND_OVERRIDE"
else
  SIDECAR="${HOME}/.metricguard/current_scan"
  [ -r "$SIDECAR" ] || unknown "current round unknown: $SIDECAR missing"
  # shellcheck disable=SC1090
  source "$SIDECAR"
fi
[[ "${ROUND:-}" =~ ^[A-Za-z0-9._-]+$ ]] || unknown 'current round unknown'
REGION="${REGION:-us-east-1}"
[[ "$REGION" =~ ^[a-z0-9-]+$ ]] || unknown 'invalid region'
TAG="metricguard-${ROUND}-*-S${SHARD}"
IDS=$(aws ec2 describe-instances --region "$REGION" \
  --filters "Name=tag:Round,Values=${ROUND}" "Name=tag:Name,Values=${TAG}" \
    'Name=instance-state-name,Values=running' \
  --query 'Reservations[].Instances[].InstanceId' --output text) || unknown 'cannot resolve shard'
read -r -a MATCHES <<< "$(printf '%s' "$IDS" | tr '\n\t' '  ')"
[ "${#MATCHES[@]}" = 1 ] || unknown "S${SHARD}: unknown or ambiguous shard (${#MATCHES[@]} matches)"
IID="${MATCHES[0]}"
[[ "$IID" =~ ^i-[a-zA-Z0-9]+$ ]] || unknown "S${SHARD}: no running instance"
STATUS=$(aws ssm describe-instance-information --region "$REGION" \
  --filters "Key=InstanceIds,Values=${IID}" \
  --query 'InstanceInformationList[].[InstanceId,PingStatus]' --output text) || STATUS=""
if ! printf '%s\n' "$STATUS" | awk -v id="$IID" '$1 == id && $2 == "Online" {ok=1} END {exit !ok}'; then
  echo "ERROR: S${SHARD} ${IID} has no Online SSM registration. Check AmazonSSMManagedInstanceCore on metricguard-benchmark-role and restart amazon-ssm-agent after profile credentials are visible in IMDSv2." >&2
  exit 3
fi
exec ssh \
  -o "ProxyCommand=aws ssm start-session --target %h --document-name AWS-StartSSHSession --parameters portNumber=%p --region ${REGION}" \
  -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null \
  -i "${HOME}/.ssh/metricguard-benchmark.pem" "ec2-user@${IID}" "$@"
