#!/usr/bin/env bash
# Read-only paginated count of Cognito users with email beginning "forrest".
# Defaults to dry-run; this script has no write modes.
set -euo pipefail

POOL="${USER_POOL_ID:-us-east-1_ETgyYDHTB}"
REGION="${AWS_REGION:-us-east-1}"

echo "count-cognito: pool=${POOL} region=${REGION}" >&2

total=0
token=""
while :; do
  if [[ -z "${token}" ]]; then
    page=$(aws cognito-idp list-users \
      --user-pool-id "${POOL}" --region "${REGION}" \
      --filter 'email ^= "forrest"' --limit 60 --output json)
  else
    page=$(aws cognito-idp list-users \
      --user-pool-id "${POOL}" --region "${REGION}" \
      --filter 'email ^= "forrest"' --limit 60 --output json \
      --pagination-token "${token}")
  fi
  n=$(jq '.Users | length' <<<"${page}")
  total=$((total + n))
  token=$(jq -r '.PaginationToken // empty' <<<"${page}")
  if [[ -z "${token}" ]]; then break; fi
done

printf '{"Count": %d, "UserPoolId": "%s"}\n' "${total}" "${POOL}"
