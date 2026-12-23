# JWT Signing Key Rotation

## Overview

VacciChain uses HMAC-SHA256 JWTs. The signing key is managed by `backend/src/jwtKeys.js`, which supports:

- A **current key** used to sign all new tokens
- Up to **5 previous keys** retained for verification during a transition window
- **Runtime rotation** without a service restart
- **kid (key ID)** embedded in the JWT header so verification is O(1) — no brute-force key search

## Configuration

| Variable | Description | Default |
|---|---|---|
| `JWT_SECRET` | Current signing secret (min 32 chars) | required |
| `JWT_KEY_ID` | Key identifier for the current secret | `"1"` |
| `JWT_PREVIOUS_KEYS` | Comma-separated previous secrets (max 5) | empty |

## Claims and validation (#47)

Issued and accepted tokens share one policy (`signOptions()` / `verifyOptions()` in `backend/src/jwtKeys.js`):

| Item | Value |
| --- | --- |
| Algorithm | `HS256` only; any other `alg`, including `none`, is rejected |
| `iss` | `JWT_ISSUER`, else `HOME_DOMAIN`, else `localhost` |
| `aud` | `JWT_AUDIENCE` (default `vaccichain-api`) |
| `exp` | 1 hour after issue |
| `sub`, `wallet` | The SEP-10-authenticated Stellar key; must be equal |
| `role` | `admin` (`ADMIN_PUBLIC_KEY`), `issuer` (on the on-chain issuer allowlist at login), else `patient` |
| Header `kid` | ID of the signing key |

Roles and wallet identity come only from server-side sources (SEP-10 signature, configured admin key, on-chain allowlist), never from client-supplied values. Issuer access to other wallets' data is re-checked against the on-chain allowlist on each request, so revoking an issuer takes effect before their token expires.

**Rollout:** tokens issued before this change have no `aud` claim and will be rejected. Users re-authenticate once, within at most 1 hour.

### Overlap and retirement

`POST /v1/admin/jwt/rotate` demotes the current key with a `retiredAt` timestamp. It keeps verifying for `JWT_ROTATION_OVERLAP_SECONDS` (default `3600`, the token lifetime) and is rejected after that cutoff, even though it is still in memory.

Keys loaded from `JWT_PREVIOUS_KEYS` have no known rotation time, so they're accepted until you remove them from the variable and reload or restart.

`rotate` rejects secrets shorter than 32 characters and `kid` values that are already in use.

| Variable | Description | Default |
|---|---|---|
| `JWT_ISSUER` | Expected/issued `iss` | `HOME_DOMAIN` or `localhost` |
| `JWT_AUDIENCE` | Expected/issued `aud` | `vaccichain-api` |
| `JWT_ROTATION_OVERLAP_SECONDS` | How long a rotated-out key still verifies | `3600` |

## Rotation Procedure

### Option A — Runtime rotation via API (no restart)

1. **Generate a new secret** (min 32 chars):
   ```bash
   openssl rand -hex 32
   # e.g. a3f8c2d1e4b5...
   ```

2. **Call the rotation endpoint** (requires admin JWT):
   ```bash
   curl -X POST https://api.example.com/v1/admin/jwt/rotate \
     -H "Authorization: Bearer <admin-token>" \
     -H "Content-Type: application/json" \
     -d '{ "new_secret": "a3f8c2d1e4b5...", "new_kid": "2" }'
   ```

3. **Verify** the rotation succeeded:
   ```json
   { "rotated": true, "method": "inline", "kid": "2" }
   ```

4. **Update environment variables** so the new secret persists across restarts:
   ```bash
   # In .env or your secrets manager:
   JWT_SECRET=a3f8c2d1e4b5...
   JWT_KEY_ID=2
   JWT_PREVIOUS_KEYS=<old-secret>
   ```

5. **Transition window**: tokens signed with the old key remain valid until they expire (1 hour). After that, remove the old secret from `JWT_PREVIOUS_KEYS`.

### Option B — Environment reload (after secrets manager refresh)

If you update `JWT_SECRET` in AWS Secrets Manager or another external store and want the running process to pick it up:

1. Update the secret in your secrets manager.
2. Call the reload endpoint:
   ```bash
   curl -X POST https://api.example.com/v1/admin/jwt/rotate \
     -H "Authorization: Bearer <admin-token>" \
     -H "Content-Type: application/json" \
     -d '{ "reload_from_env": true }'
   ```

### Option C — Service restart

The simplest approach for scheduled rotations:

1. Update `JWT_SECRET`, `JWT_KEY_ID`, and `JWT_PREVIOUS_KEYS` in your environment.
2. Restart the backend: `docker compose restart backend`
3. Tokens signed with the old key remain valid during the transition window (controlled by `JWT_PREVIOUS_KEYS`).

## Transition Window

After rotation, tokens signed with the old key are still accepted as long as:
- The old secret is listed in `JWT_PREVIOUS_KEYS`, **and**
- The token has not expired (tokens expire after 1 hour)

Once all old tokens have expired, remove the old secret from `JWT_PREVIOUS_KEYS` and restart/reload.

## Security Considerations

- **Never commit secrets** to version control. Use `.env` (gitignored) or a secrets manager.
- **Minimum secret length**: 32 characters (256 bits of entropy).
- **Rotation frequency**: Rotate at least every 90 days, or immediately if a secret is suspected compromised.
- **Emergency rotation**: If a secret is compromised, rotate immediately. All tokens signed with the compromised key will be invalidated as soon as it is removed from `JWT_PREVIOUS_KEYS`.
- **Key IDs**: Increment `JWT_KEY_ID` on each rotation to make audit logs easier to trace.

## Emergency Revocation (Compromised Key)

Use this procedure when a signing secret is suspected or confirmed compromised. It is the same procedure for every environment; the table below lists what must be revoked in each.

| Environment | Where the secret lives | Revocation action |
| --- | --- | --- |
| Local / dev | `.env` (gitignored) | Replace `JWT_SECRET`, clear `JWT_PREVIOUS_KEYS`, restart backend |
| CI / test | CI secret store | Replace the secret, re-run the pipeline; no long-lived tokens exist |
| Staging | Secrets manager + deployment env | Rotate via API, then update secrets manager and restart |
| Production | Secrets manager + deployment env | Rotate via API, then update secrets manager and restart |

Immediate steps, in order:

1. **Rotate to a new secret** with a new `kid` (Option A above). Do **not** carry the compromised secret into `JWT_PREVIOUS_KEYS`.
2. **Drop the compromised key from verification** immediately. Either set `JWT_PREVIOUS_KEYS` to an empty value and reload/restart, or wait out `JWT_ROTATION_OVERLAP_SECONDS` only if you accept that window. For a confirmed compromise, prefer the reload/restart so the old key stops verifying at once.
3. **Invalidate outstanding sessions.** Tokens signed with the compromised key are rejected as soon as the key is no longer accepted; users re-authenticate via SEP-10. If the compromise may have exposed wallet keys or admin credentials, revoke those credentials too (see the compromise runbook).
4. **Check for abuse** in the audit logs for the period the key was exposed: look for unexpected `kid` values, admin actions, or issuer access to other wallets.
5. **Record the incident**: who rotated, when, which `kid` was retired, and which environments were affected.

## Verifying Old-Key Invalidation

After any rotation (scheduled or emergency), confirm the old key no longer verifies:

1. **Before rotation**, capture a token signed with the old key (or note its `kid` from the JWT header).
2. **After rotation**, call an authenticated endpoint with that token:
   ```bash
   curl -i https://api.example.com/v1/auth/me \
     -H "Authorization: Bearer <old-token>"
   ```
   - During the overlap window the request succeeds (expected for scheduled rotation).
   - After the overlap window, or immediately after an emergency revocation, the response must be `401`.
3. **Confirm the new key works** by signing in again and calling the same endpoint with the new token; it must return `200` and carry the new `kid`.
4. **Confirm no secret leaked**: grep logs and build artifacts for the old and new secret values. Neither must appear:
   ```bash
   # Replace with the actual secret values from your secrets manager
   grep -R "<old-secret>" logs/ build/ dist/ 2>/dev/null
   grep -R "<new-secret>" logs/ build/ dist/ 2>/dev/null
   ```
   Both commands must produce no output. Secrets must never be logged, echoed in error messages, or written to artifacts.

## Rotation Drill

Run this drill at least quarterly (and after any change to `backend/src/jwtKeys.js`) in staging:

1. Generate a throwaway secret with `openssl rand -hex 32` and rotate via `POST /v1/admin/jwt/rotate` with a new `kid`.
2. Verify a token signed with the previous key still works during the overlap window.
3. Set `JWT_ROTATION_OVERLAP_SECONDS` to a short value (or remove the old key from `JWT_PREVIOUS_KEYS` and reload) and confirm the old token is rejected with `401`.
4. Confirm a freshly issued token works and carries the new `kid`.
5. Run the log/artifact grep above and confirm no secret appears.
6. Record the drill result (date, operator, `kid` values, outcome) in the secrets management system.
=======

## Key Holders

Document key holders in your access-controlled secrets management system (e.g. AWS Secrets Manager, HashiCorp Vault). At minimum, record:

- Who has access to `JWT_SECRET`
- When the last rotation occurred
- Who performed the rotation

## Key custody and rotation

This section is a summary only. The authoritative register and step-by-step procedures for every key (SEP-10, JWT, issuer, admin, and cloud secrets) live in [docs/key-custody-runbook.md](./key-custody-runbook.md).

| Field | JWT signing key |
| --- | --- |
| Owner role | Platform Security Lead (backup: Backend On-Call Lead) |
| Storage location | Secrets manager (e.g. AWS Secrets Manager / HashiCorp Vault) injected as `JWT_SECRET`; never in git or plain `.env` on shared hosts |
| Rotation frequency | Every 90 days, plus on any suspected exposure |
| Compromise response | Rotate immediately, do **not** carry the compromised secret into `JWT_PREVIOUS_KEYS`, then revoke sessions and review audit logs |
| Verification step | Confirm `POST /v1/admin/jwt/rotate` returns `{ "rotated": true, "kid": "<new>" }`, a freshly issued token carries the new `kid`, and tokens signed with the old key are rejected after the overlap window |

**Role separation for runtime rotation:** calling `POST /v1/admin/jwt/rotate` requires an admin JWT, so the operator who holds the admin credential is not necessarily the key custodian. The custodian (owner role above) generates the new secret and updates the secrets manager; the admin operator only submits the rotation request and records the resulting `kid` and timestamp. No single person should both generate and deploy a secret without a second reviewer, and secret values must never be pasted into tickets, chat, or audit records.
