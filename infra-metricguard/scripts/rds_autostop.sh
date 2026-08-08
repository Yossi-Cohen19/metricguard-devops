#!/usr/bin/env bash
# RDS hibernation auto-stopper.
#
# A stopped RDS instance is restarted automatically by AWS after 7 days. While
# the platform is hibernated, that silently resumes billing. This installs an
# EventBridge Scheduler schedule that calls rds:StopDBInstance once a day, so a
# 7-day auto-restart is reverted within 24h.
#
# Uses a Scheduler universal SDK target -- no Lambda, no packaged code.
#
# Invocations that land while the instance is already stopped fail with
# InvalidDBInstanceState. That is expected and harmless: retries are disabled so
# each no-op costs one failed invocation and nothing else.
#
#   ./rds_autostop.sh install    # create role + schedule
#   ./rds_autostop.sh status     # show schedule + current DB state
#   ./rds_autostop.sh uninstall  # remove both (run when un-hibernating)

set -euo pipefail

REGION="${AWS_REGION:-us-east-1}"
# Space-separated list -- one schedule is created per instance.
DB_IDS="${MG_HIBERNATE_DBS:-metricguard-production-pg metricguard-staging-pg}"
ROLE_NAME="metricguard-rds-autostop-scheduler"
SCHEDULE_PREFIX="metricguard-rds-autostop"
POLICY_NAME="metricguard-rds-autostop-policy"

acct() { aws sts get-caller-identity --query Account --output text; }

# Schedule name per instance; the bare prefix is the legacy single-DB name that
# earlier runs created for production, so keep it stable to avoid orphaning it.
sched_name() {
  case "$1" in
    metricguard-production-pg) echo "${SCHEDULE_PREFIX}" ;;
    *)                         echo "${SCHEDULE_PREFIX}-${1}" ;;
  esac
}

install() {
  local account role_arn
  account="$(acct)"
  role_arn="arn:aws:iam::${account}:role/${ROLE_NAME}"

  echo "==> IAM role ${ROLE_NAME}"
  if ! aws iam get-role --role-name "$ROLE_NAME" >/dev/null 2>&1; then
    aws iam create-role --role-name "$ROLE_NAME" \
      --description "Lets EventBridge Scheduler stop hibernated MetricGuard RDS instances" \
      --assume-role-policy-document "{
        \"Version\": \"2012-10-17\",
        \"Statement\": [{
          \"Effect\": \"Allow\",
          \"Principal\": {\"Service\": \"scheduler.amazonaws.com\"},
          \"Action\": \"sts:AssumeRole\",
          \"Condition\": {\"StringEquals\": {\"aws:SourceAccount\": \"${account}\"}}
        }]
      }" >/dev/null
    echo "    created"
  else
    echo "    already exists"
  fi

  # Scoped to exactly the hibernated instances -- not rds:* on every database.
  local resources="" db
  for db in $DB_IDS; do
    resources="${resources}${resources:+, }\"arn:aws:rds:${REGION}:${account}:db:${db}\""
  done
  aws iam put-role-policy --role-name "$ROLE_NAME" --policy-name "$POLICY_NAME" \
    --policy-document "{
      \"Version\": \"2012-10-17\",
      \"Statement\": [{
        \"Effect\": \"Allow\",
        \"Action\": [\"rds:StopDBInstance\", \"rds:DescribeDBInstances\"],
        \"Resource\": [${resources}]
      }]
    }"
  echo "    inline policy ${POLICY_NAME} applied (scoped to: ${DB_IDS})"

  # IAM role propagation to the Scheduler service is not immediate.
  sleep 10

  for db in $DB_IDS; do
    local name verb=create
    name="$(sched_name "$db")"
    aws scheduler get-schedule --name "$name" --region "$REGION" >/dev/null 2>&1 && verb=update

    aws scheduler "${verb}-schedule" \
      --name "$name" \
      --region "$REGION" \
      --description "Re-stop ${db} after the AWS 7-day auto-restart (hibernation)" \
      --schedule-expression "cron(0 6 * * ? *)" \
      --schedule-expression-timezone "UTC" \
      --flexible-time-window '{"Mode":"OFF"}' \
      --state ENABLED \
      --target "{
        \"Arn\": \"arn:aws:scheduler:::aws-sdk:rds:stopDBInstance\",
        \"RoleArn\": \"${role_arn}\",
        \"Input\": \"{\\\"DbInstanceIdentifier\\\":\\\"${db}\\\"}\",
        \"RetryPolicy\": {\"MaximumRetryAttempts\": 0, \"MaximumEventAgeInSeconds\": 60}
      }" >/dev/null
    echo "==> Schedule ${name}: ${verb}d -- daily 06:00 UTC -> ${db}"
  done
}

status() {
  local db name
  for db in $DB_IDS; do
    name="$(sched_name "$db")"
    echo "==> ${db}"
    aws scheduler get-schedule --name "$name" --region "$REGION" \
      --query '{Schedule:Name,State:State,Cron:ScheduleExpression,Input:Target.Input}' \
      --output json 2>&1 || echo "    schedule ${name} not installed"
    aws rds describe-db-instances --region "$REGION" --db-instance-identifier "$db" \
      --query 'DBInstances[].{ID:DBInstanceIdentifier,Status:DBInstanceStatus}' --output json 2>&1 \
      || echo "    ${db} not found"
  done
}

uninstall() {
  local db name
  for db in $DB_IDS; do
    name="$(sched_name "$db")"
    aws scheduler delete-schedule --name "$name" --region "$REGION" 2>/dev/null \
      && echo "deleted schedule ${name}" || echo "schedule ${name} absent"
  done
  aws iam delete-role-policy --role-name "$ROLE_NAME" --policy-name "$POLICY_NAME" 2>/dev/null || true
  aws iam delete-role --role-name "$ROLE_NAME" 2>/dev/null \
    && echo "deleted role ${ROLE_NAME}" || echo "role ${ROLE_NAME} absent"
}

case "${1:-}" in
  install)   install ;;
  status)    status ;;
  uninstall) uninstall ;;
  *) echo "usage: $0 {install|status|uninstall}" >&2; exit 2 ;;
esac
