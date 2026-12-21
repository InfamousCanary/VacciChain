# SEP-10 Authentication

VacciChain uses [SEP-10](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0010.md) (Stellar Web Authentication) to prove wallet ownership without ever transmitting a private key. The result is a short-lived JWT that gates all protected API endpoints.

---

## Why SEP-10?

Traditional username/password or OAuth flows require a central identity store. SEP-10 replaces that with a cryptographic challenge-response: the server issues a Stellar transaction that only the wallet owner can sign. Because the transaction is structurally invalid (sequence number 0), it can never be submitted to the network — it exists solely as a signing vehicle.

This gives VacciChain:

- **No password database** — identity is the wallet keypair.
- **Replay protection** — each challenge is single-use and expires in 5 minutes.
- **Network binding** — the transaction is tied to a specific network passphrase, preventing cross-network replays.
- **Standard interoperability** — any SEP-10-compliant wallet (e.g. Freighter) can participate without custom integration.

---

## Flow

```
Client (Freighter)                Backend                    Stellar Network
      │                              │                              │
      │── POST /v1/auth/sep10 ──────►│                              │
      │   { public_key }             │  build challenge tx          │
      │                              │  sign with SEP10_SERVER_KEY  │
      │                              │  store nonce (5 min TTL)     │
      │◄── { transaction, nonce } ───│                              │
      │                              │                              │
      │  sign tx with wallet         │                              │
      │                              │                              │
      │── POST /v1/auth/verify ─────►│                              │
      │   { transaction, nonce }     │  consume nonce (single-use)  │
      │                              │  verify server signature     │
      │                              │  verify client signature     │
      │                              │  derive role from public key │
      │◄── { token, wallet, role } ──│                              │
      │                              │                              │
      │── GET /v1/vaccination/:w ───►│                              │
      │   Authorization: Bearer …    │  validate JWT                │
      │◄── vaccination records ──────│                              │
```

---

## Challenge Transaction Structure

The challenge built in [`backend/src/stellar/sep10.js`](../backend/src/stellar/sep10.js) follows SEP-10 v3.4.1:

| Field | Value |
|---|---|
| Source account | Server keypair (`SEP10_SERVER_KEY`) |
| Sequence number | `0` — structurally invalid, cannot be submitted |
| Time bounds | `[now, now + 300]` — 5-minute window |
| Operation 1 | `manage_data`, source = **client** public key, key = `"<HOME_DOMAIN> auth"`, value = 64-byte base64 nonce |
| Operation 2 | `manage_data`, source = **server** public key, key = `"web_auth_domain"`, value = `WEB_AUTH_DOMAIN` |
| Signed by | Server keypair |

The nonce is 48 cryptographically random bytes encoded as base64 (producing exactly 64 bytes), generated with `crypto.randomBytes(48)`.

---

## Replay Protection

Two independent layers prevent a captured challenge from being reused:

**Nonce store** ([`backend/src/stellar/nonceStore.js`](../backend/src/stellar/nonceStore.js))

- On challenge creation, the nonce is persisted with a 5-minute TTL.
- On verification, `consume()` performs an atomic read-and-delete (Redis `GETDEL` / in-memory compare-and-delete). Exactly one caller can ever win the race, so simultaneous verify requests for the same nonce result in a single success; every other attempt throws `"Invalid or already used nonce"`.
- Expiry is enforced by the store itself (Redis key TTL / in-memory expiry timestamp), not only by the background sweeper, so a nonce can never be accepted after its TTL even if the sweeper is delayed.
- A background interval purges expired in-memory entries every 60 seconds; Redis entries expire automatically.

**Store backend selection**

The backend is chosen with the `NONCE_STORE_BACKEND` environment variable:

| Value | Behaviour |
|---|---|
| `redis` (default in production) | Nonces live in Redis via `REDIS_URL`, shared by every instance. Required for multi-instance / horizontally scaled deployments. |
| `memory` | Process-local `Map`. Intended for local development and single-process tests only — challenges issued by one instance cannot be verified by another. |

**Fail-closed behaviour**

If the configured store is unavailable (Redis connection error, timeout, or misconfiguration), challenge creation and verification both fail with `503 Service Unavailable` and an explicit error code (`NONCE_STORE_UNAVAILABLE`). The server never falls back to in-memory storage, never treats a failed lookup as "nonce valid", and never issues a challenge it cannot later verify. Store errors are logged and counted in metrics so outages are visible.

**Transaction time bounds**

- The challenge transaction carries `timeBounds: [now, now+300]`.
- `verifyChallenge` checks the current time against these bounds and rejects expired transactions even if the nonce were somehow still present.

Both checks must pass. Either one alone is sufficient to block replay, but both are enforced for defence in depth.

---

## Verification Steps

`verifyChallenge` in [`backend/src/stellar/sep10.js`](../backend/src/stellar/sep10.js) performs these checks in order:

1. **Consume nonce** — fails fast if unknown, expired, or already used. If the nonce store is unreachable the request is rejected with `503` rather than being allowed through.
2. **Parse with network passphrase** — rejects transactions built for a different network.
3. **Sequence number is 0** — confirms the transaction was never submitted.
4. **Time bounds** — rejects expired challenges.
5. **Server signature** — confirms the challenge was issued by this server.
6. **Operation format** — first op must be `manage_data` with key `"<HOME_DOMAIN> auth"`.
7. **Client signature** — confirms the submitter controls the wallet in `op.source`.

The verified `clientPublicKey` is returned and used to mint the JWT.

---

## JWT Issuance

After successful verification ([`backend/src/routes/auth.js`](../backend/src/routes/auth.js)):

- Role is derived: `ADMIN_PUBLIC_KEY` → `admin`, otherwise `patient`. Issuers are promoted to the `issuer` role separately via the issuer middleware.
- JWT claims: `sub`, `wallet`, `role`, `iss` (HOME_DOMAIN), `iat`, `exp` (+1 hour).
- Signed with the current key from the rotating key store (`jwtKeys.js`). The `kid` header enables the auth middleware to try the matching key first during key rotation.
- A successful login is written to the append-only audit log.

Brute-force protection ([`backend/src/middleware/bruteForce.js`](../backend/src/middleware/bruteForce.js)) tracks failures per IP and per wallet; repeated failures trigger a lockout before verification is attempted.

---

## Rate Limiting

`POST /v1/auth/sep10` is protected by `sep10Limiter`: **10 requests per IP per minute** (configurable via `RATE_LIMIT_SEP10`). This limits the cost of generating challenges for arbitrary public keys.

---

## SEP-10 Server Key Custody

The SEP-10 signing key (`SEP10_SERVER_KEY`) is the keypair that signs every challenge transaction. It is the root of trust for the authentication flow: anyone holding it can mint challenges that wallets will sign, so its custody is treated as a production secret.

Full procedures — including emergency rotation, compromise response, and the exercise log — live in the [Key Custody and Emergency Rotation Runbook](./key-custody-runbook.md). The summary below is the authoritative quick reference for this key.

| Attribute | Value |
|---|---|
| **Owner** | Security Lead (accountable owner); day-to-day custody held by the on-call Platform Engineer |
| **Storage location** | Secret manager entry `vaccichain/prod/sep10-server-key` (non-production: `vaccichain/staging/sep10-server-key`). Injected into the backend at deploy time as `SEP10_SERVER_KEY`. Never committed to the repository, never placed in `.env` files on shared hosts, never pasted into tickets or chat. |
| **Rotation frequency** | Every 90 days, and immediately on any suspected exposure or when a custodian leaves the team. Rotation is a planned, non-emergency change with a 24-hour overlap window. |
| **Compromise response** | Follow the "SEP-10 key compromise" path in the [runbook](./key-custody-runbook.md): revoke the key in the secret manager, generate a replacement, redeploy, invalidate outstanding challenges (flush the nonce store), and force re-authentication by rotating the JWT signing key. |
| **Verification step** | After rotation, confirm `GET /v1/auth/sep10` returns a challenge whose server signature verifies against the **new** public key, and that a challenge signed by the retired key is rejected by `verifyChallenge`. Record the public key fingerprint (never the secret) in the rotation log. |

### Role separation

Key custody is deliberately split so that no single person or service can both authenticate a wallet and mint a session:

- **SEP-10 server key** — owned by the Security Lead; used only by the backend to sign challenges. It cannot mint JWTs.
- **JWT signing keys** — managed by the rotating key store (`jwtKeys.js`) and owned by the Platform team; used only to sign and verify session tokens. They cannot issue SEP-10 challenges.
- **Issuer keys** — held by the issuing organisation's operations team; used only to sign vaccination records on-chain. They are never loaded by the API process.
- **Admin keys** — held by individual administrators in their own wallets; used only to sign SEP-10 challenges as a client. They are never stored server-side.

A custodian of one key must not hold another. Access grants in the secret manager are reviewed quarterly, and the review is recorded in the runbook's access log.

---

## Relevant Source Files

| File | Purpose |
|---|---|
| `backend/src/stellar/sep10.js` | `buildChallenge` and `verifyChallenge` — core SEP-10 logic |
| `docs/key-custody-runbook.md` | Key custody, rotation, and emergency runbooks for all keys |
| `backend/src/stellar/nonceStore.js` | Nonce store (Redis or in-memory) with TTL, atomic single-use enforcement, and fail-closed error handling |
| `backend/src/routes/auth.js` | `POST /v1/auth/sep10` and `POST /v1/auth/verify` route handlers |
| `backend/src/middleware/auth.js` | JWT validation middleware used on protected routes |
| `frontend/src/hooks/useFreighter.js` | Client-side wallet connect and SEP-10 signing flow |
