#!/usr/bin/env bash
# Read-only DynamoDB point-in-time export of prod-clients to S3.
# Requires PITR enabled on the table. Does not modify the source table.
set -euo pipefail

TABLE="${TABLE:-prod-clients}"
REGION="${AWS_REGION:-us-east-1}"
ACCOUNT="${ACCOUNT_ID:-594949483904}"
BUCKET="${BUCKET:-bitsy-storage-prod}"
PREFIX="${PREFIX:-forensics/fake-cohort-2026-09-26/clients/}"

echo "export-clients: table=${TABLE} -> s3://${BUCKET}/${PREFIX}" >&2

aws dynamodb export-table-to-point-in-time \
  --table-arn "arn:aws:dynamodb:${REGION}:${ACCOUNT}:table/${TABLE}" \
  --s3-bucket "${BUCKET}" \
  --s3-prefix "${PREFIX}" \
  --export-format DYNAMODB_JSON \
  --region "${REGION}" \
  --output json
