# Public Verification: What It Proves, What It Does Not, and Privacy

VacciChain lets anyone check the vaccination status of a Stellar wallet through the public endpoint `GET /v1/verify/public/:wallet` (no login), through the authenticated endpoints (`GET /v1/verify/:wallet`, `POST /v1/verify/batch`), or by calling the contract directly. This page explains how far to trust a result, what a lookup reveals, and how the data relates to the contract fields and the retention policy.

> **VacciChain is not a medical or legal service.** A verification result reports what is recorded on a public ledger. It is not medical advice, a diagnosis, a statement about immunity or health, or a determination that a person satisfies any law, regulation, employer, venue or border requirement. Organizations that use results are responsible for how they interpret and act on them, and should take their own medical and legal advice.

For the request/response format see [PUBLIC_VERIFY_ENDPOINT.md](../backend/PUBLIC_VERIFY_ENDPOINT.md) and [api-reference.md](api-reference.md); for who may call which endpoint see [api-authorization-matrix.md](api-authorization-matrix.md).

## 1. What a verification result proves

A `valid` result means that, at the time of the read, the contract held at least one **non-revoked** vaccination record for that wallet address, and:

- the record was created by the contract's `mint_vaccination` function, so the minting address was on the contract's authorized-issuer allowlist **at mint time**;
- the record is bound to the wallet and cannot be transferred, approved away, clawed back or burned (the token is soulbound, see [ADR 002](adr/002-soulbound-token-design.md));
- the record has not been revoked by its issuer or the contract admin. Revocation is permanent and irreversible.

Each record is individually checkable: anyone can read the same data from the contract (`verify_vaccination`, `verify_vaccination_status`) without trusting VacciChain's API.

### Verification statuses

| `status` | Meaning | Must **not** be read as |
|---|---|---|
| `valid` | At least one non-revoked record exists | Proof of immunity or of identity |
| `revoked` | Records exist, but all are revoked | Proof the person was never vaccinated |
| `absent` | No record exists for this wallet | Proof the person is unvaccinated |
| `unavailable` | The data could not be read (RPC or contract failure, timeout) | Any result at all, positive or negative |

`unavailable` is never collapsed into `valid` or `absent`: present it as "could not be determined".

## 2. What it does not prove

| Not proven | Why |
|---|---|
| **Who the wallet holder is.** | A wallet is a pseudonymous key. The chain stores no name, date of birth or identity document. Whoever presents a wallet address may not be its owner. Possession of the key has to be shown separately (for example with a SEP-10 signature, see [sep10-auth.md](sep10-auth.md)); a lookup by address alone shows nothing about the person presenting it |
| **That the vaccination actually happened as recorded.** | The contract trusts the issuer. Correctness of `vaccine_name`, `date_administered` and the dose fields depends on the issuer's own clinical records and process |
| **That the issuer is still legitimate today.** | Issuer authorization is checked when the record is minted. Revoking an issuer does not automatically revoke records it already minted; revoke those records explicitly if needed |
| **Immunity, protection, validity period or medical fitness.** | No clinical rules (booster intervals, expiry, variants) are applied. The contract only stores dates and dose numbers |
| **That the person meets a legal or contractual requirement.** | Rules differ by jurisdiction and over time; VacciChain does not encode them and issues no certificate recognized by a government |
| **Completeness.** | A person may have been vaccinated without any on-chain record (`absent`), or have records under another wallet |
| **Freshness.** | Results can be up to about 60 seconds old because the backend caches per wallet, and reflect the ledger as seen by the RPC provider at that moment |
| **Absence of coercion or sharing.** | A holder can hand over a wallet address; nothing stops someone showing a record that is not theirs |

Integrators should treat the result as one input in a verification process (for example together with a signed challenge from the holder and an identity check done by their own staff), never as the whole decision.

## 3. Privacy implications of public queries

### 3.1 What is public

The contract state is on a public ledger. Anyone who knows a wallet address can read every record for it, without any VacciChain account, by calling the contract through any Stellar RPC node. The VacciChain API is a convenience layer, not an access control layer. Disabling or restricting the API does not hide on-chain data.

### 3.2 Who learns what when a lookup is made

| Party | What they can learn |
|---|---|
| The **verifier** (caller) | The record fields returned (section 4) for the wallet they asked about |
| The **VacciChain backend** | The wallet looked up and the caller's address. For the public endpoint the audit entry is `verify.public_lookup` with `actor` = client IP, `target` = wallet, `result`, and `meta.ip`; authenticated calls record the user wallet or API-key id instead. Rate limiting also uses a client identifier |
| The **RPC provider** and network intermediaries | The wallet being queried and the time of the query |
| **Anyone on the ledger** | Mint and revoke transactions and events are public and permanent; their timing can be correlated |
| **Third parties** | If someone links a wallet to a real person, all of that wallet's records become attributable to that person |

Consequences to communicate to patients and verifiers:

- A lookup reveals that **someone is interested in that wallet**. Verifiers should not log or share wallet-to-person mappings beyond what their purpose requires.
- Responses are cached for 60 seconds, and the public endpoint is rate limited, to bound load; neither is a privacy control.
- Batch endpoints let a caller check many wallets at once. They are bounded (50 wallets via the API) but allow enumeration of known addresses.
- Using one wallet for VacciChain and other on-chain activity increases linkability; patients should use a dedicated wallet.

The residual linkability risks (wallet correlation, timing, sequential token ids, issuer linkage, revocation signalling) are described in [privacy-policy.md](privacy-policy.md#212-residual-linkability-risks) and must be disclosed to patients at enrolment.

### 3.3 Consent

The patient allowlist and consent flow ([ADR 005](adr/005-patient-allowlist.md)) control whether an issuer may mint for a wallet. They do **not** hide existing records from readers, and revoking consent does not remove records already issued on-chain. Say this to patients explicitly before they consent.

## 4. Alignment with contract fields

The table maps what the contract stores to what the endpoints return, and the privacy classification from [privacy-policy.md](privacy-policy.md#211-on-chain-field-policy-privacy-safe-schema) and `contracts/src/storage.rs`.

| Contract field (`VaccinationRecord`) | Public endpoint | Class | Notes |
|---|---|---|---|
| `token_id` | `token_id` | Pseudonymous | Sequential: reveals issuance volume and order |
| `patient` | `wallet` (request/response level) | Pseudonymous | The record holder's address |
| `vaccine_name` | `vaccine_name` | Public-safe | Bounded; no free text or clinical notes |
| `date_administered` | `date_administered` | Public-safe (date only) | No time of day and no location |
| `issuer` | not returned by the public endpoint | Pseudonymous | Available from the contract and authenticated responses |
| `timestamp` | not returned by the public endpoint | Public-safe | Mint time; correlatable with other activity |
| `schema_version` | not returned | Public-safe | Used for compatibility ([MIGRATION.md](../contracts/MIGRATION.md)) |
| `revoked` | `revoked` | Public-safe | Per-record revocation flag |
| `revoked_at` | not returned | Public-safe | Ledger time of revocation |
| `dose_number`, `dose_series` | `dose_number`, `dose_series` | Public-safe | `None` for single-dose or legacy records |

Never present on-chain or in public responses: names, contact details, government identifiers, dates of birth, lot numbers, clinician or site names, diagnoses, free-text notes ([privacy-policy.md](privacy-policy.md#211-on-chain-field-policy-privacy-safe-schema)). Any new field requires a privacy review before it is added to the contract or the response.

The authenticated endpoints add `vaccinated`, `record_count`, and the other fields described in [PUBLIC_VERIFY_ENDPOINT.md](../backend/PUBLIC_VERIFY_ENDPOINT.md). Response size is bounded per page, and results beyond the bound are marked `truncated`.

## 5. Retention and deletion

| Data | Where | Retention | Can the subject have it erased? |
|---|---|---|---|
| Vaccination records, issuer registry, events | Stellar/Soroban ledger | Permanent by design | **No.** Records can be *revoked* (invalidated), but the pseudonymous entry stays on-chain forever |
| Verification cache | Backend memory | 60 seconds | Expires automatically |
| Audit log (includes `verify.public_lookup` entries: client IP and wallet) | `AUDIT_LOG_PATH` | 2 years, then purged; compliance-flagged entries are exempt | Via the retention process; see [privacy-policy.md](privacy-policy.md#3-off-chain-data-classes-retention--deletion-constraints) |
| Indexer database | `DATABASE_PATH` | Rebuildable cache of public chain data | Per-wallet purge job; never affects on-chain data |
| Consent and allowlist records | Backend store | See [privacy-policy.md](privacy-policy.md#25-consent--allowlist-records) | Consent can be revoked; revocation stops future issuance only |

Because on-chain data is permanent, the "right to erasure" cannot be satisfied for ledger data, so patients must be told this before a record is issued. Off-chain copies that the project controls follow the retention schedule above, and that schedule still requires review by qualified legal/compliance advisors before mainnet launch ([privacy-policy.md](privacy-policy.md)).

## 6. Guidance for integrators

1. Branch on `status`; never use `verified` alone, and never display `absent`/`unavailable` as "not vaccinated".
2. Show the wording "recorded on-chain" rather than "immune", "safe" or "certified".
3. Do not store more than you need (ideally the status and a timestamp), and do not publish wallet-to-person mappings.
4. Combine the result with proof that the presenter controls the wallet, and with your own identity check.
5. Tell users what is looked up, why, and for how long you keep it; keep your own logs under a retention period that you can defend.
6. Take your own medical and legal advice on how to apply results in your setting.
