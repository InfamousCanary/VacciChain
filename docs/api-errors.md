# API error responses

Every error from the backend uses one shape (`backend/src/errors.js`):

```json
{
  "error": "Invalid or expired token",
  "code": "TOKEN_INVALID",
  "requestId": "b6f1c3e2-…"
}
```

| Field | Meaning |
| --- | --- |
| `error` | Safe, human-readable message. Kept as a string for backward compatibility. For **5xx it is always `"Internal Server Error"`**: stack traces, RPC payloads and secrets are logged server-side only. |
| `code` | Stable value clients should branch on (see below). |
| `requestId` | Same value as the `X-Request-ID` response header. Quote it when reporting a problem so it can be found in the logs. |
| `details` | Optional field-level validation details. 4xx only. |

## Codes

| Code | HTTP | When |
| --- | --- | --- |
| `VALIDATION_FAILED` | 400 | Request body, params or query failed validation (also malformed JSON). |
| `UNAUTHENTICATED` | 401 | No `Authorization: Bearer …` header. |
| `TOKEN_INVALID` | 401 | Bad signature, expired, wrong `iss`/`aud`/`alg`, retired key, missing claims, or `sub` ≠ `wallet`. |
| `FORBIDDEN` | 403 | Authenticated, but not allowed, e.g. a patient reading another wallet's records, or an issuer revoked on-chain. |
| `NOT_FOUND` | 404 | Resource doesn't exist. |
| `RATE_LIMITED` | 429 | Too many requests. |
| `RPC_ERROR` | 502 | An upstream Stellar/Soroban dependency failed or couldn't be reached. |
| `RPC_DEGRADED` | 503 | Stellar RPC or Horizon is unreachable and the request needs a live call that cannot be served from cache. Reads that can be served from cache succeed instead and are marked `stale` (see below). |
| `TX_UNCONFIRMED` | 202 | A write was accepted and submitted, but its on-chain status could not be verified yet. The transaction is **not** confirmed; clients must poll the returned status rather than treating this as success. |
| `DATA_STALE` | 503 | The only available copy of the requested data is past its freshness window and the upstream cannot be reached to refresh it. Returned only when stale data is not acceptable for the operation. |
| `INTERNAL_ERROR` | 500 | Anything unexpected. |

Errors that reach the global handler (`middleware/errorHandler.js`) are normalized automatically. A thrown `ApiError(status, code, message)` keeps its code, and a plain error with a 4xx `statusCode`/`status` gets the default code for that status.

The authentication and object-authorization middleware (`middleware/auth.js`) respond with this shape directly. Some older route handlers still send `{ error }` without `code`; migrate them with `sendError(req, res, status, code, message)` when you touch them.

## Object-level authorization (#45)

| Caller | `GET /v1/vaccination/{wallet}` and `GET /v1/patient/consent/{wallet}` |
| --- | --- |
| Unauthenticated | 401 `UNAUTHENTICATED` |
| Patient, own wallet | 200 |
| Patient, another wallet | 403 `FORBIDDEN` |
| Issuer (re-verified on the on-chain allowlist on every request) | 200, or 403 if revoked, or 502 `RPC_ERROR` if the allowlist can't be checked |
| Admin | 200 |

`GET /v1/patient/consent/{wallet}` previously needed no authentication; it now requires a JWT under these rules. The caller's wallet always comes from the verified token, never from the request.

## Degraded mode and data freshness (#246)

When Stellar RPC or Horizon cannot be reached, the API keeps serving reads from its cache where it can, but it never pretends that cached data is authoritative. Every successful response carries freshness metadata so clients can tell the difference:

| Field | Meaning |
| --- | --- |
| `dataSource` | `live` — fetched and verified against Stellar RPC/Horizon during this request. `cached` — served from cache within its freshness window; the upstream was not consulted. `stale` — served from cache after its freshness window expired because the upstream could not be reached. |
| `lastVerifiedAt` | ISO-8601 timestamp of the last successful live verification of this data. `null` if it has never been verified live. |
| `degraded` | `true` when the response was produced while an upstream dependency was unavailable (i.e. `dataSource` is `stale`, or a write could not be confirmed). |

Rules clients can rely on:

- **`cached` and `stale` are never equivalent to authoritative live verification.** Only `dataSource: "live"` means the value was checked against the chain during this request. UI must label cached and stale data as such (e.g. "Last verified at …") and must not present it as a live on-chain check.
- **Writes are never reported as confirmed until transaction status is verified on-chain.** A write endpoint returns success only after the transaction has been confirmed. If submission succeeds but confirmation cannot be verified (e.g. RPC is down), the endpoint responds `202` with `TX_UNCONFIRMED` and `degraded: true`; the client must poll the transaction status and must not show the action as complete.
- **Reads that cannot be served at all** while the upstream is down return `503 RPC_DEGRADED` (or `503 DATA_STALE` when only expired data exists and stale data is not acceptable for that endpoint).
- **Reads that can be served from cache** return `200` with `dataSource: "cached"` or `"stale"` and `degraded: true` for the stale case, rather than failing.

Which operations are affected when Stellar RPC or Horizon is unreachable:

| Operation | Behaviour during an outage |
| --- | --- |
| Read cached records (vaccination, consent, profiles) | `200` with `dataSource: "cached"` or `"stale"`; `degraded: true` when stale. |
| Read requiring live chain state (e.g. issuer allowlist re-verification) | `502 RPC_ERROR` or `503 RPC_DEGRADED`; never falls back to cached authorization decisions. |
| Write (submit transaction) | `202 TX_UNCONFIRMED` with `degraded: true` until on-chain confirmation is verified; `502 RPC_ERROR` if submission itself fails. |
| Transaction status lookup | `200` with `dataSource: "live"` once verified; `503 RPC_DEGRADED` while the upstream is unreachable. |
