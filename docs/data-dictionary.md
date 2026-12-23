# Data Dictionary — Vaccination and Issuer Records

> **Status:** Draft — pending data owner approval (see [Data Owner Approval](#data-owner-approval)).
> **Scope:** Authoritative field-level reference for vaccination records and issuer records across the API, database/indexer, Soroban contracts, emitted events, and UI.
> **Backlog item:** #150 (Backlog 150 of 250)

This document is the single authoritative reference for the meaning, units, accepted values, optionality, and source of truth of every domain field in the vaccination and issuer record model. Where this document and an implementation disagree, the implementation is considered a defect and should be fixed (or this document updated following data owner approval).

---

## 1. How to read this document

Each field is described with the following attributes:

| Attribute | Meaning |
| --- | --- |
| **API name** | JSON field name used by the HTTP API (`backend/src/routes/*`). |
| **DB / indexer column** | Column name in the SQLite indexer schema (`backend/src/indexer/db.js`). |
| **Contract field** | Field name in the Soroban contract structs (`contracts/src/storage.rs`, `contracts/src/lib.rs`, `contracts/src/mint.rs`, `contracts/src/verify.rs`). |
| **Event field** | Field name in emitted contract events (`contracts/src/events.rs`). |
| **UI name** | Field name used in frontend models/components (`frontend/src/hooks/useVaccination.js`, `frontend/src/components/NFTCard.jsx`, `frontend/src/components/RecordDetailModal.jsx`, `frontend/src/pages/IssuerDashboard.jsx`, `frontend/src/pages/PatientDashboard.jsx`, `frontend/src/pages/VerifyPage.jsx`). |
| **Type** | Logical type (string, integer, boolean, timestamp, etc.). |
| **Units** | Units or format constraints (e.g. `YYYY-MM-DD`, Unix seconds, stroops). |
| **Accepted values** | Enumerations, ranges, or format rules. |
| **Optionality** | `required`, `optional`, or `derived`. |
| **Source of truth** | The system of record that owns the value. |

**Source-of-truth abbreviations used below:**

- **Chain** — Soroban contract state on the Stellar network (authoritative for minted records and revocation state).
- **Issuer** — The issuing organization's system of record, submitted at mint time.
- **Indexer** — The backend SQLite indexer, derived from chain events (never authoritative; rebuildable).
- **API** — The backend HTTP API, which serves indexer data and validates inputs.
- **UI** — Frontend presentation state (never authoritative).

**Cross-referenced implementation files:**

- Backend validation schemas: `backend/src/schemas/vaccinationRecord.js`, `backend/src/schemas/vaccination.record.schema.js`, `backend/src/routes/schemas/vaccination.schemas.js`
- Soroban contracts: `contracts/src/storage.rs`, `contracts/src/lib.rs`, `contracts/src/mint.rs`, `contracts/src/verify.rs`, `contracts/src/events.rs`
- Indexer schema: `backend/src/indexer/db.js`
- API routes: `backend/src/routes/vaccination.js`, `backend/src/routes/verify.js`, `backend/src/routes/events.js`
- Frontend: `frontend/src/hooks/useVaccination.js`, `frontend/src/components/NFTCard.jsx`, `frontend/src/components/RecordDetailModal.jsx`, `frontend/src/pages/IssuerDashboard.jsx`, `frontend/src/pages/PatientDashboard.jsx`, `frontend/src/pages/VerifyPage.jsx`

---

## 2. Vaccination record fields

### 2.1 Identity and ownership

| API name | DB / indexer column | Contract field | Event field | UI name | Type | Units | Accepted values | Optionality | Source of truth |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `recordId` | `record_id` | `record_id` (token ID) | `record_id` | `recordId` / `id` | string (u64 as decimal string) | — | Non-negative integer, unique per contract instance | required | Chain |
| `patientAddress` | `patient_address` | `patient` / `owner` | `patient` | `patientAddress` | string | Stellar public key (`G...`, 56 chars, StrKey) | Valid Stellar account public key | required | Chain (recipient at mint) |
| `issuerAddress` | `issuer_address` | `issuer` | `issuer` | `issuerAddress` | string | Stellar public key (`G...`, 56 chars, StrKey) | Valid Stellar account public key; must be an authorized issuer | required | Chain (mint caller) |
| `tokenId` | `token_id` | `token_id` | `token_id` | `tokenId` | string (u64 as decimal string) | — | Matches `recordId` for minted NFTs | derived | Chain |

### 2.2 Vaccine and dose fields

| API name | DB / indexer column | Contract field | Event field | UI name | Type | Units | Accepted values | Optionality | Source of truth |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `vaccineName` | `vaccine_name` | `vaccine_name` | `vaccine_name` | `vaccineName` | string | — | 1–128 characters, trimmed, non-empty | required | Issuer (submitted at mint), frozen on chain |
| `vaccineCode` | `vaccine_code` | `vaccine_code` | `vaccine_code` | `vaccineCode` | string | — | Uppercase alphanumeric plus `-`, 1–32 characters (e.g. `COVID-19`, `MMR`) | optional | Issuer |
| `manufacturer` | `manufacturer` | `manufacturer` | `manufacturer` | `manufacturer` | string | — | 1–128 characters | optional | Issuer |
| `lotNumber` | `lot_number` | `lot_number` | `lot_number` | `lotNumber` | string | — | 1–64 characters | optional | Issuer |
| `doseNumber` | `dose_number` | `dose_number` | `dose_number` | `doseNumber` | integer | ordinal dose index | `1 <= doseNumber <= doseSeries` | required | Issuer |
| `doseSeries` | `dose_series` | `dose_series` | `dose_series` | `doseSeries` | integer | total doses in series | `>= 1`; defaults to `1` when omitted | required (defaulted) | Issuer |
| `seriesId` | `series_id` | `series_id` | `series_id` | `seriesId` | string | — | 1–64 characters; groups doses of the same series for a patient | optional | Issuer |

### 2.3 Dates

| API name | DB / indexer column | Contract field | Event field | UI name | Type | Units | Accepted values | Optionality | Source of truth |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `dateAdministered` | `date_administered` | `date_administered` | `date_administered` | `dateAdministered` | string | `YYYY-MM-DD` (timezone-independent calendar date) | Valid calendar date; must not be in the future relative to ledger time (see §3.2) | required | Issuer |
| `issuedAt` | `issued_at` | `issued_at` | `issued_at` | `issuedAt` | integer | Unix seconds (ledger close time) | `>= 0`; set by contract at mint | derived | Chain |
| `expiresAt` | `expires_at` | `expires_at` | `expires_at` | `expiresAt` | integer or null | Unix seconds | `>= issuedAt` when present; `null`/absent means no expiry | optional | Issuer (submitted at mint), frozen on chain |
| `revokedAt` | `revoked_at` | `revoked_at` | `revoked_at` | `revokedAt` | integer or null | Unix seconds (ledger close time of revocation) | `>= issuedAt`; `null` when not revoked | derived | Chain |

### 2.4 Revocation

| API name | DB / indexer column | Contract field | Event field | UI name | Type | Units | Accepted values | Optionality | Source of truth |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `revoked` | `revoked` | `revoked` | `revoked` | `revoked` | boolean | — | `true` / `false`; defaults to `false` | derived | Chain |
| `revokedAt` | `revoked_at` | `revoked_at` | `revoked_at` | `revokedAt` | integer or null | Unix seconds | See §2.3 | derived | Chain |
| `revocationReason` | `revocation_reason` | `revocation_reason` | `revocation_reason` | `revocationReason` | string or null | — | 1–256 characters when present; `null` when not revoked | optional | Chain (set at revocation) |

### 2.5 Verification and metadata

| API name | DB / indexer column | Contract field | Event field | UI name | Type | Units | Accepted values | Optionality | Source of truth |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `verified` | `verified` | `verified` (derived) | — | `verified` | boolean | — | `true` iff record exists, is not revoked, and is not expired at query time | derived | API (computed from Chain) |
| `metadataUri` | `metadata_uri` | `metadata_uri` | `metadata_uri` | `metadataUri` | string or null | URI | Valid `https://` or `ipfs://` URI, max 512 characters | optional | Issuer |
| `txHash` | `tx_hash` | — | — | `txHash` | string | Stellar transaction hash (64 hex chars) | Valid transaction hash | derived | Chain (indexer records from event envelope) |
| `ledger` | `ledger` | — | — | `ledger` | integer | ledger sequence number | `>= 0` | derived | Chain (indexer records from event envelope) |

---

## 3. Issuer record fields

### 3.1 Issuer identity

| API name | DB / indexer column | Contract field | Event field | UI name | Type | Units | Accepted values | Optionality | Source of truth |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `issuerAddress` | `issuer_address` | `issuer` | `issuer` | `issuerAddress` | string | Stellar public key (`G...`, 56 chars, StrKey) | Valid Stellar account public key | required | Chain |
| `issuerName` | `issuer_name` | `issuer_name` | `issuer_name` | `issuerName` | string | — | 1–128 characters | required | Issuer registry (chain), submitted by admin |
| `licenseNumber` | `license_number` | `license_number` | `license_number` | `licenseNumber` | string | — | 1–64 characters | optional | Issuer registry (chain) |
| `country` | `country` | `country` | `country` | `country` | string | ISO 3166-1 alpha-2 | Two uppercase letters (e.g. `US`, `NG`) | optional | Issuer registry (chain) |
| `authorized` | `authorized` | `authorized` | `authorized` | `authorized` | boolean | — | `true` / `false`; defaults to `false` | derived | Chain (admin-controlled) |
| `verificationStatus` | `verification_status` | `verification_status` | `verification_status` | `verificationStatus` | string (enum) | — | `pending`, `verified`, `suspended`, `revoked` | derived | Chain (admin-controlled) |
| `registeredAt` | `registered_at` | `registered_at` | `registered_at` | `registeredAt` | integer | Unix seconds | `>= 0` | derived | Chain |

### 3.2 Issuer authorization semantics

- **`authorized`** is the boolean gate checked by the contract at mint time (`contracts/src/mint.rs`). A record can only be minted by an address whose `authorized` flag is `true` at the time of the mint transaction.
- **`verificationStatus`** is the richer lifecycle state used by the UI and API. `verified` implies `authorized == true`; `suspended` and `revoked` imply `authorized == false`. The API must never report `authorized: true` with a non-`verified` status.
- **Revoking an issuer** (`authorized` set to `false`) does **not** revoke records already minted by that issuer. Existing records remain valid unless individually revoked (see §5).
- **Source of truth** for both fields is the chain; the indexer mirrors them from `IssuerAuthorized` / `IssuerUpdated` events and the API serves the mirrored values.

---

## 4. Semantic area: Dose series

**Fields covered:** `doseNumber`, `doseSeries`, `seriesId`.

### 4.1 Definitions

- **Dose number (`doseNumber`)** — The 1-based ordinal position of this vaccination within its series (e.g. `1` for a first dose, `2` for a booster).
- **Dose series (`doseSeries`)** — The total number of doses expected in the series (e.g. `2` for a two-dose regimen, `1` for a single-dose vaccine).
- **Series identity (`seriesId`)** — An optional issuer-assigned identifier that groups multiple records belonging to the same vaccination series for the same patient. It is opaque to the protocol; the contract stores it verbatim.

### 4.2 Defaults

- If `doseSeries` is omitted at mint time, it **defaults to `1`**. A record with no explicit series is therefore treated as a complete single-dose series.
- If `doseNumber` is omitted, validation **fails**; there is no default. (See `backend/src/schemas/vaccinationRecord.js` and `backend/src/routes/schemas/vaccination.schemas.js`.)
- `seriesId` has no default and may be `null`.

### 4.3 Validation rules

1. `doseNumber` MUST be an integer `>= 1`.
2. `doseSeries` MUST be an integer `>= 1`.
3. **`doseNumber <= doseSeries`** MUST hold. This is enforced in the backend validation schemas before submission and re-checked in the contract (`contracts/src/mint.rs`). A violation is rejected with a validation error and no record is minted.
4. `doseNumber` and `doseSeries` are immutable after mint. Correcting a dose series requires revoking the record and minting a replacement.
5. When `seriesId` is present, records sharing a `seriesId` for the same `patientAddress` are considered part of one series. The protocol does **not** enforce uniqueness of `(seriesId, doseNumber)`; duplicate dose numbers within a series are a data-quality issue surfaced by the UI, not a protocol error.

### 4.4 UI presentation

- `NFTCard.jsx` and `RecordDetailModal.jsx` render the series as `doseNumber / doseSeries` (e.g. `2 / 2`).
- `PatientDashboard.jsx` groups records by `seriesId` when present; records without a `seriesId` are shown individually.
- `IssuerDashboard.jsx` pre-fills `doseSeries` with `1` and requires `doseNumber` before submission.

---

## 5. Semantic area: Dates and timezones

**Fields covered:** `dateAdministered`, `issuedAt`, `expiresAt`, `revokedAt`.

### 5.1 `dateAdministered` — timezone-independent calendar date

- **Format:** strict `YYYY-MM-DD` (ISO 8601 calendar date, no time component, no timezone offset).
- **Semantics:** The calendar date on which the dose was administered **in the administering clinic's local calendar**. It is a date, not an instant. It MUST NOT be converted to UTC or shifted by timezone offsets at any layer.
- **Validation:** must parse as a real calendar date (reject `2024-02-30`), and must not be later than the ledger date of the mint transaction (compared as calendar dates in UTC, with a one-day tolerance to accommodate timezone differences between the clinic and the ledger).
- **Storage:** stored as a `TEXT` column in SQLite (`date_administered`) and as a string in the contract struct. Never stored as a Unix timestamp.
- **UI:** displayed verbatim as `YYYY-MM-DD`; components must not pass it through `new Date(...)` for display, to avoid timezone shifting.

### 5.2 `issuedAt` — ledger Unix seconds

- **Format:** integer Unix timestamp in **seconds** (not milliseconds), equal to the ledger close time of the mint transaction.
- **Source:** set by the contract at mint time; the issuer cannot supply or override it.
- **UI:** converted to the viewer's local timezone for display only; the raw value is preserved in the model.

### 5.3 `expiresAt` — optional expiry instant

- **Format:** integer Unix seconds, or `null`/absent for "no expiry".
- **Validation:** when present, MUST be `>= issuedAt`. Enforced in the backend schemas and the contract.
- **Semantics:** a record is considered expired when `expiresAt != null && now >= expiresAt`. Expiry is evaluated at read time by the API (`verified` computation) and by the UI; it is not a state transition on chain.

### 5.4 `revokedAt` — revocation instant

- **Format:** integer Unix seconds, equal to the ledger close time of the revocation transaction; `null` when the record is not revoked.
- **Invariant:** `revoked == true` iff `revokedAt != null`. The API must never return a record with `revoked: true` and `revokedAt: null`, or vice versa.

### 5.5 Timezone handling summary

| Field | Kind | Timezone rule |
| --- | --- | --- |
| `dateAdministered` | Calendar date | Timezone-independent; never converted. |
| `issuedAt` | Instant | UTC Unix seconds; converted to local time for display only. |
| `expiresAt` | Instant | UTC Unix seconds; compared against current UTC time. |
| `revokedAt` | Instant | UTC Unix seconds; converted to local time for display only. |

---

## 6. Semantic area: Issuer identity

**Fields covered:** `issuerAddress`, `issuerName`, `licenseNumber`, `country`, `authorized`, `verificationStatus`.

### 6.1 `issuerAddress` — Stellar public key

- The canonical identity of an issuer is its **Stellar account public key** (`G...`, 56-character StrKey encoding).
- All authorization, minting, and revocation checks are performed against this key. Display names and license numbers are descriptive metadata and MUST NOT be used for authorization decisions.
- The key is case-sensitive and must be validated as a well-formed StrKey before use in API requests or UI display.

### 6.2 Descriptive metadata

- `issuerName`, `licenseNumber`, and `country` are supplied by the issuer and approved by the protocol admin when the issuer is registered or updated.
- `country` uses ISO 3166-1 alpha-2 codes (two uppercase letters). Invalid codes are rejected at registration.
- These fields are **not** unique constraints; two issuers may share a name. Identity is always `issuerAddress`.

### 6.3 Authorization and verification status

- `authorized` is the boolean mint gate (see §3.2).
- `verificationStatus` lifecycle:
  - `pending` — registered, not yet approved; `authorized == false`.
  - `verified` — approved; `authorized == true`.
  - `suspended` — temporarily disabled; `authorized == false`; existing records remain valid.
  - `revoked` — permanently disabled; `authorized == false`; existing records remain valid unless individually revoked.
- Transitions are admin-only and emitted as events; the indexer mirrors them into `issuer_address`, `authorized`, and `verification_status` columns.

---

## 7. Semantic area: Revocation

**Fields covered:** `revoked`, `revokedAt`, `revocationReason`.

### 7.1 Semantics

- **`revoked`** — Boolean flag on the record. `false` at mint; set to `true` exactly once by a revocation transaction.
- **`revokedAt`** — Ledger close time (Unix seconds) of the revocation transaction. `null` until revoked.
- **`revocationReason`** — Optional free-text reason (1–256 characters) supplied at revocation time. `null` when not revoked or when no reason was supplied.

### 7.2 Scope and irreversibility

- **Per-record scope:** revocation applies to a single record identified by `recordId`. Revoking one dose does not revoke other doses in the same series, and revoking an issuer does not revoke the issuer's records.
- **Irreversibility:** revocation is **permanent**. There is no un-revoke operation in the contract (`contracts/src/verify.rs` / `contracts/src/lib.rs`). A mistakenly revoked record must be re-issued as a new record with a new `recordId`.
- **Who may revoke:** the record's `issuerAddress` and the protocol admin. The patient cannot revoke.
- **Effect on verification:** a revoked record always verifies as invalid (`verified == false`), regardless of expiry. The UI (`VerifyPage.jsx`, `RecordDetailModal.jsx`) must display the revocation state and `revokedAt` prominently.

### 7.3 Indexer and API behavior

- The indexer applies `RecordRevoked` events idempotently: setting `revoked = 1`, `revoked_at`, and `revocation_reason` for the matching `record_id`. Replaying an event must not change `revoked_at`.
- The API (`backend/src/routes/verify.js`) returns `revoked`, `revokedAt`, and `revocationReason` for every record lookup; `backend/src/routes/events.js` exposes the raw revocation events.

---

## 8. Field mapping quick reference

| Domain concept | API | DB / indexer | Contract | Event | UI |
| --- | --- | --- | --- | --- | --- |
| Record identifier | `recordId` | `record_id` | `record_id` | `record_id` | `recordId` |
| Patient wallet | `patientAddress` | `patient_address` | `patient` | `patient` | `patientAddress` |
| Issuer wallet | `issuerAddress` | `issuer_address` | `issuer` | `issuer` | `issuerAddress` |
| Vaccine name | `vaccineName` | `vaccine_name` | `vaccine_name` | `vaccine_name` | `vaccineName` |
| Vaccine code | `vaccineCode` | `vaccine_code` | `vaccine_code` | `vaccine_code` | `vaccineCode` |
| Manufacturer | `manufacturer` | `manufacturer` | `manufacturer` | `manufacturer` | `manufacturer` |
| Lot number | `lotNumber` | `lot_number` | `lot_number` | `lot_number` | `lotNumber` |
| Dose number | `doseNumber` | `dose_number` | `dose_number` | `dose_number` | `doseNumber` |
| Dose series | `doseSeries` | `dose_series` | `dose_series` | `dose_series` | `doseSeries` |
| Series identity | `seriesId` | `series_id` | `series_id` | `series_id` | `seriesId` |
| Date administered | `dateAdministered` | `date_administered` | `date_administered` | `date_administered` | `dateAdministered` |
| Issue timestamp | `issuedAt` | `issued_at` | `issued_at` | `issued_at` | `issuedAt` |
| Expiry timestamp | `expiresAt` | `expires_at` | `expires_at` | `expires_at` | `expiresAt` |
| Revoked flag | `revoked` | `revoked` | `revoked` | `revoked` | `revoked` |
| Revoked timestamp | `revokedAt` | `revoked_at` | `revoked_at` | `revoked_at` | `revokedAt` |
| Revocation reason | `revocationReason` | `revocation_reason` | `revocation_reason` | `revocation_reason` | `revocationReason` |
| Metadata URI | `metadataUri` | `metadata_uri` | `metadata_uri` | `metadata_uri` | `metadataUri` |
| Issuer name | `issuerName` | `issuer_name` | `issuer_name` | `issuer_name` | `issuerName` |
| License number | `licenseNumber` | `license_number` | `license_number` | `license_number` | `licenseNumber` |
| Country | `country` | `country` | `country` | `country` | `country` |
| Authorized flag | `authorized` | `authorized` | `authorized` | `authorized` | `authorized` |
| Verification status | `verificationStatus` | `verification_status` | `verification_status` | `verification_status` | `verificationStatus` |
| Transaction hash | `txHash` | `tx_hash` | — | — | `txHash` |
| Ledger sequence | `ledger` | `ledger` | — | — | `ledger` |

---

## 9. Data Owner Approval

> **Approval must be obtained before this dictionary is considered final.** Until every row below is marked `approved`, this document is a draft and field semantics may change.

| Semantic area | Fields | Approver name | Date | Status |
| --- | --- | --- | --- | --- |
| Dose series | `doseNumber`, `doseSeries`, `seriesId` | _TBD_ | _TBD_ | `pending` |
| Dates and timezones | `dateAdministered`, `issuedAt`, `expiresAt`, `revokedAt` | _TBD_ | _TBD_ | `pending` |
| Issuer identity | `issuerAddress`, `issuerName`, `licenseNumber`, `country`, `authorized`, `verificationStatus` | _TBD_ | _TBD_ | `pending` |
| Revocation | `revoked`, `revokedAt`, `revocationReason` | _TBD_ | _TBD_ | `pending` |
| Full dictionary (overall) | All fields | _TBD_ | _TBD_ | `pending` |

**Approval status values:** `pending`, `approved`, `approved-with-changes`, `rejected`.

**Process:**

1. The data owner for each semantic area reviews the corresponding section and the field tables in §2–§3.
2. Any change to semantics requires a pull request updating this document and re-approval of the affected area.
3. Once all areas are `approved`, update the status banner at the top of this document to **Final** and record the approval date.