#!/usr/bin/env bash
# Read-only count of the fake "Asd" / forrest…@tuten… cohort in prod-clients.
# Defaults to dry-run; this script has no write modes.
set -euo pipefail

TABLE="${TABLE:-prod-clients}"
START="${START:-2026-09-25T00:00:00Z}"
END="${END:-2026-09-27T23:59:59Z}"
REGION="${AWS_REGION:-us-east-1}"

echo "count-clients: table=${TABLE} window=[${START}..${END}] region=${REGION}" >&2

aws dynamodb scan \
  --table-name "${TABLE}" \
  --region "${REGION}" \
  --filter-expression "#s = :src AND begins_with(email, :ep) AND #n = :nm AND #c BETWEEN :start AND :end" \
  --expression-attribute-names '{"#s":"source","#n":"name","#c":"createdAt"}' \
  --expression-attribute-values "$(cat <<JSON
{
  ":src":   {"S": "public-form"},
  ":ep":    {"S": "forrest"},
  ":nm":    {"S": "Asd"},
  ":start": {"S": "${START}"},
  ":end":   {"S": "${END}"}
}
JSON
)" \
  --select COUNT \
  --output json
