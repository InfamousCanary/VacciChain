# API Authentication and Authorization Matrix

This page lists, endpoint by endpoint, **who may call what**: public callers, patients, issuers, admins and verifier API-key holders. It was written by reading the route files in `backend/src/routes/`, the middleware in `backend/src/middleware/`, and the mounts in `backend/src/app.js`, and cross-checked against the backend tests listed in [Test coverage](#5-test-coverage). Where the code and its own comments or other docs disagree, this page describes **what the code does** and lists the gap under [Known discrepancies](#6-known-discrepancies).

All endpoints are served under `/v1`. The unversioned paths answer `308` to the `/v1` path (see [api-routes.md](api-routes.md) for the full route inventory), so the matrix uses canonical `/v1` paths.

## 1. Credentials

### 1.1 JWT bearer token (patient, issuer, admin)

`Authorization: Bearer <token>`, obtained by completing the SEP-10 flow (`POST /v1/auth/sep10` then `POST /v1/auth/verify`, see [sep10-auth.md](sep10-auth.md)).

| Claim | Set by | Rule enforced by `verifyBearer` (`middleware/auth.js`) |
|---|---|---|
| `sub` | `auth.js` = authenticated Stellar public key | Required, and must equal `wallet` |
| `wallet` | same key as `sub` | Required. This is the **only** identity routes trust (`req.user.wallet`; `publicKey` is an alias) |
| `role` | Server-side, never client input | Required. One of `patient`, `issuer`, `admin`, and must be in the middleware's allowed list |
| `exp` | `jwtKeys.signOptions()` | Required. Tokens last 1 hour |
| `iat`, `iss`, `aud`, `kid` | `jwtKeys.signOptions()` | Algorithm, issuer and audience are pinned by `jwtKeys.verifyOptions()`; the `kid` selects the verification key, and other active keys are tried during rotation ([jwt-key-rotation.md](jwt-key-rotation.md)) |

How the `role` claim is derived at login (`routes/auth.js`):

1. The authenticated key equals `ADMIN_PUBLIC_KEY` → `admin`.
2. Otherwise the key is currently authorized on-chain as an issuer (`isAuthorizedIssuer`) → `issuer`.
3. Otherwise (including when the allowlist lookup fails) → `patient`.

A token is **not** re-issued when roles change, so issuer status is re-checked against the chain on issuer-gated requests (below).

### 1.2 Verifier API key

`X-API-Key: <key>`, created by an admin through `POST /v1/admin/api-keys`. Keys are stored as SHA-256 hashes; each key has scopes, can be rotated, revoked and can expire. `verifierApiKey` returns `401` for a missing, unknown, revoked or expired key and `403` for a missing scope. Every attempt is audit-logged as `verifier.api_key.auth`. An API key never carries a wallet identity, so it has no resource-ownership restriction beyond its scope.

## 2. Authorization building blocks

| Middleware | Source | Accepts | On failure |
|---|---|---|---|
| `authMiddleware` | `middleware/auth.js` | Valid JWT whose role is `patient` or `issuer`. **An `admin` token is rejected here** | `401` (missing header, bad token, missing claim, `sub` ≠ `wallet`, or role not allowed) |
| `adminAuthMiddleware` | `middleware/auth.js` | Valid JWT with role `patient`, `issuer` or `admin` | `401` as above |
| `adminOnly` (in `routes/admin.js`) | route file | `req.user.role === 'admin'` | `403` `Admin access required` |
| `issuerMiddleware` | `middleware/issuer.js` | Role `issuer` **and** the wallet is currently authorized on-chain | `403` `ISSUER_ROLE_REQUIRED` / `ISSUER_NOT_AUTHORIZED`, `401` wallet missing, `500` check failed |
| `requireWalletAccess('wallet')` | `middleware/auth.js` | Path wallet equals the caller's own wallet; otherwise only `issuer` (re-verified on-chain on **every** call) or `admin` | `403` (patient on another wallet, or issuer no longer authorized), `502` (allowlist lookup failed) |
| `jwtOrApiKey` | `routes/verify.js` | An `Authorization` header selects JWT auth (`authMiddleware`); no header selects API-key auth | `401` |
| `requireMultiSig(op)` | `middleware/multiSig.js` | M-of-N approvals from the key holders in `MULTISIG_KEY_HOLDERS` (threshold `MULTISIG_THRESHOLD`, default 2; proposals expire after 1 hour) | pending/forbidden response |

Resource-ownership rule used throughout: **the wallet comes from the verified token (`req.user.wallet`), never from the request body**, except where an issuer names the patient they are issuing to.

## 3. Endpoint matrix

Legend: ✅ allowed · ❌ rejected · 🔒 allowed only for own wallet · 🔁 allowed after an on-chain issuer re-check · 🔑 allowed with the named API-key scope.

### 3.1 Authentication and public endpoints

| Method and path | Public | Patient | Issuer | Admin | API key | Middleware and notes |
|---|---|---|---|---|---|---|
| `POST /v1/auth/sep10` | ✅ | ✅ | ✅ | ✅ | ✅ | `sep10Limiter`, schema validation. Issues a SEP-10 challenge |
| `POST /v1/auth/verify` | ✅ | ✅ | ✅ | ✅ | ✅ | `verifyLimiter`, `bruteForceGuard`. Returns the JWT and `role` |
| `GET /v1/verify/public/:wallet` | ✅ | ✅ | ✅ | ✅ | ✅ | No authentication. Stellar key validation + `verifyLimiter` (per client). See [public-verification-privacy.md](public-verification-privacy.md) |
| `GET /v1/events` | ✅ | ✅ | ✅ | ✅ | ✅ | No authentication middleware; reads the indexed public events |
| `GET /health` and Swagger UI | ✅ | ✅ | ✅ | ✅ | ✅ | Infrastructure routes, unversioned |

### 3.2 Vaccination records

| Method and path | Public | Patient | Issuer | Admin | API key | Middleware and ownership rule |
|---|---|---|---|---|---|---|
| `POST /v1/vaccination/issue` | ❌ | ❌ | 🔁 | ❌ | ❌ | `authMiddleware`, `issuerMiddleware`, `idempotency`. Issuer role plus current on-chain authorization. `patient_address` is taken from the body and the patient must already be allowlisted, otherwise the route returns `403` (`PATIENT_NOT_ALLOWLISTED`). An admin token fails `authMiddleware` with `401` |
| `POST /v1/vaccination/revoke` | ❌ | ❌ | 🔁 | ❌ | ❌ | `authMiddleware`, `issuerMiddleware`. The route passes the caller's wallet as `revoker`, and the contract only accepts the record's issuer or the contract admin (`Unauthorized` otherwise) |
| `POST /v1/vaccination/batch-verify` | ❌ | ✅ | ✅ | ❌ | ❌ | `authMiddleware`, `batchVerifyLimiter`. At most 50 wallets. **No ownership check**: a patient can look up any wallet (see discrepancies) |
| `GET /v1/vaccination/:wallet` | ❌ | 🔒 | 🔁 | ✅ | ❌ | `adminAuthMiddleware`, `requireWalletAccess('wallet')`. Patient: own wallet only (`403` otherwise). Issuer: any wallet, re-checked on-chain each call. Admin: any wallet |

### 3.3 Verification

| Method and path | Public | Patient | Issuer | Admin | API key | Middleware and ownership rule |
|---|---|---|---|---|---|---|
| `GET /v1/verify/:wallet` | ❌ | 🔒 | ✅ | ❌ | 🔑 `verify:read` | `jwtOrApiKey` + `adaptiveLimiter`. A patient token for any other wallet gets `403`. Admin JWTs fail `authMiddleware`. API keys need the `verify:read` scope |
| `POST /v1/verify/batch` | ❌ | ✅ | ✅ | ❌ | ✅ | `jwtOrApiKey` + `adaptiveLimiter`. Wallet list in the body. No scope is declared for API keys on this route, and patients are not restricted to their own wallet |

### 3.4 Patient self-service

| Method and path | Public | Patient | Issuer | Admin | API key | Middleware and ownership rule |
|---|---|---|---|---|---|---|
| `POST /v1/patient/register` | ❌ | ✅ | ✅ | ❌ | ❌ | `authMiddleware`. Registers **the caller's own** wallet on-chain (`req.user.publicKey`); the transaction is signed by the backend admin key |
| `GET /v1/patient/consent/:wallet` | ❌ | 🔒 | 🔁 | ✅ | ❌ | `adminAuthMiddleware`, `requireWalletAccess('wallet')`. Same rule as `GET /v1/vaccination/:wallet` |
| `POST /v1/patient/consent` | ❌ | ✅ | ✅ | ❌ | ❌ | `authMiddleware`. Records consent for the caller's own wallet only (no wallet in the body) |
| `DELETE /v1/patient/consent` | ❌ | ✅ | ✅ | ❌ | ❌ | `authMiddleware`. Revokes the caller's own consent. Does not remove records already issued on-chain |

### 3.5 Issuer onboarding

| Method and path | Public | Patient | Issuer | Admin | API key | Middleware and ownership rule |
|---|---|---|---|---|---|---|
| `POST /v1/onboarding/apply` | ❌ | ✅ | ✅ | ❌ | ❌ | `onboardingLimiter`, `applyLimiter`, `authMiddleware`. Any authenticated patient or issuer can apply |
| `GET /v1/onboarding/applications` | ❌ | ❌ | ✅* | ❌ | ❌ | `authMiddleware`, `adminOnly` (**local copy in `routes/onboarding.js`**). *See discrepancies: the local `adminOnly` tests for role `issuer`, not `admin` |
| `POST /v1/onboarding/applications/:id/review` | ❌ | ❌ | ✅* | ❌ | ❌ | `reviewLimiter`, `authMiddleware`, `adminOnly` (same local copy), schema validation, then `requireMultiSig('onboarding_review')` |

### 3.6 Admin

Every route below uses `adminAuthMiddleware` + `adminOnly`: **admin role only**, `403` for patients and issuers, `401` without a valid token.

| Method and path | Purpose / notes |
|---|---|
| `POST /v1/admin/issuers` | Authorize an issuer on-chain (idempotent: returns `already_authorized` without resubmitting) |
| `DELETE /v1/admin/issuers/:wallet` | Revoke an issuer on-chain |
| `GET /v1/admin/issuers` | List authorized issuers |
| `GET /v1/admin/audit` | Read the audit log |
| `POST /v1/admin/api-keys` | Create a verifier API key (the raw key is shown once) |
| `GET /v1/admin/api-keys` | List keys (hashes are never returned) |
| `POST /v1/admin/api-keys/:id/rotate` | Rotate a key |
| `PATCH /v1/admin/api-keys/:id/scopes` | Change a key's scopes |
| `DELETE /v1/admin/api-keys/:id` | Revoke a key |
| `POST /v1/admin/jwt/rotate` | Rotate the JWT signing key ([jwt-key-rotation.md](jwt-key-rotation.md)) |
| `POST /v1/admin/multisig/approve` | Approve a pending multisig proposal ([admin-multisig.md](admin-multisig.md)) |
| `GET /v1/admin/multisig/proposals/:id` | Read a proposal |
| `GET /v1/admin/retention/policies` | Read retention policies ([privacy-policy.md](privacy-policy.md)) |
| `POST /v1/admin/retention/purge` | Run a retention purge |

### 3.7 Analytics

| Method and path | Public | Patient | Issuer | Admin | API key | Middleware and notes |
|---|---|---|---|---|---|---|
| `GET /v1/analytics/:resource` | ❌ | ✅ | ✅ | ❌ | ❌ | `authMiddleware`. Only the allow-listed resources (`rates`, `issuers`, `anomalies`) are proxied to the internal analytics service; anything else is `403`. See discrepancies about who is intended to call this |

## 4. Error semantics

| Status | Meaning in this API |
|---|---|
| `401` | No/invalid/expired token or API key, a required claim is missing, `sub` ≠ `wallet`, **or the role is not accepted by that middleware** (for example an `admin` token on an `authMiddleware` route) |
| `403` | Authenticated, but not allowed: wrong role for an `adminOnly`/`issuerMiddleware` route, another patient's wallet, issuer no longer authorized on-chain, or insufficient API-key scope |
| `429` | A rate limiter rejected the request (limits are per trusted client, per JWT user or per API key as noted in [PUBLIC_VERIFY_ENDPOINT.md](../backend/PUBLIC_VERIFY_ENDPOINT.md)) |
| `502` | The on-chain issuer re-check could not be performed (`requireWalletAccess`); access is denied rather than assumed |

## 5. Test coverage

| Behaviour | Tests (`backend/tests/`) |
|---|---|
| Required claims, `sub`/`wallet` binding, role pinning, key rotation | `auth-claims.test.js`, `middleware-auth.test.js`, `sep10.test.js`, `auth-sep10-integration.test.js` |
| Issuer role and on-chain re-check | `middleware-issuer.test.js`, `issuer-verification.test.js` |
| Admin issuer management | `admin-issuers.test.js` |
| Verifier API keys and scopes | `verifier-api-key.test.js` |
| Public and authenticated verification, patient ownership | `verify-public.test.js`, `verify-integration.test.js`, `integration.test.js` |
| Patient registration | `patient-register.test.js` |
| Analytics proxy | `analytics-proxy.test.js` |
| Every route appears in the inventory | `route-inventory.test.js` |

When you add or change a route, update this table and [api-routes.md](api-routes.md) together.

## 6. Known discrepancies

These were found while verifying the matrix. They are documented, not changed, in this PR; each deserves its own fix.

1. **Onboarding `adminOnly` checks the wrong role.** `routes/onboarding.js` defines a local `adminOnly` that requires `role === 'issuer'`, while its comment and the route docs say "Admin only". Because `authMiddleware` also rejects admin tokens, admins cannot call these routes and any authorized issuer can list applications and (subject to multisig) review them.
2. **`requireAdmin` in `middleware/auth.js` is unused and references `getVerificationKeys` without importing it** (the module uses `jwtKeys.getVerificationKeys()`). Do not use it until it is fixed. `verifyBearer` also assigns an undeclared `lastErr`, which would throw in strict mode if a key fails verification.
3. **`issuerMiddleware` does not call `next()` after a successful on-chain check** (`middleware/issuer.js`). Verify the issue and revoke routes end to end before relying on this matrix for them.
4. **`POST /v1/vaccination/batch-verify` and `POST /v1/verify/batch` have no ownership restriction** for patient tokens, unlike `GET /v1/verify/:wallet`. Since on-chain data is public ([public-verification-privacy.md](public-verification-privacy.md)) this is consistent with the data's classification but inconsistent with the single-wallet endpoint.
5. **`GET /v1/analytics/:resource` comment says "admin or issuer"**, but `authMiddleware` accepts `patient` and `issuer` and rejects `admin`.
6. **`GET /admin/jobs/status` is registered in `app.js` without authentication** (and is not versioned). Restrict it at the reverse proxy or add `adminAuthMiddleware` + `adminOnly`.
7. **`backend/src/middleware/multiSig.js` contains a stray `=======` line** after the rotation-policy constants, which is a syntax error if the module is loaded as written.
