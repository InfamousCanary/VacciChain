# Issuer User Guide

Welcome to VacciChain! This guide will help you issue and manage vaccination records as an authorized healthcare provider.

## Table of Contents

- [Getting Started](#getting-started)
- [Authorization Status](#authorization-status)
- [Patient Wallet Verification](#patient-wallet-verification)
- [Issuing Records](#issuing-records)
- [Duplicate Record Handling](#duplicate-record-handling)
- [Corrections and Re-issuing](#corrections-and-re-issuing)
- [Managing Records](#managing-records)
- [Revoking Records](#revoking-records)
- [Confirming Transaction Finality](#confirming-transaction-finality)
- [Escalating Mistakes](#escalating-mistakes)
- [Troubleshooting](#troubleshooting)

---

## Getting Started

As an authorized healthcare provider, you can issue **soulbound vaccination NFTs** directly to patient wallets on the Stellar blockchain.

### What You'll Need

1. **Freighter Wallet** — A browser extension for managing Stellar assets
   - Download from [freighter.app](https://www.freighter.app/)
   - Available for Chrome, Firefox, Edge, and Brave

2. **Authorization** — Your wallet must be authorized by VacciChain administrators
   - Contact your VacciChain administrator to request authorization
   - Provide your Stellar public key

3. **Internet Connection** — To access the VacciChain application

### Key Concepts

- **Soulbound Tokens** — Records cannot be transferred; they stay with the patient
- **Immutable Records** — Once issued, records cannot be modified (only revoked)
- **On-Chain Verification** — Anyone can verify records instantly on the blockchain
- **Audit Trail** — All issuances are logged for compliance

---

## Authorization Status

### Checking Your Authorization

1. Visit the VacciChain application
2. Click "Connect Wallet" on the landing page
3. Approve the connection in Freighter
4. You'll be redirected to the Issuer Dashboard

### If You See "Not Authorized"

If you see a message saying you're not authorized:

1. **Verify your wallet address** — Ensure you're using the correct wallet
2. **Contact your administrator** — Request authorization with your public key
3. **Wait for confirmation** — Authorization may take a few minutes to propagate
4. **Refresh the page** — Try again after a few moments

### Onboarding Application States

Before you can issue records, your issuer application moves through a defined set of states. Understanding these states helps you know what to expect and what actions are available.

| State | Meaning | Who Can Act |
|-------|---------|-------------|
| **Pending** | Your application has been submitted and is awaiting review. You cannot issue records yet. | You (submit), Administrators (review) |
| **Approved** | An administrator has approved your application. You can now issue and revoke records. | Administrators only |
| **Rejected** | An administrator has rejected your application. You cannot issue records. Contact your administrator for details. | Administrators only |

### Who Can Transition Your Application

- **You (the applicant)** can only *submit* an application, which places it in the **Pending** state.
- **Only VacciChain administrators** can move an application from **Pending** to **Approved** or **Rejected**.
- Issuers cannot approve or reject their own applications, nor can they approve or reject other issuers' applications.
- Once an application is **Approved** or **Rejected**, it is a final state — it cannot be re-transitioned. If your application was rejected, you must contact an administrator to discuss next steps.

### Onboarding Audit Trail

Every state transition is recorded with audit metadata so there is a clear, tamper-evident history:

- **Actor** — The wallet address of the administrator who performed the transition
- **Timestamp** — When the transition occurred
- **From → To** — The previous and new state (e.g., Pending → Approved)
- **Reason** — Any notes provided by the administrator (especially for rejections)

Invalid transitions (e.g., approving an already-approved application) and unauthorized transitions (e.g., an issuer attempting to approve themselves) are rejected by the system and are not persisted.

### Understanding Your Role

As an issuer, you have:

- ✅ **Issue Records** — Create vaccination NFTs for patients
- ✅ **Revoke Records** — Remove records if needed (e.g., data correction)
- ✅ **View History** — See all records you've issued
- ❌ **Modify Records** — Cannot change issued records (must revoke and re-issue)
- ❌ **Access Patient Data** — Cannot see other patients' records

**Screenshot**: Issuer dashboard showing authorization status

---

## Patient Wallet Verification

Before you issue a record, you must confirm three things about the patient: the wallet address is a valid Stellar public key, the patient is allowlisted, and the patient has granted consent. The backend enforces all three, and each failure returns a distinct error code so you can tell the patient exactly what is missing.

### 1. Validate the Stellar public key format

A Stellar public key must:

- Start with `G`
- Be exactly 56 characters long (`G` plus 55 base32 characters from `A-Z` and `2-7`)
- Contain no spaces, lowercase letters, or punctuation

If the format is wrong, the backend rejects the request with **HTTP 400** and the message `Invalid Stellar public key` (see `backend/src/middleware/wallet.js`).

**Rejected example — malformed address**

```http
POST /api/records/issue
Content-Type: application/json

{
  "patientWallet": "gbrpyhil2ci3whzdtoqfc6eb4kjjgujgu7wylbtk2dyhuyxo5ihxf7",
  "vaccineName": "COVID-19 (Pfizer-BioNTech)",
  "dateAdministered": "2024-03-15"
}
```

```http
HTTP/1.1 400 Bad Request

{
  "error": "Invalid Stellar public key",
  "code": "INVALID_WALLET_ADDRESS"
}
```

**Approved example — well-formed address**

```json
{
  "patientWallet": "GBRPYHIL2CI3WHZDTOOQFC6EB4KJJGUJGU7WYLBTK2DYHUYXO5IHXF7",
  "vaccineName": "COVID-19 (Pfizer-BioNTech)",
  "dateAdministered": "2024-03-15"
}
```

> **Tip:** Always copy-paste the address from the patient. Manual entry is the most common cause of format errors.

### 2. Confirm the patient is allowlisted

Only allowlisted patient wallets can receive records. If the patient is not on the allowlist, the backend returns **HTTP 403** with code `PATIENT_NOT_ALLOWLISTED`.

**Rejected example — patient not allowlisted**

```http
HTTP/1.1 403 Forbidden

{
  "error": "Patient wallet is not allowlisted",
  "code": "PATIENT_NOT_ALLOWLISTED"
}
```

**What to do:** Ask the patient to complete allowlist onboarding (or contact your VacciChain administrator to add them), then retry the issuance.

### 3. Confirm the patient has granted consent

The patient must have an active consent grant on file. If consent is missing or has been withdrawn, the backend returns **HTTP 403** with code `CONSENT_REQUIRED` or `CONSENT_REVOKED`.

**Rejected example — consent missing**

```http
HTTP/1.1 403 Forbidden

{
  "error": "Patient consent is required before issuing a record",
  "code": "CONSENT_REQUIRED"
}
```

**Rejected example — consent withdrawn**

```http
HTTP/1.1 403 Forbidden

{
  "error": "Patient consent has been revoked",
  "code": "CONSENT_REVOKED"
}
```

**What to do:** Ask the patient to grant (or re-grant) consent in their patient wallet, then retry. Do not attempt to issue without consent — the backend will always reject it.

### Verification checklist

| Check | Failure response | Resolution |
|-------|------------------|------------|
| Stellar public key format | `400 Invalid Stellar public key` | Re-collect the address from the patient |
| Patient allowlisted | `403 PATIENT_NOT_ALLOWLISTED` | Patient completes allowlist onboarding |
| Patient consent active | `403 CONSENT_REQUIRED` / `CONSENT_REVOKED` | Patient grants or re-grants consent |

---

## Issuing Records

### Step 1: Access the Issue Form

1. On the Issuer Dashboard, click "Issue Vaccination Record"
2. You'll see a form with the following fields:
   - Patient Wallet Address
   - Vaccine Name
   - Date Administered

### Step 2: Enter Patient Information

**Patient Wallet Address**

- Ask the patient for their Stellar public key
- It starts with `G` and is 56 characters long
- Example: `GBRPYHIL2CI3WHZDTOOQFC6EB4KJJGUJGU7WYLBTK2DYHUYXO5IHXF7`
- Verify the address is correct before proceeding

**Vaccine Name**

- Enter the vaccine type (e.g., "COVID-19 (Pfizer-BioNTech)")
- Include the manufacturer if applicable
- Be consistent with naming across records

**Date Administered**

- Select the date the vaccine was given
- Use the calendar picker or type the date
- Format: YYYY-MM-DD

### Step 3: Review and Confirm

1. Review all information for accuracy
2. Click "Preview" to see how the record will appear
3. Click "Issue Record" to submit

### Step 4: Confirm in Freighter

1. Freighter will prompt you to approve the transaction
2. Review the transaction details
3. Click "Approve" to confirm
4. Wait for the transaction to complete (usually 5-10 seconds)

### Step 5: Confirmation

You'll see a success message with:

- **Token ID** — Unique blockchain identifier
- **Transaction Hash** — Link to view on Stellar Expert
- **Timestamp** — When the record was issued

**Screenshot**: Issue vaccination record form

### Issuance error codes you may encounter

| HTTP | Code | Meaning | What to do |
|------|------|---------|------------|
| 400 | `InvalidInputVaccineName` | Vaccine name is empty or longer than 100 characters | Shorten or correct the vaccine name |
| 400 | `InvalidInputDateAdministered` | Date is missing, malformed, or longer than 100 characters | Use `YYYY-MM-DD` |
| 400 | `INVALID_WALLET_ADDRESS` | `Invalid Stellar public key` | Re-collect the patient address |
| 403 | `PATIENT_NOT_ALLOWLISTED` | Patient is not allowlisted | Patient completes allowlist onboarding |
| 403 | `CONSENT_REQUIRED` / `CONSENT_REVOKED` | Patient consent missing or withdrawn | Patient grants consent |
| 403 | `ISSUER_NOT_AUTHORIZED` | Your issuer application is not approved | See [Authorization Status](#authorization-status) |
| 403 | `ISSUER_ROLE_REQUIRED` | Your wallet lacks the issuer role | Contact your administrator |
| 409 | `DUPLICATE_RECORD` | A matching record already exists | See [Duplicate Record Handling](#duplicate-record-handling) |
| 409 | `RecordLimitExceeded` | Patient already has the maximum of 50 records | See [Corrections and Re-issuing](#corrections-and-re-issuing) |
| 502/504 | `CONTRACT_ERROR` / `RPC_TIMEOUT` | The Stellar contract call failed or timed out | See [Confirming Transaction Finality](#confirming-transaction-finality) and [Troubleshooting](#troubleshooting) |

> ⚠️ **Irreversible action:** Issuing a record mints a soulbound token on the Stellar blockchain. Once the transaction is confirmed, the record **cannot be edited or deleted** — only revoked. Double-check the patient wallet, vaccine name, date, and dose number before approving in Freighter.

---

## Duplicate Record Handling

VacciChain prevents accidental double-issuance. A new record is treated as a duplicate when **all three** of the following match an existing active record for the same patient:

1. **Vaccine name** — compared after normalization: leading/trailing whitespace trimmed, internal whitespace collapsed to a single space, and case-insensitive (so `"covid-19  (pfizer-biontech)"` matches `"COVID-19 (Pfizer-BioNTech)"`).
2. **Date administered** — compared as a normalized UTC ISO-8601 date (e.g. `2024-03-15`).
3. **Dose number** — the `dose_number` field must match.

When a duplicate is detected, the backend returns **HTTP 409** with code `DUPLICATE_RECORD` and does **not** mint a new token.

**Rejected example — duplicate issuance**

```http
POST /api/records/issue
Content-Type: application/json

{
  "patientWallet": "GBRPYHIL2CI3WHZDTOOQFC6EB4KJJGUJGU7WYLBTK2DYHUYXO5IHXF7",
  "vaccineName": "covid-19 (pfizer-biontech)",
  "dateAdministered": "2024-03-15",
  "doseNumber": 1
}
```

```http
HTTP/1.1 409 Conflict

{
  "error": "A matching record already exists for this patient",
  "code": "DUPLICATE_RECORD",
  "existingTokenId": "1042"
}
```

**Approved example — distinct dose**

```http
POST /api/records/issue
Content-Type: application/json

{
  "patientWallet": "GBRPYHIL2CI3WHZDTOOQFC6EB4KJJGUJGU7WYLBTK2DYHUYXO5IHXF7",
  "vaccineName": "COVID-19 (Pfizer-BioNTech)",
  "dateAdministered": "2024-04-05",
  "doseNumber": 2
}
```

```http
HTTP/1.1 201 Created

{
  "tokenId": "1043",
  "transactionHash": "a1b2c3d4e5f6...",
  "ledger": 51234567,
  "status": "valid"
}
```

### What to do when you hit `DUPLICATE_RECORD`

- If the existing record is **correct**, do nothing — the patient already has the record.
- If the existing record has **wrong data**, follow [Corrections and Re-issuing](#corrections-and-re-issuing): revoke the incorrect record first, then issue the corrected one.
- Never work around the duplicate check by altering the vaccine name or date to force a second mint — that creates two conflicting records on-chain.

---

## Corrections and Re-issuing

Records are **immutable** once minted. There is no edit endpoint. To correct a record you must:

1. **Revoke** the incorrect record (see [Revoking Records](#revoking-records)).
2. **Re-issue** a new record with the corrected data.

> ⚠️ **Irreversible action:** Revocation is permanent. A revoked record cannot be restored or un-revoked. The only path forward is to issue a new record.

### Input limits

- **Vaccine name** — maximum 100 characters. Longer or empty values return `InvalidInputVaccineName`.
- **Date administered** — maximum 100 characters and must be a valid date. Invalid values return `InvalidInputDateAdministered`.
- **Per-patient record cap** — a patient can hold at most **50 records** (`MAX_RECORDS_PER_PATIENT = 50`). Attempting to issue beyond the cap returns `RecordLimitExceeded`.

**Rejected example — vaccine name too long**

```http
HTTP/1.1 400 Bad Request

{
  "error": "Vaccine name must be 100 characters or fewer",
  "code": "InvalidInputVaccineName"
}
```

**Rejected example — invalid date**

```http
HTTP/1.1 400 Bad Request

{
  "error": "Date administered is invalid",
  "code": "InvalidInputDateAdministered"
}
```

**Rejected example — record cap reached**

```http
HTTP/1.1 409 Conflict

{
  "error": "Patient has reached the maximum of 50 records",
  "code": "RecordLimitExceeded"
}
```

**Approved example — correction flow**

```http
# Step 1: revoke the incorrect record
POST /api/records/1042/revoke
Content-Type: application/json

{ "reason": "Wrong date administered (typo)" }

HTTP/1.1 200 OK
{ "tokenId": "1042", "status": "revoked", "transactionHash": "f9e8d7c6..." }

# Step 2: issue the corrected record
POST /api/records/issue
Content-Type: application/json

{
  "patientWallet": "GBRPYHIL2CI3WHZDTOOQFC6EB4KJJGUJGU7WYLBTK2DYHUYXO5IHXF7",
  "vaccineName": "COVID-19 (Pfizer-BioNTech)",
  "dateAdministered": "2024-03-16",
  "doseNumber": 1
}

HTTP/1.1 201 Created
{ "tokenId": "1044", "transactionHash": "0a1b2c3d...", "ledger": 51234599, "status": "valid" }
```

> **Note:** Revoked records still count toward the 50-record cap. If a patient is near the cap, contact your administrator before revoking and re-issuing.

---

## Managing Records

### View Issued Records

1. On the Issuer Dashboard, click "My Records"
2. You'll see a list of all records you've issued
3. Each record shows:
   - Patient wallet address
   - Vaccine name
   - Date administered
   - Issue date
   - Status (Active or Revoked)

### Search Records

1. Use the search bar to find records by:
   - Patient wallet address
   - Vaccine name
   - Date range

### Export Records

1. Click "Export" to download your records
2. Choose format:
   - **CSV** — For spreadsheets
   - **JSON** — For data analysis
3. Click "Download"

### Record Details

Click on any record to see:

- Full patient wallet address
- Complete vaccine information
- Blockchain verification link
- Revocation status
- Audit trail (who issued, when, from where)

**Screenshot**: My records list with search and export options

---

## Revoking Records

### When to Revoke

You may need to revoke a record if:

- ❌ **Data Error** — Wrong vaccine name or date
- ❌ **Duplicate** — Record was issued twice by mistake
- ❌ **Patient Request** — Patient asks for removal
- ❌ **Fraud** — Record was issued in error

### How to Revoke

1. On the Issuer Dashboard, find the record to revoke
2. Click the three-dot menu (⋯)
3. Select "Revoke Record"
4. Enter a reason for revocation (optional)
5. Click "Confirm Revocation"
6. Approve the transaction in Freighter

### After Revocation

- The record will be marked as "Revoked"
- It will no longer appear in patient verification
- Revoked records are **excluded from dose summaries** — a patient's dose count only includes active records
- The blockchain will show the revocation
- You cannot restore a revoked record (must re-issue)

> ⚠️ **Irreversible action:** Revocation is permanent and per-record. It cannot be undone, and it cannot be applied to a batch — each record must be revoked individually.

### Revocation error codes

| HTTP | Code | Meaning | What to do |
|------|------|---------|------------|
| 409 | `AlreadyRevoked` | The record is already revoked | No action needed — the record is already inactive |
| 403 | `ISSUER_NOT_AUTHORIZED` | Your issuer application is not approved | See [Authorization Status](#authorization-status) |
| 403 | `ISSUER_ROLE_REQUIRED` | Your wallet lacks the issuer role | Contact your administrator |
| 502/504 | `CONTRACT_ERROR` / `RPC_TIMEOUT` | The Stellar contract call failed or timed out | See [Confirming Transaction Finality](#confirming-transaction-finality) |

**Rejected example — revoking an already-revoked record**

```http
POST /api/records/1042/revoke
Content-Type: application/json

{ "reason": "Duplicate" }

HTTP/1.1 409 Conflict

{
  "error": "Record is already revoked",
  "code": "AlreadyRevoked"
}
```

**Approved example — first revocation**

```http
POST /api/records/1042/revoke
Content-Type: application/json

{ "reason": "Duplicate issued by mistake" }

HTTP/1.1 200 OK

{
  "tokenId": "1042",
  "status": "revoked",
  "transactionHash": "f9e8d7c6b5a4...",
  "ledger": 51234580
}
```

### Revocation Audit Trail

All revocations are logged with:

- Who revoked the record
- When it was revoked
- Reason for revocation
- Transaction hash

**Screenshot**: Revoke record confirmation dialog

---

## Confirming Transaction Finality

A successful Freighter approval does **not** mean the record is final. You must wait for the transaction to be included in a ledger and then verify the on-chain state.

### Step 1: Wait for the transaction hash and ledger

After you approve in Freighter, the backend submits the transaction to Stellar and returns:

- **`tokenId`** — the minted token identifier
- **`transactionHash`** — the Stellar transaction hash
- **`ledger`** — the ledger sequence number that included the transaction

If the backend cannot reach the Stellar network or the contract call fails, you will see `RPC_TIMEOUT` (HTTP 504) or `CONTRACT_ERROR` (HTTP 502). In that case, **do not blindly retry** — first check whether the transaction actually landed (see Step 2), because a retry can create a duplicate.

**Rejected example — RPC timeout**

```http
HTTP/1.1 504 Gateway Timeout

{
  "error": "Stellar RPC timed out while submitting the transaction",
  "code": "RPC_TIMEOUT",
  "requestId": "req_7f3c2a91"
}
```

**Rejected example — contract error**

```http
HTTP/1.1 502 Bad Gateway

{
  "error": "Contract invocation failed",
  "code": "CONTRACT_ERROR",
  "requestId": "req_9b1e4d02"
}
```

### Step 2: Verify via the public verification endpoint

Call `GET /verify/:wallet` with the patient's wallet address. The response `status` must be **`valid`** for the record to be considered final and visible to verifiers.

| `status` | Meaning | Action |
|----------|---------|--------|
| `valid` | Record is active and confirmed on-chain | Done — share the verification link with the patient |
| `revoked` | Record exists but has been revoked | Expected after a revocation; issue a new record if needed |
| `absent` | No record found for this wallet | The transaction did not land — retry issuance |
| `unavailable` (HTTP 503) | Verification service or RPC is temporarily unavailable | Wait and retry; do not re-issue |

**Approved example — verification confirms finality**

```http
GET /verify/GBRPYHIL2CI3WHZDTOOQFC6EB4KJJGUJGU7WYLBTK2DYHUYXO5IHXF7

HTTP/1.1 200 OK

{
  "wallet": "GBRPYHIL2CI3WHZDTOOQFC6EB4KJJGUJGU7WYLBTK2DYHUYXO5IHXF7",
  "status": "valid",
  "records": [
    {
      "tokenId": "1043",
      "vaccineName": "COVID-19 (Pfizer-BioNTech)",
      "dateAdministered": "2024-04-05",
      "doseNumber": 2,
      "transactionHash": "a1b2c3d4e5f6...",
      "ledger": 51234567
    }
  ]
}
```

**Rejected example — verification unavailable**

```http
HTTP/1.1 503 Service Unavailable

{
  "error": "Verification service temporarily unavailable",
  "status": "unavailable"
}
```

> **Tip:** You can also paste the `transactionHash` into [Stellar Expert](https://stellar.expert) to confirm the ledger inclusion independently.

---

## Escalating Mistakes

If you issued or revoked a record in error, act quickly and follow this procedure.

### Who to contact

- **VacciChain administrator** — for authorization, allowlist, consent, and record-cap issues
- **VacciChain support** — `support@vaccichain.example.com` for on-chain mistakes
- **GitHub Issues** — [Report a bug](https://github.com/dev-fatima-24/VacciChain/issues) if you believe the system behaved incorrectly

### Evidence to collect

Before contacting support, gather:

1. **Token ID** of the affected record
2. **Transaction hash** (and ledger number, if shown)
3. **Patient wallet address**
4. **Timestamp** of the action (UTC)
5. **Error code** returned (e.g. `DUPLICATE_RECORD`, `CONTRACT_ERROR`, `RPC_TIMEOUT`)
6. **Request ID** from the error response, if present

### Available remediation

| Mistake | Remediation |
|---------|-------------|
| Wrong vaccine name or date | Revoke the record, then re-issue with correct data |
| Duplicate record | Revoke one of the duplicates |
| Record issued to wrong wallet | Revoke the record; re-issue to the correct wallet |
| Record revoked by mistake | **No on-chain restore exists** — re-issue a new record and escalate to support |

> ⚠️ **There is no on-chain edit or restore.** The blockchain is append-only: records can only be minted or revoked. Any correction is a revoke + re-issue pair, and both steps are permanent.

For more error-by-error guidance, see [Troubleshooting](./troubleshooting.md) and the [Integration Guide](./integration-guide.md).

---

## Best Practices

### Data Quality

- ✅ **Verify patient identity** — Confirm you have the correct wallet address
- ✅ **Use consistent naming** — Standardize vaccine names across your organization
- ✅ **Double-check dates** — Verify dates match your records
- ✅ **Document everything** — Keep records of what you issued and when

### Security

- ✅ **Protect your wallet** — Never share your recovery phrase
- ✅ **Use a strong password** — At least 12 characters
- ✅ **Keep Freighter updated** — Enable automatic updates
- ✅ **Verify URLs** — Always check you're on the official VacciChain site

### Compliance

- ✅ **Follow regulations** — Comply with local healthcare regulations
- ✅ **Maintain audit logs** — Keep records of all issuances
- ✅ **Protect patient privacy** — Only share necessary information
- ✅ **Report issues** — Notify administrators of suspicious activity

---

## Troubleshooting

### "Not Authorized"

**Problem**: You see "Not Authorized" on the Issuer Dashboard.

**Solution**:
1. Verify you're using the correct wallet
2. Check your onboarding application status (see [Onboarding Application States](#onboarding-application-states))
3. If your application is **Pending**, wait for an administrator to review it
4. If your application is **Rejected**, contact your VacciChain administrator to discuss next steps
5. If you have not applied yet, submit an application with your Stellar public key
6. Refresh the page after your application is approved

### "Transaction Failed"

**Problem**: Issuing a record failed.

**Solution**:
1. Check your internet connection
2. Verify the patient wallet address is correct
3. Ensure you have sufficient Stellar balance (minimum 1 XLM)
4. Try again in a few moments
5. Check the error message for details

### "Invalid Wallet Address"

**Problem**: The system says the wallet address is invalid.

**Solution**:
1. Verify the address starts with `G`
2. Check that it's 56 characters long
3. Ensure there are no typos or extra spaces
4. Ask the patient to provide their address again
5. Use copy-paste to avoid manual entry errors

### "Freighter Not Responding"

**Problem**: Freighter is not responding to transaction requests.

**Solution**:
1. Close and reopen Freighter
2. Restart your browser
3. Check your internet connection
4. Reinstall Freighter if the problem persists
5. Check [Freighter support](https://www.freighter.app/support)

### "Insufficient Balance"

**Problem**: You see "Insufficient balance" error.

**Solution**:
1. Check your Stellar account balance
2. You need at least 1 XLM to issue records
3. Request XLM from your administrator
4. Wait for the transaction to complete
5. Try again

### "Duplicate Record"

**Problem**: You see `DUPLICATE_RECORD` (HTTP 409) when issuing.

**Solution**:
1. Check the `existingTokenId` in the error response
2. If the existing record is correct, no action is needed
3. If the existing record is wrong, revoke it (see [Corrections and Re-issuing](#corrections-and-re-issuing)) and re-issue
4. Document the revocation reason
5. Notify the patient if needed

### "Patient Not Allowlisted" / "Consent Required"

**Problem**: You see `PATIENT_NOT_ALLOWLISTED`, `CONSENT_REQUIRED`, or `CONSENT_REVOKED` (HTTP 403).

**Solution**:
1. Confirm the patient wallet address is correct
2. Ask the patient to complete allowlist onboarding if not allowlisted
3. Ask the patient to grant or re-grant consent
4. Retry the issuance once both checks pass

### "Record Limit Exceeded"

**Problem**: You see `RecordLimitExceeded` (HTTP 409).

**Solution**:
1. The patient already holds the maximum of 50 records
2. Revoke any records that are no longer needed (revoked records still count toward the cap)
3. Contact your VacciChain administrator if the patient genuinely needs more than 50 records

### "RPC Timeout" / "Contract Error"

**Problem**: You see `RPC_TIMEOUT` (HTTP 504) or `CONTRACT_ERROR` (HTTP 502).

**Solution**:
1. **Do not immediately retry** — the transaction may have landed
2. Check `GET /verify/:wallet` for the patient
3. If `status` is `valid`, the record was issued successfully
4. If `status` is `absent`, retry the issuance
5. If `status` is `unavailable` (HTTP 503), wait and check again
6. Escalate to support with the request ID if the problem persists

---

## Frequently Asked Questions

**Q: Can I modify a record after issuing?**  
A: No. Records are immutable on the blockchain. You must revoke and re-issue if changes are needed.

**Q: How long does it take to issue a record?**  
A: Usually 5-10 seconds. The blockchain confirms the transaction automatically.

**Q: Can patients see who issued their records?**  
A: Yes. The issuer address is visible on the blockchain. This is intentional for transparency.

**Q: What if a patient loses their wallet?**  
A: The record remains on the blockchain. If they restore their wallet with their recovery phrase, they'll have access again.

**Q: Can I issue records in bulk?**  
A: Currently, records are issued one at a time. Contact your administrator about bulk issuance features.

**Q: How do I verify a patient's records?**  
A: Use the public verification endpoint or ask the patient to share their verification link.

**Q: What happens if I revoke a record?**  
A: The record is marked as revoked on the blockchain. It will no longer appear in patient verification.

**Q: Can I see records issued by other providers?**  
A: No. You can only see records you've issued. This protects patient privacy.

**Q: Can I approve my own issuer application?**  
A: No. Only VacciChain administrators can approve or reject issuer applications. Every transition is logged with the administrator's address and a timestamp.

**Q: What happens if my application is rejected?**  
A: You cannot issue records while rejected. Contact your VacciChain administrator to understand the reason and discuss next steps.

---

## Compliance and Regulations

### Data Protection

- VacciChain complies with HIPAA and GDPR requirements
- Patient data is encrypted and only accessible to the patient
- Audit logs are maintained for compliance

### Record Retention

- Records are permanent on the blockchain
- You cannot delete records (only revoke)
- Maintain local backups for your records

### Reporting

- Export records regularly for your records
- Report any suspicious activity to administrators
- Maintain compliance with local regulations

---

## Getting Help

- **Email**: support@vaccichain.example.com
- **Discord**: [Join our community](https://discord.gg/vaccichain)
- **GitHub Issues**: [Report a bug](https://github.com/dev-fatima-24/VacciChain/issues)
- **Administrator**: Contact your VacciChain administrator for authorization issues
- **Troubleshooting**: [docs/troubleshooting.md](./troubleshooting.md)
- **Integration Guide**: [docs/integration-guide.md](./integration-guide.md)

---

## Next Steps

- [View the Patient Guide](./user-guide-patient.md) to understand the patient experience
- [Learn about Stellar](https://developers.stellar.org/learn) for technical details
- [Review the API Documentation](../README.md#backend-api) for integration details
