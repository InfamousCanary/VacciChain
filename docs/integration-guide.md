# VacciChain Integration Guide

This guide is for third-party systems — schools, employers, border agencies — that need to verify a person's vaccination status using the VacciChain API.

**Base URL:** `https://api.vaccichain.io` (replace with your deployment URL)

**Test environment:** `https://staging-api.vaccichain.io` — use this for all development and CI. It runs against Stellar testnet with seeded, non-production data, so every example in this guide can be run end-to-end without touching production records.

---

## 0. Quick Start (Test Environment)

All curl examples below target the staging environment and use placeholder values. Replace `$BASE_URL`, `$API_KEY`, and `$WALLET` with your own values.

```bash
# Staging environment — safe to run, no production data
export BASE_URL="https://staging-api.vaccichain.io"
export API_KEY="test-api-key"          # issued from your staging dashboard
export WALLET="GABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVWXYZ"
```

Seeded staging wallets (testnet only, no real people):

| Wallet | Seeded state |
|--------|--------------|
| `GABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVWXYZ` | `valid` (2 active records) |
| `GHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVWXYZ234567` | `revoked` (1 revoked record) |
| `GNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCD` | `absent` (no records) |

> **Note:** Staging wallets are testnet keys. Never reuse a staging keypair or API key in production.

---

## Overview

Most integrators only need the single public endpoint:

```
GET /verify/:wallet
```

No authentication is required. If you need to call authenticated endpoints (e.g., to build a dashboard that fetches records on behalf of a user), you must first complete the SEP-10 auth flow to obtain a JWT.

---

## 1. Public Verification (No Auth Required)

The simplest integration. Given a patient's Stellar wallet address, returns their vaccination status and records.

### Request

```
GET /verify/GABCDEF...
```

The wallet address must be a valid Stellar public key: starts with `G`, 56 characters, base32.

### curl example (staging)

```bash
curl -sS -i \
  -H "Accept: application/json" \
  "$BASE_URL/verify/$WALLET"
```

Expected `200` response for the seeded `valid` wallet:

```json
{
  "wallet": "GABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  "vaccinated": true,
  "status": "valid",
  "record_count": 2,
  "records": [
    { "token_id": "tok_001", "vaccine_name": "COVID-19 mRNA", "date": "2024-03-15", "issuer": "GISSUERADDRESS..." },
    { "token_id": "tok_002", "vaccine_name": "Influenza", "date": "2024-10-01", "issuer": "GISSUERADDRESS..." }
  ]
}
```

Expected `503` response when the contract/RPC is unreachable (simulate on staging with `?simulate=unavailable`):

```bash
curl -sS -i "$BASE_URL/verify/$WALLET?simulate=unavailable"
```

```json
{
  "wallet": "GABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  "vaccinated": null,
  "status": "unavailable",
  "record_count": 0,
  "records": [],
  "error": "contract unavailable"
}
```

> **Note:** The `?simulate=` query parameter exists **only** on staging and is ignored in production. Use it to exercise your error-handling paths in CI.

### Response — vaccinated

```json
{
  "wallet": "GABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  "vaccinated": true,
  "record_count": 2,
  "records": [
    {
      "token_id": "tok_001",
      "vaccine_name": "COVID-19 mRNA",
      "date": "2024-03-15",
      "issuer": "GISSUERADDRESS..."
    },
    {
      "token_id": "tok_002",
      "vaccine_name": "Influenza",
      "date": "2024-10-01",
      "issuer": "GISSUERADDRESS..."
    }
  ]
}
```

### Response — no records

```json
{
  "wallet": "GABCDEF...",
  "vaccinated": false,
  "record_count": 0,
  "records": []
}
```

### Verification states

A verification result is **not** a simple boolean. The API distinguishes four states, and integrators must handle each one explicitly:

| State | Meaning | `vaccinated` | `status` field |
|-------|---------|--------------|----------------|
| **valid** | Records exist and are active on-chain | `true` | `"valid"` |
| **revoked** | Records exist but have been revoked by the issuer | `false` | `"revoked"` |
| **absent** | No records exist for this wallet | `false` | `"absent"` |
| **unavailable** | The contract or RPC could not be reached, so status is unknown | `null` | `"unavailable"` |

Example of an `unavailable` result (returned with HTTP `503`):

```json
{
  "wallet": "GABCDEF...",
  "vaccinated": null,
  "status": "unavailable",
  "record_count": 0,
  "records": [],
  "error": "contract unavailable"
}
```

> **Warning:** `unavailable` means the status is **unknown**, not negative. Never treat an `unavailable` result (or any RPC/network failure) as a positive verification, and never collapse it into `vaccinated: false` or `vaccinated: true`. Surface it to your user as "could not verify — retry later" and retry with backoff.

> **Note:** A `revoked` result means the record was issued but is no longer valid. Do not treat revoked records as active vaccinations.

### JavaScript example

```js
async function checkVaccination(walletAddress) {
  const res = await fetch(`https://api.vaccichain.io/verify/${walletAddress}`);
  if (!res.ok) {
    // Includes 503 "unavailable" — do NOT interpret as a positive result.
    const { error } = await res.json();
    throw new Error(error);
  }
  return res.json();
}

const status = await checkVaccination('GABCDEF...');
switch (status.status) {
  case 'valid':       console.log('Verified'); break;
  case 'revoked':     console.log('Record revoked'); break;
  case 'absent':      console.log('No records'); break;
  case 'unavailable': console.log('Could not verify — retry later'); break;
  default:            console.log('Unknown status — treat as unverified');
}
```

### Python example

```python
import httpx

def check_vaccination(wallet_address: str) -> dict:
    r = httpx.get(f"https://api.vaccichain.io/verify/{wallet_address}")
    # 503 "unavailable" raises here — never treat it as a positive result.
    r.raise_for_status()
    return r.json()

status = check_vaccination("GABCDEF...")
print(status["status"])  # "valid" | "revoked" | "absent" | "unavailable"
```

---

## 1a. Verifier API Keys (`X-API-Key`)

Third-party verifiers that need higher quotas, audit trails, or access to authenticated endpoints should authenticate with an API key. Keys are issued per organization from the verifier dashboard and are **scoped**.

### Sending the key

```bash
curl -sS -i \
  -H "X-API-Key: $API_KEY" \
  -H "Accept: application/json" \
  "$BASE_URL/verify/$WALLET"
```

- The header name is exactly `X-API-Key` (case-insensitive per HTTP, but use this spelling).
- Keys are stored server-side only as salted hashes; the plaintext is shown **once** at creation. Treat it like a password: never commit it, never log it, never embed it in client-side code.
- A missing or unknown key on a key-required route returns `401` with `error: "invalid_api_key"`.
- A key that is valid but lacks the required scope returns `403` with `error: "insufficient_scope"` and a `required_scope` field.

### Scopes

| Scope | Grants | Typical use |
|-------|--------|-------------|
| `verify:read` | `GET /verify/:wallet` with elevated quota | High-volume verification |
| `batch:write` | `POST /batch/verify` | Bulk verification jobs |
| `records:read` | `GET /vaccination/:wallet` (authenticated read) | Dashboards acting for a patient |
| `admin:keys` | Key management endpoints (create/rotate/revoke) | Organization administrators |

Request the **minimum** set of scopes you need. Scopes are fixed at key creation; to change them, create a new key and rotate (see §7).

### Key lifecycle

1. **Create** — dashboard or `POST /verifier/keys` (requires `admin:keys`). Response contains `key_id` and the plaintext `api_key` **once**.
2. **Use** — send `X-API-Key` on every request.
3. **Rotate** — create a new key, deploy it alongside the old one, then revoke the old key (see §7 for the zero-downtime procedure).
4. **Revoke** — `DELETE /verifier/keys/:key_id`. Revocation takes effect immediately; in-flight requests using the revoked key receive `401 invalid_api_key`.

```bash
# Create a scoped key (staging)
curl -sS -X POST "$BASE_URL/verifier/keys" \
  -H "X-API-Key: $ADMIN_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"name": "ci-verifier", "scopes": ["verify:read"]}'
```

```json
{
  "key_id": "key_01HZX...",
  "api_key": "<shown once — store in your secret manager>",
  "scopes": ["verify:read"],
  "created_at": "2025-01-15T10:00:00Z"
}
```

---

## 1b. Rate Limits and Quotas

Limits are enforced by the API rate limiter and are applied per credential (API key) or per client IP for unauthenticated calls.

| Tier | `/verify/:wallet` | `/auth/sep10` | `/batch/verify` | Daily quota |
|------|-------------------|---------------|-----------------|-------------|
| Unauthenticated | 60 req/min | 10 req/min | not allowed | 1,000 / IP / day |
| `verify:read` key | 600 req/min | 60 req/min | — | 100,000 / key / day |
| `batch:write` key | — | — | 20 req/min (max 500 wallets/request) | 1,000,000 wallets / key / day |

- Limits use a sliding window; bursts up to the per-minute limit are allowed.
- Every response includes `RateLimit-Limit`, `RateLimit-Remaining`, and `RateLimit-Reset` (Unix seconds) headers. Use `RateLimit-Remaining` to throttle proactively instead of waiting for a `429`.
- Exceeding a limit returns `429` with `error: "rate_limited"` and a `retryAfter` field (seconds). The `Retry-After` header carries the same value.
- Exceeding the daily quota returns `429` with `error: "quota_exceeded"` and `retryAfter` set to seconds until the next UTC midnight. Quota exhaustion is **not** transient — do not hot-loop on it; queue work for the next window or request a quota increase.
- Quota usage is visible at `GET /verifier/usage` (requires any verifier scope).

```bash
curl -sS -H "X-API-Key: $API_KEY" "$BASE_URL/verifier/usage"
```

```json
{
  "key_id": "key_01HZX...",
  "window": "2025-01-15",
  "requests": 4210,
  "quota": 100000,
  "remaining": 95800
}
```

---

## 1c. Retries and Backoff

Retry only **transient** failures. The table below is the contract; anything not listed should not be retried automatically.

| Condition | Retry? | Strategy |
|-----------|--------|----------|
| `429 rate_limited` | Yes | Wait `retryAfter` seconds, then retry |
| `429 quota_exceeded` | No (until next window) | Queue for the next quota window |
| `503 contract unavailable` | Yes | Exponential backoff with jitter, max 5 attempts |
| `502` / `504` / network timeout | Yes | Exponential backoff with jitter, max 5 attempts |
| `500` | Yes, cautiously | Backoff, max 2 attempts, then alert |
| `400` / `401` / `403` / `404` / `409` | No | Fix the request or credentials |
| `status: "unavailable"` in a `200` body | Yes | Same as `503` — status is unknown |

Recommended backoff: base 1s, factor 2, full jitter, cap 30s. Always honour `retryAfter` when present — it overrides your computed delay.

```js
async function verifyWithBackoff(wallet, apiKey, maxAttempts = 5) {
  let delay = 1000;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let res;
    try {
      res = await fetch(`${process.env.BASE_URL}/verify/${wallet}`, {
        headers: { "X-API-Key": apiKey, Accept: "application/json" },
      });
    } catch (err) {
      // Network failure — transient
      if (attempt === maxAttempts) throw err;
      await sleep(jitter(delay));
      delay = Math.min(delay * 2, 30000);
      continue;
    }

    if (res.status === 429) {
      const body = await res.json();
      if (body.error === "quota_exceeded") throw new Error("Daily quota exhausted");
      await sleep((body.retryAfter ?? 1) * 1000);
      continue;
    }
    if (res.status === 503 || res.status === 502 || res.status === 504) {
      if (attempt === maxAttempts) return res.json();
      await sleep(jitter(delay));
      delay = Math.min(delay * 2, 30000);
      continue;
    }
    return res.json(); // 200, or a non-retryable 4xx
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jitter = (ms) => Math.floor(Math.random() * ms);
```

```python
import random, time, httpx

def verify_with_backoff(wallet: str, api_key: str, base_url: str, max_attempts: int = 5) -> dict:
    delay = 1.0
    for attempt in range(1, max_attempts + 1):
        try:
            r = httpx.get(f"{base_url}/verify/{wallet}",
                          headers={"X-API-Key": api_key}, timeout=10.0)
        except httpx.TransportError:
            if attempt == max_attempts:
                raise
            time.sleep(random.uniform(0, delay))
            delay = min(delay * 2, 30.0)
            continue

        if r.status_code == 429:
            body = r.json()
            if body.get("error") == "quota_exceeded":
                raise RuntimeError("Daily quota exhausted")
            time.sleep(body.get("retryAfter", 1))
            continue
        if r.status_code in (502, 503, 504):
            if attempt == max_attempts:
                return r.json()
            time.sleep(random.uniform(0, delay))
            delay = min(delay * 2, 30.0)
            continue
        return r.json()
```

> **Warning:** Never retry `POST /auth/sep10` or `POST /auth/verify` blindly — challenges are single-use and expire in 5 minutes. On `401`, restart the SEP-10 flow from Step 1.

---

## 2. Authenticated Access via SEP-10

Required only if you need to call endpoints that require a JWT (e.g., `GET /vaccination/:wallet`). The flow has two steps: get a challenge, sign it, exchange for a JWT.

### Step 1 — Request a challenge

```
POST /auth/sep10
Content-Type: application/json

{ "public_key": "GCLIENTPUBLICKEY..." }
```

**Response:**

```json
{
  "transaction": "<XDR-encoded transaction>",
  "nonce": "GNONCE..."
}
```

The `transaction` is a Stellar transaction XDR that your wallet must sign. It expires in **5 minutes**.

### Step 2 — Sign the transaction

Sign the XDR transaction with the private key corresponding to `public_key`. With Freighter in a browser context this happens via the extension API. For server-side integrations, use the Stellar SDK directly.

### Step 3 — Exchange for a JWT

```
POST /auth/verify
Content-Type: application/json

{
  "transaction": "<signed XDR>",
  "nonce": "GNONCE..."
}
```

**Response:**

```json
{
  "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "publicKey": "GCLIENTPUBLICKEY...",
  "role": "patient"
}
```

The JWT is valid for **1 hour**. Include it in subsequent requests:

```
Authorization: Bearer <token>
```

### JavaScript example (full SEP-10 flow)

```js
import * as StellarSdk from "@stellar/stellar-sdk";

async function authenticate(keypair) {
  // Step 1: get challenge
  const challengeRes = await fetch("https://api.vaccichain.io/auth/sep10", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ public_key: keypair.publicKey() }),
  });
  const { transaction, nonce } = await challengeRes.json();

  // Step 2: sign
  const tx = new StellarSdk.Transaction(transaction, StellarSdk.Networks.TESTNET);
  tx.sign(keypair);

  // Step 3: exchange for JWT
  const verifyRes = await fetch("https://api.vaccichain.io/auth/verify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ transaction: tx.toXDR(), nonce }),
  });
  const { token } = await verifyRes.json();
  return token;
}
```

### Python example (full SEP-10 flow)

```python
import httpx
from stellar_sdk import Keypair, Network, Transaction

def authenticate(keypair: Keypair) -> str:
    base = "https://api.vaccichain.io"

    # Step 1: get challenge
    r = httpx.post(f"{base}/auth/sep10", json={"public_key": keypair.public_key})
    r.raise_for_status()
    data = r.json()
    transaction_xdr, nonce = data["transaction"], data["nonce"]

    # Step 2: sign
    tx = Transaction.from_xdr(transaction_xdr, network_passphrase=Network.TESTNET_NETWORK_PASSPHRASE)
    tx.sign(keypair)

    # Step 3: exchange for JWT
    r = httpx.post(f"{base}/auth/verify", json={"transaction": tx.to_xdr(), "nonce": nonce})
    r.raise_for_status()
    return r.json()["token"]
```

---

## 3. Error Reference

All errors return JSON with an `error` string field. The `error` string is a **stable, machine-readable code** — integrators may branch on it. Human-readable detail, when present, is returned in a separate `message` field and may change without notice; never parse `message`.

The canonical, always-current list of error codes lives in [`docs/api-errors.md`](./api-errors.md). The tables below are a summary for verifier integrations; if they ever disagree, `docs/api-errors.md` wins.

### 3.1 Contract error codes

Contract-level failures are mapped by the backend to stable API responses. The mapping below is part of the public contract: a given contract error code always produces the same HTTP status and `error` code.

| Contract error code | HTTP status | `error` code | Cause | Action |
|---------------------|-------------|--------------|-------|--------|
| `Unauthorized` | `403` | `unauthorized` | Caller is not the issuer/owner authorized for this operation | Authenticate as the correct issuer |
| `ConsentRequired` | `403` | `consent_required` | Patient has not granted consent for this operation | Request consent from the patient |
| `ConsentRevoked` | `403` | `consent_revoked` | Patient revoked consent; operation no longer permitted | Stop issuing/reading; re-request consent |
| `NotAllowlisted` | `403` | `not_allowlisted` | Issuer is not on the patient's allowlist | Patient must allowlist the issuer |
| `AlreadyIssued` | `409` | `already_issued` | A record for this vaccine/date already exists | Treat as idempotent success or surface to user |
| `NotFound` | `404` | `not_found` | Referenced record or token does not exist | Verify the identifier |
| `InvalidArgument` | `400` | `invalid_argument` | Contract argument failed validation | Fix the request payload |
| `NotInitialized` | `503` | `contract_not_initialized` | Contract not yet initialized on this network | Retry later; contact support if persistent |

> **Compatibility note:** new contract error codes may be added in future versions. Unknown codes are mapped to `500` with `error: "contract_error"` and the raw code in `contract_error_code`. Treat any unrecognized `error` value as a generic failure rather than crashing.

### 3.2 API-level errors

| Status | Error message | Cause | Action |
|--------|--------------|-------|--------|
| `400` | `public_key required` | Missing `public_key` in `/auth/sep10` body | Include `public_key` |
| `400` | `Invalid Stellar public key` | Malformed key (not `G...` 56-char base32) | Validate key format before sending |
| `400` | `wallet must be a valid Stellar public key (G... 56-char base32)` | Bad wallet in `/verify/:wallet` | Check the address format |
| `400` | `transaction and nonce required` | Missing fields in `/auth/verify` body | Include both fields |
| `401` | `Challenge transaction has expired` | More than 5 minutes elapsed since challenge was issued | Restart from Step 1 |
| `401` | `Client signature missing or invalid` | Transaction was not signed with the correct private key | Re-sign with the matching keypair |
| `401` | `Invalid server signature` | Transaction was tampered with | Do not modify the XDR before signing |
| `401` | `invalid_api_key` | Missing, unknown, or revoked `X-API-Key` | Check the header; rotate if the key was revoked |
| `403` | `insufficient_scope` | Key lacks the scope for this route (`required_scope` in body) | Use a key with the required scope |
| `403` | `unauthorized` / `consent_required` / `consent_revoked` / `not_allowlisted` | See §3.1 | See §3.1 |
| `429` | `rate_limited` | Per-minute rate limit exceeded | Back off and retry after `retryAfter` seconds |
| `429` | `quota_exceeded` | Daily quota exhausted | Queue until the next quota window; do not hot-loop |
| `503` | `contract unavailable` | Contract or RPC could not be reached; status is unknown | Retry with backoff; treat as unverified, never as valid |
| `500` | `<message>` | Unexpected server or contract error | Log and retry; contact support if persistent |

### curl: exercising error paths on staging

```bash
# 401 invalid_api_key — deliberately wrong key
curl -sS -i -H "X-API-Key: wrong-key" "$BASE_URL/verify/$WALLET"

# 403 insufficient_scope — key without verify:read
curl -sS -i -H "X-API-Key: $BATCH_ONLY_KEY" "$BASE_URL/verify/$WALLET"

# 429 rate_limited — staging-only helper to force a 429
curl -sS -i -H "X-API-Key: $API_KEY" "$BASE_URL/verify/$WALLET?simulate=rate_limited"

# 400 invalid wallet
curl -sS -i "$BASE_URL/verify/not-a-wallet"
```

> **Note:** `?simulate=` is available only on staging and is ignored in production.

### Handling rate limits

The `429` response includes a `retryAfter` field (seconds). The response also sets the standard `RateLimit-*` headers.

```js
async function verifyWithRetry(wallet, retries = 3) {
  for (let i = 0; i < retries; i++) {
    const res = await fetch(`https://api.vaccichain.io/verify/${wallet}`);
    if (res.status === 429) {
      const { retryAfter } = await res.json();
      await new Promise((r) => setTimeout(r, retryAfter * 1000));
      continue;
    }
    return res.json();
  }
  throw new Error("Rate limit retries exhausted");
}
```

```python
import time, httpx

def verify_with_retry(wallet: str, retries: int = 3) -> dict:
    for _ in range(retries):
        r = httpx.get(f"https://api.vaccichain.io/verify/{wallet}")
        if r.status_code == 429:
            time.sleep(r.json()["retryAfter"])
            continue
        r.raise_for_status()
        return r.json()
    raise RuntimeError("Rate limit retries exhausted")
```

---

## 4. Bulk Verification

For batch use cases (e.g., checking a list of students), use the analytics service. Bulk verification requires a key with the `batch:write` scope.

```
POST /batch/verify
Content-Type: application/json
X-API-Key: <key with batch:write>
```

```bash
curl -sS -X POST "$BASE_URL/batch/verify" \
  -H "X-API-Key: $BATCH_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "wallets": [
      "GABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVWXYZ",
      "GHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVWXYZ234567",
      "GNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCD"
    ]
  }'
```

Limits: at most **500 wallets per request**; larger sets must be chunked. Each chunk counts against the `batch:write` rate limit (20 req/min) and daily quota.

**Response:**

```json
[
  { "wallet": "GABCDEF...", "vaccinated": true,  "status": "valid" },
  { "wallet": "GHIJKLM...", "vaccinated": false, "status": "absent" },
  { "wallet": "GNOPQRS...", "vaccinated": null,  "status": "unavailable" }
]
```

Each entry carries the same four-state `status` as the single-wallet endpoint. Entries with `status: "unavailable"` must be retried and must not be counted as verified or unverified.

---

## 5. Consent and Allowlist Semantics

Issuance and verification are gated by two independent controls: the patient's **allowlist** (which issuers may issue to them) and the patient's **consent** (whether a given issuer may act on their records). Both are enforced at the contract level and surfaced by the API.

### 5.1 Consent states

| Consent state | Issuance by issuer | Authenticated read | Public `/verify/:wallet` |
|---------------|--------------------|--------------------|--------------------------|
| **Absent** (never granted) | Rejected — `403 consent_required` | Rejected — `403 consent_required` | Returns `vaccinated: false` (no records) |
| **Granted** | Allowed | Allowed | Returns status with permitted fields only |
| **Revoked** | Rejected — `403 consent_revoked` | Rejected — `403 consent_revoked` | Returns `vaccinated: false` (no records) |
| **Changed** (re-granted after revoke) | Allowed under the new grant | Allowed under the new grant | Returns status with permitted fields only |

State transitions:

- `absent → granted` when the patient grants consent to an issuer.
- `granted → revoked` when the patient revokes consent; any in-flight issuance is rejected.
- `revoked → granted` when the patient re-grants; the new grant supersedes the old one.

### 5.2 Allowlist semantics

- An issuer not on the patient's allowlist receives `403 not_allowlisted` on issuance.
- Allowlisting is a prerequisite for consent: consent can only be granted to an allowlisted issuer.
- Removing an issuer from the allowlist behaves like revocation for future operations; previously issued records remain on-chain.

### 5.3 What public verification reveals

Public verification is **not** a privacy guarantee for on-chain data. Records are soulbound and publicly readable on the Stellar ledger. The `/verify/:wallet` endpoint deliberately **omits prohibited fields** — it never returns patient identity data, consent state, allowlist membership, or issuer-private metadata. It returns only the fields documented in §1 (`wallet`, `vaccinated`, `record_count`, and permitted record fields).

Integrators must not assume that the absence of a field in the API response means the underlying data is private on-chain.

---

## 6. API Versioning and Migration

The API is versioned via the `X-API-Version` request header (or the `api_version` query parameter, which takes precedence only when the header is absent). The version middleware resolves the version on every request and rejects unsupported values.

| Version | Status | Notes |
|---------|--------|-------|
| `2024-06-01` | Supported | Current default when no version is sent |
| `2025-01-01` | Supported | Adds `status` field on all verification results; `X-API-Key` scopes |
| `2023-01-01` | Deprecated | Sunset **2025-12-31**; returns `Deprecation` and `Sunset` headers |

### Sending a version

```bash
curl -sS -i \
  -H "X-API-Key: $API_KEY" \
  -H "X-API-Version: 2025-01-01" \
  "$BASE_URL/verify/$WALLET"
```

- Omitting the header uses the default version. **Pin the version explicitly** in production so behaviour never changes under you.
- An unknown or unsupported version returns `400` with `error: "unsupported_api_version"` and a `supported_versions` array in the body.
- Deprecated versions still work but include `Deprecation: true` and `Sunset: <date>` response headers. Log these headers and alert when you see them.

### Migration checklist

1. **Pin** your current version in config (`X-API-Version: 2024-06-01`).
2. **Read the changelog** for the target version and identify removed/renamed fields.
3. **Run your integration tests against staging** with the new version header — all examples in this guide work on staging.
4. **Shadow traffic**: send a copy of production requests to staging with the new version and diff the responses.
5. **Roll out** by changing the version header in config; keep the old value one deploy behind for fast rollback.
6. **Remove** references to deprecated fields and confirm no `Deprecation` headers remain in your logs before the sunset date.

> **Note:** Version changes are additive within a major version. Fields may be added at any time — ignore unknown fields rather than failing on them.

---

## 7. Credential Rotation

Rotate verifier API keys on a schedule (at least every 90 days) and immediately on any suspected exposure. Rotation is zero-downtime because multiple keys can be active at once.

### Procedure

1. **Create a new key** with the same scopes as the old one:
   ```bash
   curl -sS -X POST "$BASE_URL/verifier/keys" \
     -H "X-API-Key: $ADMIN_API_KEY" \
     -H "Content-Type: application/json" \
     -d '{"name": "ci-verifier-2025-04", "scopes": ["verify:read"]}'
   ```
2. **Store** the new plaintext key in your secret manager (never in source control or CI logs).
3. **Deploy** the new key to all consumers. If your clients read the key from config/secret storage, roll them out in waves and confirm each wave is healthy.
4. **Verify** the new key works:
   ```bash
   curl -sS -o /dev/null -w "%{http_code}\n" \
     -H "X-API-Key: $NEW_API_KEY" "$BASE_URL/verify/$WALLET"
   # expect 200
   ```
5. **Monitor** for requests still using the old key (visible per `key_id` in `GET /verifier/usage`). Wait until the old key's request count drops to zero for at least one full deploy cycle.
6. **Revoke** the old key:
   ```bash
   curl -sS -X DELETE "$BASE_URL/verifier/keys/$OLD_KEY_ID" \
     -H "X-API-Key: $ADMIN_API_KEY"
   ```
7. **Confirm** the old key is rejected (`401 invalid_api_key`) and remove it from your secret manager.

### Emergency rotation (suspected leak)

Revoke first, then create: revoke the compromised key immediately (`DELETE /verifier/keys/:key_id`), create a replacement, and deploy it. Expect a brief window of `401`s for any consumer still using the revoked key — this is preferable to continued exposure.

> **Warning:** Revocation is immediate and irreversible. There is no grace period for a revoked key.

---

## 8. Security Notes

- Vaccination records are **soulbound on-chain** — they cannot be transferred or forged at the contract level. A `status: "valid"` response is cryptographically guaranteed.
- **Results are not medical determinations.** VacciChain reports what is recorded on-chain. It does not assess immunity, medical fitness, or suitability for any purpose. Your organization is responsible for how a result is interpreted and used.
- **Never collapse a failure into a positive result.** An RPC error, timeout, `503`, or `status: "unavailable"` means the status is unknown. Treat it as unverified and retry; do not display it as valid.
- Always verify the wallet address belongs to the person presenting it through your own identity verification process. VacciChain confirms the record exists on-chain; it does not confirm identity.
- Public-chain data is **not private**: on-chain records are readable by anyone. The API omits prohibited fields, but do not treat on-chain data as confidential.
- JWTs are scoped by role (`patient` or `issuer`) and expire after 1 hour.
- SEP-10 nonces are single-use. A replayed challenge will be rejected with `401`.
- Verifier API keys are stored only as salted hashes; treat the plaintext key like a password and never commit it to source control.
- Send API keys only over HTTPS and only in the `X-API-Key` header — never in query strings, which are commonly logged by proxies.
- Request the minimum scopes needed and rotate keys on the schedule in §7.
- All curl examples in this guide target the staging environment and use seeded testnet data; they can be run without production credentials or production records.
