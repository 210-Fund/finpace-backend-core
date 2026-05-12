# Cleanup runbook: fake `Asd` / `forrest…@tuten…` cohort (2026-09-26)

> **Read-only by default.** Every command in this directory is a discovery or
> export operation. No deletes. No `delete-item`, no `admin-delete-user`. Any
> destructive step is intentionally out of scope of this PR — it must be a
> separate, reviewed change with explicit `--apply` plumbing.

## Background

On 2026-09-26 the public form-create endpoint
(`POST /public/new` → `services/forms-svc/functions/forms/public-create.ts`)
was abused via the captcha authorizer's hard-coded bypass token. ~16,280
synthetic accounts were created with the fingerprint:

- `name`: `"Asd"`
- `email`: `forrest\d+@tuten\d+\.[a-z]+`
- `createdAt`: a contiguous burst on 2026-09-26 UTC
- `source`: `"public-form"`
- `isProspect`: `true`, `isVerified`: `false`

These rows live in **three** places, all written in one Lambda call:

| Resource | Identifier |
| --- | --- |
| Cognito user pool (prod) | `us-east-1_ETgyYDHTB` |
| Cognito user pool (dev) | `us-east-1_CJjDdj7gr` |
| DynamoDB table | `${STAGE}-clients` (prod: `prod-clients`) |
| DynamoDB table | `${STAGE}-forms` (prod: `prod-forms`) |
| AWS account | `594949483904`, region `us-east-1` |

The captcha and validation fix in this PR prevents recurrence (see
`services/forms-svc/functions/authorizer/captcha.ts` and
`services/forms-svc/libs/abuse-guards.ts`). The runbook below is for the
already-persisted rows.

## Pre-flight

```bash
# Use a profile that has read-only access to the prod account. The runbook
# does not require any write permissions.
export AWS_PROFILE=finpace-prod-readonly
export AWS_REGION=us-east-1
aws sts get-caller-identity                       # confirm account 594949483904
aws dynamodb describe-table --table-name prod-clients \
  --query 'Table.KeySchema'                       # confirm key schema
aws dynamodb describe-continuous-backups \
  --table-name prod-clients                       # confirm PITR for export
```

## Step 1 — Count the cohort in `prod-clients`

```bash
./count-clients.sh
```

The script runs a `Scan` with `Select=COUNT` against `prod-clients`:

```
filter:  source = "public-form"
         AND begins_with(email, "forrest")
         AND name = "Asd"
         AND createdAt BETWEEN 2026-09-25T00:00:00Z AND 2026-09-27T23:59:59Z
```

Expect a count near 16,280. If two consecutive runs differ by more than ~50,
ingestion is still happening — stop and confirm the captcha/abuse-guards
patch from this PR is deployed.

## Step 2 — Count the orphan rows in `prod-forms`

```bash
./count-forms.sh
```

Same `createdAt` window, restricted to `isPublic = true AND status = "draft"`.
Expect a count comparable to (or slightly higher than) Step 1.

## Step 3 — Count the Cognito users

```bash
./count-cognito.sh
```

Paginated `cognito-idp list-users` with `--filter 'email ^= "forrest"'` against
`us-east-1_ETgyYDHTB`. The script never disables or deletes.

## Step 4 — Export (read-only snapshot)

```bash
# DynamoDB — requires PITR enabled on the table.
./export-clients.sh
./export-forms.sh

# Cognito — paginated list-users dumped to JSONL under ./out/.
./export-cognito.sh
```

The DynamoDB exports go to `s3://bitsy-storage-prod/forensics/fake-cohort-2026-09-26/`.
Override with `BUCKET=…` and `PREFIX=…` env vars.

## Future work — not in this PR

Quarantine (`admin-disable-user` + `quarantinedAt` DDB attribute) and delete
(`delete-item`, `admin-delete-user`) require a separate change with:

1. An `--apply` flag distinct from `--dry-run` (default).
2. A condition expression tying each delete to the quarantine tombstone.
3. Two-person approval recorded in the PR.
4. Rate limiting (~25 ops/sec) and exponential backoff on
   `TooManyRequestsException`.
5. Order of operations: `prod-forms` → `prod-clients` → Cognito.

That work is intentionally NOT shipped here.
