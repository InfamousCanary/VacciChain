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

## Terraform State Credentials

Terraform backend configuration and state credentials follow the same rules as application secrets:

- **No credentials in Terraform files**: Never hardcode `access_key`, `secret_key`, `token`, or account/region values in `backend` blocks or `.tf` files.
- **Separate backend config files**: Use per-environment files such as `backend.staging.hcl` / `backend.prod.hcl` that contain only non-secret values (bucket, key, region, dynamodb table). These are passed with `terraform init -backend-config=...` and are not committed if they contain account-specific identifiers.
- **Credentials via environment or profile**: Provide state credentials through `AWS_PROFILE`, environment variables, or an assumed role — never through committed files.
- **Validate per environment**: Run `terraform init -backend-config=backend.<env>.hcl` and `terraform plan` for each environment to confirm the correct state bucket is targeted before applying.

## Security Best Practices

- **Never log secrets**: Ensure logging middleware redacts sensitive values
- **Minimal permissions**: Grant IAM/Vault roles only necessary permissions
- **Audit trails**: Enable CloudTrail (AWS) or audit logging (Vault)
- **Encryption in transit**: Use TLS for all secret retrieval
- **Encryption at rest**: Enable encryption for Secrets Manager and Vault storage
- **Access control**: Restrict who can view/modify secrets
- **Rotation schedule**: Rotate JWT_SECRET and keys quarterly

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

## Troubleshooting

**Secrets not loading:**
- Verify IAM/Vault permissions
- Check secret name and path match configuration
- Review container logs for auth errors

**Stale secrets after rotation:**
- Force container restart
- Verify new secret value in Secrets Manager/Vault
- Check container startup logs

## References

- [AWS Secrets Manager](https://docs.aws.amazon.com/secretsmanager/)
- [HashiCorp Vault](https://www.vaultproject.io/docs)
- [ECS Secrets Integration](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/specifying-sensitive-data.html)
- [Terraform Backend Configuration](https://developer.hashicorp.com/terraform/language/backend)
- [Terraform Partial Configuration](https://developer.hashicorp.com/terraform/language/backend#partial-configuration)
