#!/usr/bin/env bash
# Read-only preflight. Do not use remaining credits on a paid plan as a spend cap.
set -euo pipefail
export AWS_PAGER='' AWS_EC2_METADATA_DISABLED=true
profile=${AWS_PROFILE:-cricedge}
region=ap-southeast-2
instance=t4g.small

aws_sydney() { aws --profile "$profile" --region "$region" "$@"; }
if ! account=$(aws_sydney sts get-caller-identity --query Account --output text); then
  echo "Sign in with aws login --profile $profile --region $region" >&2
  exit 1
fi

# The global Free Tier endpoint is in us-east-1. EC2 stays in Sydney.
plan=$(aws --profile "$profile" --region us-east-1 freetier get-account-plan-state --output json)
if ! jq -e --arg account "$account" '
  .accountId == $account and .accountPlanType == "FREE" and .accountPlanStatus == "ACTIVE"
  and .accountPlanRemainingCredits.unit == "USD"
  and (.accountPlanRemainingCredits.amount | type == "number" and . > 0)
  and (.accountPlanExpirationDate | sub("(\\.[0-9]+)?(\\+00:00|Z)$"; "Z") | fromdateiso8601 > now)
' <<<"$plan" >/dev/null; then
  echo 'No verified active AWS Free Plan with unused credits. Do not deploy.' >&2
  exit 1
fi
jq '{credits: .accountPlanRemainingCredits, expires: .accountPlanExpirationDate}' <<<"$plan"

eligible=$(aws_sydney ec2 describe-instance-types --instance-types "$instance" \
  --query 'InstanceTypes[0].FreeTierEligible' --output text)
if [[ "$eligible" != True ]]; then
  echo "$instance not confirmed Free Tier eligible in $region." >&2
  exit 1
fi
image=$(aws_sydney ec2 describe-images --owners amazon --filters \
  'Name=name,Values=al2023-ami-2023.*-kernel-*-arm64' 'Name=state,Values=available' \
  'Name=architecture,Values=arm64' 'Name=free-tier-eligible,Values=true' \
  --query 'sort_by(Images, &CreationDate)[-1].ImageId' --output text)
if [[ ! "$image" =~ ^ami-[0-9a-f]+$ ]]; then
  echo "No eligible Amazon Linux image found in $region." >&2
  exit 1
fi
printf 'Eligible in %s: %s, %s. No resources created.\n' "$region" "$instance" "$image"
