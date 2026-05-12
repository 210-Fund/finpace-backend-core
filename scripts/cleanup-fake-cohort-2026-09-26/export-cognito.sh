#!/usr/bin/env bash
# Read-only paginated dump of Cognito users with email beginning "forrest" to
# JSONL under ./out/. Does not disable or delete any user.
set -euo pipefail

POOL="${USER_POOL_ID:-us-east-1_ETgyYDHTB}"
REGION="${AWS_REGION:-us-east-1}"
OUT_DIR="${OUT_DIR:-$(dirname "$0")/out}"
mkdir -p "${OUT_DIR}"
OUT_FILE="${OUT_DIR}/cognito-users-$(date -u +%Y%m%dT%H%M%SZ).jsonl"

echo "export-cognito: pool=${POOL} -> ${OUT_FILE}" >&2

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
  jq -c '.Users[]' <<<"${page}" >> "${OUT_FILE}"
  token=$(jq -r '.PaginationToken // empty' <<<"${page}")
  if [[ -z "${token}" ]]; then break; fi
done

echo "wrote $(wc -l < "${OUT_FILE}") lines to ${OUT_FILE}" >&2
