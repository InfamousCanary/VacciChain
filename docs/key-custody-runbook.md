# Key Custody and Emergency Rotation Runbook

> **Audience:** Backend operators, issuer operators, admins, and security/on-call.
> **Scope:** SEP-10 signing keys, JWT signing keys, issuer keys, admin keys, and cloud secrets.
> **Related docs:** [JWT key rotation](./jwt-key-rotation.md) · [Secrets management](./secrets-management.md) · [SEP-10 auth](./sep10-auth.md) · [Admin multisig](./admin-multisig.md) · [Deployment](./deployment.md) · [Staging environment](./staging-environment.md)

This runbook consolidates custody, rotation, and compromise-response procedures for every key and secret used by the platform. It defines **who owns each key**, **where it lives**, **how often it rotates**, **what to do on compromise**, and **how to verify** the change. It also defines role separation and a repeatable non-production exercise that proves the runbook works without ever exposing secret values.

---

## 1. Principles

1. **Least privilege.** No single person holds both the ability to change a key and the ability to approve that change.
2. **Two-person rule for production.** Production key rotations and emergency revocations require two operators from different roles (see §2).
3. **Secrets never leave their store.** Secret values are read only by the workload that needs them, at runtime. They are never pasted into tickets, chat, logs, CI output, or this document.
4. **Everything is verifiable.** Every rotation ends with an observable verification step (health check, signature check, or audit-log entry).
5. **Rotate on schedule and on suspicion.** Scheduled rotation is the baseline; any suspected exposure triggers the emergency path in §5 immediately.
6. **Redacted by default.** Examples and exercise records use placeholders such as `<REDACTED>`, `key-id-only`, or fingerprints — never real values.

---

## 2. Roles and Separation of Duties

| Role | Responsibilities | Must NOT be able to |
| --- | --- | --- |
| **Admin** | Manage admin multisig signers, approve production rotations, grant/revoke operator access. | Read raw secret values from the secret store; sign SEP-10 challenges. |
| **Issuer operator** | Custody and rotation of issuer keys; authorize asset issuance settings. | Approve their own key changes; modify backend JWT keys; read cloud secret values. |
| **Backend operator** | Deploy services, rotate JWT signing keys, operate the SEP-10 signing service, run verification checks. | Change issuer keys; alter admin multisig signers; approve their own production changes. |
| **Security / on-call** | Detect and triage compromise, declare incidents, coordinate emergency rotation, hold break-glass approval. | Perform routine rotations alone; silently read secret values outside an incident. |

**Separation rules**

- **Admin ≠ Backend operator.** The person who can grant access cannot also use it to rotate keys unilaterally.
- **Issuer operator ≠ Admin.** Issuer key changes require an admin approval (two-person rule).
- **Backend operator ≠ Security/on-call approver.** Emergency rotations are requested by backend/issuer and approved by security/on-call.
- **Break-glass access** (emergency read of a secret) is granted by security/on-call, time-boxed, logged, and reviewed within 24 hours.

See [Admin multisig](./admin-multisig.md) for signer thresholds and approval flows.

---

## 3. Key Inventory and Custody Table

| Key / Secret | Owner role | Storage location | Rotation frequency | Compromise response | Verification step |
| --- | --- | --- | --- | --- | --- |
| **SEP-10 signing key** (server keypair that signs challenges) | Backend operator | KMS/HSM-backed secret (see [Secrets management](./secrets-management.md)); public key published in `/.well-known/stellar.toml` `SIGNING_KEY` | Every 90 days, or immediately on suspicion | Revoke old key, publish new `SIGNING_KEY`, invalidate outstanding challenges, force re-auth | Fetch `/.well-known/stellar.toml`, confirm `SIGNING_KEY` matches new public key; complete a SEP-10 challenge/verify round-trip ([SEP-10 auth](./sep10-auth.md)) |
| **JWT signing key** (access/refresh token signing) | Backend operator | Secret manager, injected at runtime; key ID (`kid`) in JWT header | Every 30 days (overlap window per [JWT key rotation](./jwt-key-rotation.md)) | Rotate immediately, keep old key only for verification until tokens expire, shorten TTL, revoke sessions | New tokens carry new `kid`; old tokens still verify during overlap; expired tokens rejected after cutoff |
| **Issuer key** (Stellar account key that issues assets) | Issuer operator | Hardware wallet / HSM; never in application runtime; public key in `stellar.toml` `ISSUER` | Every 180 days, or on any signer change | Freeze asset, rotate issuer account/signers via multisig, update `stellar.toml`, notify holders | Confirm `ISSUER` in `stellar.toml`; verify on-chain signer set and thresholds; test a small issuance in staging |
| **Admin key** (multisig signer for admin actions) | Admin | Hardware wallet / HSM per signer; threshold enforced on-chain | Every 180 days, or on signer offboarding | Remove compromised signer via remaining threshold, add replacement, re-verify threshold | On-chain signer list and thresholds match expected config ([Admin multisig](./admin-multisig.md)); a test admin action succeeds only with threshold signatures |
| **Cloud secrets** (DB creds, API keys, webhook secrets, etc.) | Backend operator (custody) + Security/on-call (approval) | Cloud secret manager / vault; scoped IAM per service | Every 90 days, or immediately on leak | Rotate secret in store, redeploy/restart consumers, revoke old credential at provider | Service health check passes; provider confirms old credential revoked; audit log shows rotation by expected role |

> **Note:** Frequencies are maximums. Any suspected exposure shortens the interval to **immediately**.

---

## 4. Scheduled Rotation Procedure (Non-Emergency)

1. **Open a change record** naming the key, owner role, and planned window. Do not include secret values.
2. **Confirm role separation:** requester and approver are different roles (§2).
3. **Generate the new key/secret** inside the target store (KMS/HSM/secret manager). Never export raw values to a workstation.
4. **Stage the new key** alongside the old one where the system supports overlap (JWT `kid`, SEP-10 dual-publish, multisig signer addition).
5. **Deploy/activate** per [Deployment](./deployment.md).
6. **Run the verification step** from the table in §3 and record the result (pass/fail + timestamp + key ID/fingerprint only).
7. **Retire the old key** after the overlap window or token TTL has elapsed.
8. **Close the change record** with verification evidence (redacted).

---

## 5. Emergency Rotation Procedure (Compromise)

Trigger this path on any suspected or confirmed exposure.

1. **Declare incident.** Security/on-call opens an incident and assigns an incident commander.
2. **Contain.** Disable the affected credential at the provider/store if possible (revoke, freeze, disable signer). Do not wait for a full rotation plan.
3. **Notify owners.** Page the key's owner role (§3) and an approver from a different role.
4. **Rotate immediately** following §4 steps 3–6, skipping the normal overlap window where safe (prefer fail-closed over fail-open).
5. **Invalidate dependent artifacts:** outstanding SEP-10 challenges, active JWTs/sessions, cached secrets in running pods.
6. **Verify** using the table's verification step and confirm the old credential is rejected.
7. **Post-incident review** within 48 hours: root cause, blast radius, whether role separation held, and runbook updates.

**Break-glass:** If the owner is unavailable, security/on-call may grant time-boxed break-glass access. Every use is logged and reviewed within 24 hours.

---

## 6. Non-Production Exercise Procedure

Run this exercise in the **staging environment** (see [Staging environment](./staging-environment.md)) at least **quarterly** and after any runbook change. The goal is to prove the runbook end-to-end **without exposing secret values**.

### 6.1 Preconditions

- Staging environment is isolated from production credentials.
- All exercise keys/secrets are **staging-only** and clearly labeled.
- Participants cover at least two distinct roles from §2.
- A shared exercise log is open (values redacted).

### 6.2 Steps

1. **Pick one key per category** (SEP-10, JWT, issuer, admin, cloud secret) to exercise, or rotate through categories across quarters.
2. **Record the starting state** using identifiers only — e.g. key ID, public key, fingerprint, or `kid`. Never record secret values.
3. **Execute the scheduled rotation procedure (§4)** for each selected key in staging.
4. **Execute one emergency rotation (§5)** for a single key to rehearse the compromise path, including containment and break-glass logging.
5. **Run the verification step** from §3 for each key and record pass/fail.
6. **Confirm role separation** was enforced (requester ≠ approver) and note any exceptions.
7. **Confirm no secret values leaked** into logs, tickets, chat, or CI output (grep the exercise log for placeholder patterns and confirm only redacted identifiers appear).

### 6.3 Exercise Record Template

Copy this template into the exercise log. Replace bracketed fields; **never paste secret values**.

```text
Exercise date:            <YYYY-MM-DD>
Environment:              staging
Participants (roles):     <admin>, <issuer operator>, <backend operator>, <security/on-call>
Incident commander:       <role>

Key exercised:            <SEP-10 | JWT | issuer | admin | cloud secret>
Identifier before:        <key-id / public key / kid / fingerprint>
Identifier after:         <key-id / public key / kid / fingerprint>
Rotation type:            <scheduled | emergency>
Requester role:           <role>
Approver role:            <role>   (must differ from requester)
Verification step:        <describe check performed>
Verification result:      <PASS | FAIL>
Old credential rejected:  <yes | no | n/a>
Secret values exposed:    NO (confirmed by log review)
Notes / follow-ups:       <redacted observations>
```

### 6.4 Acceptance for the exercise

- All selected keys rotated and verified **PASS**.
- Emergency path rehearsed at least once.
- Role separation confirmed for every rotation.
- Log review confirms **no secret values** were exposed.
- Any gaps found are filed as follow-up issues and reflected in this runbook.

---

## 7. Verification Reference

| Check | How to verify (no secret values) |
| --- | --- |
| SEP-10 key | `stellar.toml` `SIGNING_KEY` matches new public key; challenge/verify round-trip succeeds. |
| JWT key | New tokens show new `kid`; old tokens verify during overlap; expired tokens rejected. |
| Issuer key | `stellar.toml` `ISSUER` matches; on-chain signer set/thresholds correct; staging issuance works. |
| Admin key | On-chain signer list/thresholds match config; test admin action requires threshold signatures. |
| Cloud secret | Service health check passes; provider confirms old credential revoked; audit log shows expected role. |

---

## 8. Related Documentation

- [JWT key rotation](./jwt-key-rotation.md) — overlap windows, `kid` handling, session invalidation.
- [Secrets management](./secrets-management.md) — secret store layout, IAM scoping, injection at runtime.
- [SEP-10 auth](./sep10-auth.md) — challenge/verify flow and `SIGNING_KEY` publication.
- [Admin multisig](./admin-multisig.md) — signer thresholds and approval flows.
- [Deployment](./deployment.md) — how rotated keys/secrets are rolled out.
- [Staging environment](./staging-environment.md) — isolated environment for the exercise procedure.