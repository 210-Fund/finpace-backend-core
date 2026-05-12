#!/usr/bin/env bash
# Read-only count of orphan prod-forms rows created in the 2026-09-26 burst.
# Defaults to dry-run; this script has no write modes.
set -euo pipefail

TABLE="${TABLE:-prod-forms}"
START="${START:-2026-09-25T00:00:00Z}"
END="${END:-2026-09-27T23:59:59Z}"
REGION="${AWS_REGION:-us-east-1}"

echo "count-forms: table=${TABLE} window=[${START}..${END}] region=${REGION}" >&2

aws dynamodb scan \
  --table-name "${TABLE}" \
  --region "${REGION}" \
  --filter-expression "isPublic = :t AND #st = :draft AND #c BETWEEN :start AND :end" \
  --expression-attribute-names '{"#c":"createdAt","#st":"status"}' \
  --expression-attribute-values "$(cat <<JSON
{
  ":t":     {"BOOL": true},
  ":draft": {"S": "draft"},
  ":start": {"S": "${START}"},
  ":end":   {"S": "${END}"}
}
JSON
)" \
  --select COUNT \
  --output json
