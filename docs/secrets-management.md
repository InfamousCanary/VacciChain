# Secrets Management for Production

This document outlines how VacciChain manages secrets in production environments.

## Overview

Secrets (Stellar keys, JWT secret, API credentials) must never be stored in flat files, environment variables visible in `docker inspect`, or baked into container images. VacciChain supports multiple secrets management backends.

This also applies to Terraform: AWS account IDs, region, state bucket names, and environment-specific values are supplied explicitly per environment (see `docs/terraform-backend.md`). Terraform state credentials (e.g. `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`) are **never** written into `.tf` files, committed `.tfvars` files, or backend configuration blocks. Backend configuration is passed at init time via a separate, uncommitted file (e.g. `-backend-config=backend.staging.hcl`) or environment variables, and those files are excluded via `.gitignore`.

## Supported Backends

### AWS Secrets Manager (Recommended)

**Setup:**

1. Create secrets in AWS Secrets Manager:
   ```bash
   aws secretsmanager create-secret \
     --name vaccichain/prod/stellar \
     --secret-string '{
       "STELLAR_NETWORK": "mainnet",
       "HORIZON_URL": "https://horizon.stellar.org",
       "SOROBAN_RPC_URL": "https://soroban-rpc.stellar.org",
       "STELLAR_NETWORK_PASSPHRASE": "Public Global Stellar Network ; September 2015",
       "VACCINATIONS_CONTRACT_ID": "C...",
       "ADMIN_SECRET_KEY": "S...",
       "ADMIN_PUBLIC_KEY": "G...",
       "SEP10_SERVER_KEY": "S...",
       "ISSUER_SECRET_KEY": "S...",
       "JWT_SECRET": "..."
     }'
   ```

2. Grant IAM permissions to ECS task role:
   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Effect": "Allow",
         "Action": [
           "secretsmanager:GetSecretValue",
           "secretsmanager:DescribeSecret"
         ],
         "Resource": "arn:aws:secretsmanager:*:*:secret:vaccichain/*"
       }
     ]
   }
   ```

3. Update ECS task definition to use `secretsManagerSecrets`:
   ```json
   {
     "name": "backend",
     "secrets": [
       {
         "name": "STELLAR_NETWORK",
         "valueFrom": "arn:aws:secretsmanager:region:account:secret:vaccichain/prod/stellar:STELLAR_NETWORK::"
       }
     ]
   }
   ```

### HashiCorp Vault

**Setup:**

1. Store secrets in Vault:
   ```bash
   vault kv put secret/vaccichain/prod \
     STELLAR_NETWORK=mainnet \
     HORIZON_URL=https://horizon.stellar.org \
     ...
   ```

2. Configure Vault agent in container:
   ```hcl
   vault {
     address = "https://vault.example.com:8200"
     retry {
       num_retries = 5
     }
   }

   auto_auth {
     method {
       type = "kubernetes"
       config = {
         role = "vaccichain"
       }
     }
   }

   template {
     source = "/etc/vault/templates/.env.tpl"
     destination = "/app/.env"
     command = "kill -HUP $MAINPID"
   }
   ```

### Environment Variables (Development Only)

For local development, use `.env` files (never commit to git):

```bash
cp .env.example .env
# Edit .env with local values
```

## Key custody and rotation

Every secret in VacciChain has a named owner, a single authoritative storage location, a rotation cadence, a compromise response, and a verification step. The full runbooks — including role separation, emergency rotation procedures, and the record of the non-production exercise — live in [`docs/key-custody-runbook.md`](key-custody-runbook.md). This section is the summary; the runbook is authoritative.

### Role separation

No single person may both create and approve a rotation. The runbook defines three roles:

- **Key owner** — accountable for the key's lifecycle, schedules rotations, and initiates emergency rotation.
- **Custodian** — holds write access to the secret store (AWS Secrets Manager / Vault) and performs the rotation.
- **Approver** — reviews and approves the change (second pair of eyes) and confirms the verification step passed.

In production, the custodian and approver must be different people. Break-glass access for a single operator requires a recorded incident ticket and post-hoc review.

### Key inventory (summary)

| Key | Owner | Storage | Rotation cadence | Compromise response | Verification |
| --- | --- | --- | --- | --- | --- |
| `JWT_SECRET` | Backend lead | AWS Secrets Manager / Vault (`vaccichain/<env>/stellar`) | Quarterly, or immediately on suspicion | Rotate immediately; all sessions invalidated (users re-authenticate) | Old tokens rejected with 401; new login succeeds |
| `SEP10_SERVER_KEY` | Auth service owner | AWS Secrets Manager / Vault | Quarterly, or on suspicion | Rotate; republish `SEP-10` `SIGNING_KEY` in `stellar.toml`; re-verify challenge/response | `GET /.well-known/stellar.toml` shows new key; SEP-10 challenge verifies |
| `ISSUER_SECRET_KEY` | Token/issuer owner | AWS Secrets Manager / Vault, restricted to issuer role | Annually, or on suspicion | Rotate; update issuer account on-chain; notify holders; freeze if needed | Issuer public key matches on-chain account; test issuance succeeds |
| `ADMIN_SECRET_KEY` | Platform admin owner | AWS Secrets Manager / Vault, break-glass only | Quarterly, or on suspicion | Rotate; transfer contract admin role on-chain; revoke old key | Contract admin matches new public key; admin-only call succeeds |
| Cloud secrets (AWS access keys, RDS creds, Terraform state creds) | Platform/DevOps owner | AWS Secrets Manager / IAM roles (no long-lived keys where avoidable) | 90 days, or immediately on suspicion | Disable old credential, issue new, audit CloudTrail for misuse | Old credential denied; new credential works; CloudTrail shows no unexpected use |

Exact values are never written in this document, in tickets, or in chat — only key names and locations.

### Emergency rotation

On suspected compromise, follow the "Emergency rotation" procedure in the runbook: the key owner declares the incident, the custodian rotates the key out-of-band, the approver confirms the verification step, and the incident is recorded. Do not wait for the scheduled cadence.

### Non-production exercise

The runbook must be exercised end-to-end in a non-production environment (staging) at least once per quarter and after any material change to the secret store. The exercise uses placeholder values only — no production secret values are copied into staging, logs, or the exercise record. The exercise record (date, participants, roles, steps completed, issues found) is kept in the runbook.

## Secret Rotation

All secrets must be rotatable without undocumented downtime. The table below lists every secret class, the environments it exists in, and the rotation procedure.

| Secret | Environments | Rotation method | Downtime |
| --- | --- | --- | --- |
| API credentials (third-party API keys) | staging, prod | Dual-key overlap: issue new key, deploy, revoke old key | None |
| `JWT_SECRET` | staging, prod | Dual-secret overlap (see below) | None |
| SEP-10 server key (`SEP10_SERVER_KEY`) | staging, prod | Dual-key overlap with `SEP10_SERVER_KEY_NEXT` | None |
| Stellar admin key (`ADMIN_SECRET_KEY`) | staging, prod | On-chain key rotation (see below) | None |
| Stellar issuer key (`ISSUER_SECRET_KEY`) | staging, prod | On-chain issuer rotation (see below) | None |
| Cloud credentials (AWS IAM access keys, ECS task role) | staging, prod | Create new access key, deploy, deactivate old key | None |
| Terraform state credentials | staging, prod | New access key via profile/role, re-run `terraform init` | None |

### AWS Secrets Manager

1. Update secret value:
   ```bash
   aws secretsmanager update-secret \
     --secret-id vaccichain/prod/stellar \
     --secret-string '{...new values...}'
   ```

2. Restart containers to pick up new values:
   ```bash
   # ECS
   aws ecs update-service \
     --cluster vaccichain-prod \
     --service backend \
     --force-new-deployment

   # Docker Compose
   docker-compose up -d --force-recreate
   ```

### Vault

1. Update secret:
   ```bash
   vault kv put secret/vaccichain/prod KEY=new_value
   ```

2. Vault agent automatically reloads and restarts the application via the `command` hook.

### JWT Secret Rotation (Zero Downtime)

`JWT_SECRET` signs session tokens. Rotating it naively invalidates every active session. Use a dual-secret overlap window:

1. Generate a new secret and set it as `JWT_SECRET_NEXT` alongside the existing `JWT_SECRET`.
2. Deploy. The backend signs new tokens with `JWT_SECRET_NEXT` and verifies tokens against both `JWT_SECRET` and `JWT_SECRET_NEXT`.
3. Wait for the maximum token lifetime (default 24h) to elapse so all old tokens expire.
4. Promote: set `JWT_SECRET` to the new value, remove `JWT_SECRET_NEXT`, and deploy again.
5. Confirm old tokens are rejected (see Verification).

### SEP-10 Server Key Rotation (Zero Downtime)

SEP-10 challenges are signed by the server key and verified by clients against the key published in `stellar.toml`.

1. Generate a new keypair. Add the new public key to `SIGNING_KEY` in `stellar.toml` (multiple keys are allowed) and publish it.
2. Set `SEP10_SERVER_KEY_NEXT` to the new secret key and deploy. The server signs new challenges with the new key and accepts challenges signed by either key.
3. Wait for the challenge TTL (default 15 minutes) plus a safety margin.
4. Promote `SEP10_SERVER_KEY` to the new value, remove `SEP10_SERVER_KEY_NEXT`, and deploy.
5. Remove the old public key from `stellar.toml` after all clients have refreshed.

### Stellar Admin Key Rotation

The admin key controls contract administration (`VACCINATIONS_CONTRACT_ID`).

1. Generate a new admin keypair. Store the secret in Secrets Manager/Vault under a new version.
2. From the current admin account, invoke the contract's `set_admin` (or equivalent admin-transfer entrypoint) with the new public key. Verify on-chain that the admin changed.
3. Update `ADMIN_SECRET_KEY` / `ADMIN_PUBLIC_KEY` in the secret store and deploy.
4. Verify the backend can still submit admin transactions.
5. Fund and then drain/merge the old admin account so it holds no balance and cannot be used.

### Stellar Issuer Key Rotation

The issuer key signs vaccination credential assets.

1. Generate a new issuer keypair and store it in the secret store.
2. Publish the new issuer public key in `stellar.toml` (`CURRENCIES[].issuer`) alongside the old one.
3. Deploy with `ISSUER_SECRET_KEY` set to the new key. New credentials are issued under the new issuer.
4. Keep the old issuer key available for verification of previously issued credentials until they expire or are re-issued.
5. Once no outstanding credentials reference the old issuer, remove the old key from `stellar.toml` and delete it from the secret store.

### Cloud Credential Rotation (AWS)

1. Create a second access key for the IAM user/role:
   ```bash
   aws iam create-access-key --user-name vaccichain-deploy
   ```
2. Update the secret store / CI secret with the new key pair and deploy or re-run the pipeline.
3. Verify the new key works (e.g. `aws sts get-caller-identity` from the deployed task).
4. Deactivate the old key, monitor for errors for 24h, then delete it:
   ```bash
   aws iam update-access-key --user-name vaccichain-deploy --access-key-id <old> --status Inactive
   aws iam delete-access-key --user-name vaccichain-deploy --access-key-id <old>
   ```
5. For ECS task roles, prefer rotating the role's permissions rather than long-lived keys; task roles issue short-lived credentials automatically.

### Terraform State Credentials

Terraform backend configuration and state credentials follow the same rules as application secrets:

- **No credentials in Terraform files**: Never hardcode `access_key`, `secret_key`, `token`, or account/region values in `backend` blocks or `.tf` files.
- **Separate backend config files**: Use per-environment files such as `backend.staging.hcl` / `backend.prod.hcl` that contain only non-secret values (bucket, key, region, dynamodb table). These are passed with `terraform init -backend-config=...` and are not committed if they contain account-specific identifiers.
- **Credentials via environment or profile**: Provide state credentials through `AWS_PROFILE`, environment variables, or an assumed role — never through committed files.
- **Validate per environment**: Run `terraform init -backend-config=backend.<env>.hcl` and `terraform plan` for each environment to confirm the correct state bucket is targeted before applying.
- **Rotation**: Rotate the state access key using the AWS procedure above, then re-run `terraform init -reconfigure -backend-config=backend.<env>.hcl` in each environment to confirm the new credentials work.

## Rotation Drill

Run this drill quarterly (and before any production rotation) in **staging** first, then repeat in **prod** during a maintenance window. The drill proves that old keys are invalidated and that no secret leaks into logs or artifacts.

### Drill procedure

1. **Record baseline.** Snapshot the current secret versions and the set of active keys:
   ```bash
   aws secretsmanager list-secret-version-ids --secret-id vaccichain/staging/stellar
   ```
2. **Rotate one secret class at a time** using the procedures above (API, JWT, SEP-10, admin, issuer, cloud). After each rotation, confirm the service is healthy:
   ```bash
   curl -fsS https://staging.vaccichain.example/healthz
   ```
3. **Verify old-key invalidation.**
   - JWT: a token minted before rotation must be rejected once the overlap window ends (`401`).
   - SEP-10: a challenge signed by the old server key must be rejected after promotion.
   - Admin/issuer: an on-chain call signed by the old key must fail (`tx_bad_auth`).
   - Cloud: the deactivated access key must fail `aws sts get-caller-identity`.
4. **Scan logs and artifacts for leaked secrets.** Run the checks in the Verification section against logs, container images, build artifacts, and CI output. Any match is a drill failure and must be treated as an incident.
5. **Record results** in the drill log (date, operator, secret classes rotated, invalidation evidence, scan output). Do not paste secret values into the log.

### Drill acceptance criteria

- Every secret class in the rotation table was rotated at least once.
- Old keys were demonstrably rejected after rotation.
- Log/artifact scans returned no secret material.
- No undocumented downtime occurred; any downtime is documented in the drill log.

## Compromise Runbook (Emergency Revocation)

Use this runbook when a secret is suspected or confirmed compromised. Act immediately; do not wait for a maintenance window.

### Immediate steps (first 15 minutes)

1. **Declare an incident** in the incident channel and page the security on-call.
2. **Identify the secret class and affected environments** using the table below.
3. **Revoke the compromised secret immediately** (do not use the zero-downtime overlap — revoke first, restore service after):
   - **API credentials**: revoke the key in the third-party provider console, then issue a replacement.
   - **`JWT_SECRET`**: set a brand-new `JWT_SECRET` with no overlap and deploy. All sessions are invalidated — this is intended.
   - **SEP-10 server key**: remove the compromised public key from `stellar.toml`, set a new `SEP10_SERVER_KEY`, and deploy.
   - **Stellar admin key**: immediately transfer contract admin to a new key (`set_admin`), then drain the compromised account.
   - **Stellar issuer key**: stop issuance, publish a new issuer in `stellar.toml`, rotate `ISSUER_SECRET_KEY`, and mark credentials issued by the compromised key for re-issuance.
   - **Cloud credentials**: deactivate and delete the access key (`aws iam update-access-key --status Inactive` then `delete-access-key`), revoke any sessions (`aws iam put-user-policy` deny or `aws sts` revocation), and review CloudTrail for misuse.
4. **Rotate dependent secrets** that may have been exposed alongside the compromised one (e.g. rotate the whole `vaccichain/<env>/stellar` secret bundle).
5. **Preserve evidence**: export relevant CloudTrail/Vault audit logs and application logs to a restricted bucket before they rotate out.

### Affected environments

| Secret class | Staging | Production | Shared across envs? |
| --- | --- | --- | --- |
| API credentials | Yes | Yes | No — separate keys per env |
| `JWT_SECRET` | Yes | Yes | No |
| SEP-10 server key | Yes | Yes | No |
| Stellar admin key | Yes | Yes | No — separate contract per env |
| Stellar issuer key | Yes | Yes | No |
| Cloud credentials | Yes | Yes | No — separate IAM users/roles |
| Terraform state credentials | Yes | Yes | No — separate state buckets |

If a secret is found to be shared across environments, treat **all** environments as compromised and rotate in every environment.

### Follow-up (within 24 hours)

- Confirm old credentials are rejected everywhere (repeat the invalidation checks from the Rotation Drill).
- Scan logs and artifacts for the compromised value and purge any matches.
- Write a post-incident review covering detection, blast radius, and any process gaps.
- Update this runbook if the response revealed missing steps.

## Security Best Practices

- **Never log secrets**: Ensure logging middleware redacts sensitive values
- **Minimal permissions**: Grant IAM/Vault roles only necessary permissions
- **Audit trails**: Enable CloudTrail (AWS) or audit logging (Vault)
- **Encryption in transit**: Use TLS for all secret retrieval
- **Encryption at rest**: Enable encryption for Secrets Manager and Vault storage
- **Access control**: Restrict who can view/modify secrets
- **Rotation schedule**: Rotate JWT_SECRET and keys quarterly; rotate cloud credentials every 90 days; run the rotation drill quarterly

## Verification

To verify secrets are not exposed:

```bash
# Check no secrets in docker inspect
docker inspect vaccichain-backend | grep -i secret

# Check no secrets in environment
docker exec vaccichain-backend env | grep -E 'SECRET|KEY'

# Check no secrets in logs
docker logs vaccichain-backend | grep -E 'SECRET|KEY'

# Check no state credentials or hardcoded backend values in Terraform files
grep -rE 'access_key|secret_key|token|bucket\s*=' --include='*.tf' --include='*.tfvars' .
```

All should return empty results (the Terraform check should only match non-secret backend config files that are intentionally uncommitted).

For rotation drills and incident response, also scan build artifacts and CI output:

```bash
# Scan container images for embedded secret values
docker save vaccichain-backend | strings | grep -E 'S[A-Z2-7]{55}|SECRET|JWT_SECRET'

# Scan CI logs and artifacts for secret-shaped values (Stellar secret keys, JWTs)
grep -rE 'S[A-Z2-7]{55}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.' ./artifacts ./ci-logs
```

Any match must be treated as a leak: revoke the secret using the Compromise Runbook and purge the artifact.

## Troubleshooting

**Secrets not loading:**
- Verify IAM/Vault permissions
- Check secret name and path match configuration
- Review container logs for auth errors

**Stale secrets after rotation:**
- Force container restart
- Verify new secret value in Secrets Manager/Vault
- Check container startup logs

**Old key still accepted after rotation:**
- Confirm the overlap window has fully elapsed (JWT max lifetime / SEP-10 challenge TTL)
- Verify `*_NEXT` variables were removed on promotion
- For Stellar keys, confirm the on-chain admin/issuer change and `stellar.toml` update propagated

## References

- [AWS Secrets Manager](https://docs.aws.amazon.com/secretsmanager/)
- [HashiCorp Vault](https://www.vaultproject.io/docs)
- [ECS Secrets Integration](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/specifying-sensitive-data.html)
- [Terraform Backend Configuration](https://developer.hashicorp.com/terraform/language/backend)
- [Terraform Partial Configuration](https://developer.hashicorp.com/terraform/language/backend#partial-configuration)
- [SEP-10: Stellar Authentication](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0010.md)
- [AWS IAM Access Key Rotation](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_credentials_access-keys.html#Using_RotateAccessKey)