# Contract Deployment, Upgrade and Rollback Runbook

One place for **how the VacciChain contract gets reviewed, deployed, upgraded, verified and recovered** on testnet and mainnet, who must approve each step, who holds which key, and which actions cannot be undone. It consolidates and cross-checks the existing documents:

| Document | Use it for |
|---|---|
| [contract-release-checklist.md](contract-release-checklist.md) | The go/no-go gates and sign-off tables for a release |
| [contract-upgrade.md](contract-upgrade.md) | Upgrade mechanics, schema versioning, unsupported-path recovery |
| [mainnet-launch.md](mainnet-launch.md) | Mainnet launch phases, approvals and the rollback plan |
| [mainnet-verification-package.md](mainnet-verification-package.md) | What to publish so a third party can verify the mainnet deployment |
| [admin-multisig.md](admin-multisig.md) | The deployed signer set and threshold |
| [deployment.md](deployment.md) | Application (backend, frontend, infrastructure) deployment |
| [../contracts/MIGRATION.md](../contracts/MIGRATION.md) | Storage-schema evolution rules |

> Commands below are copied from, or checked against, `contracts/Makefile` and `.github/workflows/deploy.yml`. Placeholders are written `<LIKE_THIS>`. Where an existing document disagrees with the Makefile, see [Known documentation gaps](#8-known-documentation-gaps).

## 1. Roles, approvers and key custody

| Role | Responsibility | Key / access held |
|---|---|---|
| **Proposer** (maintainer) | Opens the PR with the source change and completed checklist, references the release tag | No admin key needed |
| **Approvers** (at least two maintainers, one a contract owner) | Review the PR and the built WASM hash. The admin-key holder **may not approve their own change** | None |
| **Admin-key holder / Key custodian** | Signs `initialize`, `upgrade`, `pause`/`unpause` and admin transfer, only after the approvals above | The contract admin key (`ADMIN_SECRET_KEY`) |
| **Security lead** | Runs the key ceremony, signs the Admin-Key Handling Gate | Custody process, not day-to-day signing |
| **Independent verification reviewer** | Rebuilds the WASM from the tag and checks it against the chain ([mainnet-verification-package.md](mainnet-verification-package.md)). Must not be the deployer | None |

Key custody rules (from [mainnet-launch.md](mainnet-launch.md) and the [release checklist](contract-release-checklist.md#6-admin-key-handling-gate)):

- The mainnet admin key is generated in a **hardware wallet or air-gapped machine**, backed up encrypted in a secure vault, and **never** stored in source control, CI logs or plain-text files.
- Admin operations on mainnet go through the **multisig** described in [admin-multisig.md](admin-multisig.md). The contract itself only calls `require_auth()` on a single admin address, so the multisig must be implemented at the Stellar account level; the backend multisig middleware does not protect direct contract calls.
- Testnet and mainnet use **separate** keys. Testnet keys are held as the `testnet` environment secrets and mainnet keys as the `mainnet` environment secrets of the repository (`TESTNET_ADMIN_SECRET_KEY`, `MAINNET_ADMIN_SECRET_KEY`, and the matching `*_ADMIN_PUBLIC_KEY`).
- **Loss of the admin key means loss of control** of the contract: there is no recovery path in the contract for `upgrade`, `pause` or `unpause`. Keep the documented backup and key-rotation procedure ([secrets-management.md](secrets-management.md)).
- Prefer environment variables or a Stellar CLI identity over typing the secret into a command line: secrets in shell arguments can end up in shell history and process lists.

## 2. Network identifiers

| | Testnet | Mainnet |
|---|---|---|
| RPC URL (Makefile default) | `https://soroban-testnet.stellar.org` | `https://soroban-mainnet.stellar.org` |
| Network passphrase | `Test SDF Network ; September 2015` | `Public Global Stellar Network ; September 2015` |
| Funding | Friendbot | Real XLM; every transaction costs fees |
| Explorer | https://stellar.expert/explorer/testnet | https://stellar.expert/explorer/public |

`make deploy` and `make smoke-test` refuse to run without an explicit `NETWORK=testnet|mainnet`, refuse any other value, and (smoke test) check the actual network passphrase against the expected one. The `Deploy Contract` workflow takes the network as a required manual input; there are no implicit push deployments.

## 3. Review the artifact (before anything is deployed)

1. Work from the tagged, reviewed commit in a clean checkout, with the same Rust toolchain version as the release build and the committed `Cargo.lock` (see gap 5 below about toolchain pinning).
2. Build and hash:

   ```bash
   cd contracts
   make build-hash
   ```

   This builds with `--locked` and writes `artifact.sha256` (SHA-256 of `vaccichain.wasm`).
3. Rebuild on a second clean machine or CI run and confirm the hash is identical:

   ```bash
   make verify-hash
   ```

4. If a release manifest records the expected hash, check it:

   ```bash
   make verify-release RELEASE_MANIFEST=<PATH_TO_MANIFEST>
   ```

5. Complete the gates in [contract-release-checklist.md](contract-release-checklist.md) (security, resources, compatibility, artifact integrity, network identifiers, admin-key handling, verification, mainnet). Any contract change after the audit needs a re-audit of the changed code ([contract-upgrade.md](contract-upgrade.md#1-build-the-new-wasm)).
6. Record the WASM SHA-256 and the approvers in the PR. **A hash mismatch aborts the release.**

The CI `reproducible-wasm` job and the workflow's "Verify reproducible build hash" step enforce the same rebuild check automatically.

## 4. Deploy

### 4.1 Testnet (always first)

Preferred: run the **Deploy Contract** workflow (`.github/workflows/deploy.yml`) from the Actions tab with `network = testnet` and `action = auto`, `deploy` or `upgrade` (for an upgrade also set `target_contract`). The testnet job runs in the `testnet` environment, verifies artifact provenance, deploys, runs the smoke test and records the contract ID.

Manual equivalent from `contracts/` (set the secrets in your shell first, do not paste them into shared terminals):

```bash
make build
make deploy NETWORK=testnet ADMIN_SECRET_KEY=<TESTNET_ADMIN_SECRET_KEY>
```

`make deploy` deploys the WASM, runs `make smoke-test` (network passphrase, **on-chain WASM hash equals the local artifact**, and a `verify_vaccination` invocation) and writes `VACCINATIONS_CONTRACT_ID` to `../.env`. A smoke-test failure stops the deployment script.

Then initialize **once** with the admin address:

```bash
soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_SECRET_KEY> \
  --rpc-url https://soroban-testnet.stellar.org \
  --network-passphrase "Test SDF Network ; September 2015" \
  -- initialize --admin <ADMIN_PUBLIC_KEY>
```

Run the multisig drill (normal administration and signer-unavailable recovery) before mainnet:

```bash
make testnet-drill CONTRACT_ID=<CONTRACT_ID> ADMIN_SECRET_KEY=<ADMIN_SECRET_KEY> ADMIN_PUBLIC_KEY=<ADMIN_PUBLIC_KEY>
```

### 4.2 Mainnet

Preconditions (all enforced or required, see [mainnet-launch.md](mainnet-launch.md)):

- The same artifact has been deployed and verified on testnet, and the staging smoke tests passed (the mainnet job checks this).
- The mainnet release gate has a **recorded approval** (`MAINNET_RELEASE_APPROVAL`) and the expected identifiers (`MAINNET_CONTRACT_ID`); the workflow stops if either is unset or the network is not `mainnet`.
- Two reviewers and the independent verification reviewer are named in the [sign-off](mainnet-launch.md#sign-off).
- The admin key ceremony is done and the multisig is configured ([admin-multisig.md](admin-multisig.md)).

Run the **Deploy Contract** workflow with `network = mainnet` (the job runs in the `mainnet` GitHub environment; configure required reviewers on that environment so the run needs an explicit approval), or, from `contracts/`:

```bash
make deploy NETWORK=mainnet ADMIN_SECRET_KEY=<MAINNET_ADMIN_SECRET_KEY>
```

Immediately after:

1. `initialize` the contract (once) using the same pattern as testnet with the mainnet RPC URL and passphrase.
2. Record the contract ID, deployment transaction hash and WASM hash, and publish the verification package ([mainnet-verification-package.md](mainnet-verification-package.md)).
3. Have the independent reviewer execute the verification instructions and sign off.
4. Leave the issuer allowlist empty until the first issuer is approved through the multisig process.

Do not create a second production contract by accident: the workflow has an explicit `allow_second_production_contract` input for that, and its default is `false`.

## 5. Upgrade

The contract exposes `upgrade(new_wasm_hash)`, callable only by the stored admin (`require_auth`). It swaps the contract code in place, keeps all storage, and emits `ContractUpgraded`.

1. Complete [section 3](#3-review-the-artifact-before-anything-is-deployed) for the new build and get the two approvals.
2. Read the current schema version and compare it with the version the new WASM expects. Do **not** upgrade over an unsupported schema path (older without a migration, or newer):

   ```bash
   soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_SECRET_KEY> \
     --rpc-url <RPC_URL> --network-passphrase "<NETWORK_PASSPHRASE>" \
     -- schema_version
   ```

3. Upload the WASM and note the hash it prints:

   ```bash
   soroban contract upload --wasm target/wasm32-unknown-unknown/release/vaccichain.wasm \
     --source <ADMIN_SECRET_KEY> --rpc-url <RPC_URL> --network-passphrase "<NETWORK_PASSPHRASE>"
   ```

4. Confirm the printed hash equals the reviewed hash from the PR.
5. **Record the currently deployed WASM hash as the rollback target** before changing anything.
6. Invoke the upgrade (testnet first, then mainnet after the checks below):

   ```bash
   soroban contract invoke --id <CONTRACT_ID> --source <ADMIN_SECRET_KEY> \
     --rpc-url <RPC_URL> --network-passphrase "<NETWORK_PASSPHRASE>" \
     -- upgrade --new_wasm_hash <NEW_WASM_HASH>
   ```

Or use the workflow with `action = upgrade` and `target_contract = <CONTRACT_ID>`.

### 5.1 Verify an upgrade

1. The `ContractUpgraded` event (new hash, admin, timestamp) was emitted: `soroban events --id <CONTRACT_ID> --rpc-url <RPC_URL> --network-passphrase "<NETWORK_PASSPHRASE>"`.
2. `schema_version` returns the expected value.
3. The on-chain code matches the reviewed artifact: `make smoke-test NETWORK=<testnet|mainnet> CONTRACT_ID=<CONTRACT_ID> ADMIN_SECRET_KEY=<ADMIN_SECRET_KEY> ADMIN_PUBLIC_KEY=<ADMIN_PUBLIC_KEY>` (it compares the fetched WASM hash with the local `vaccichain.wasm`, so build that exact artifact locally first).
4. Spot-check `verify_vaccination` for known wallets, and (testnet) run a test mint.
5. Update the deployment manifest with the new hash so CI classifies later runs as upgrade/no-op rather than deploy.

## 6. Rollback and recovery

**There is no built-in rollback.** `update_current_contract_wasm` is forward-only. "Rolling back" means upgrading again to a previously reviewed WASM hash. That has consequences:

| Situation | What to do | Limits |
|---|---|---|
| Faulty release found **before** it is used on mainnet | Do not deploy it. Fix forward on testnet | Nothing to undo |
| Contract misbehaving after upgrade | **`pause`** (admin) so state-changing calls return `ContractPaused`, then diagnose. `unpause` after the fix | Reads such as `verify_vaccination` keep working; pause needs the admin key |
| Need to return to the previous code | Re-upload the recorded previous WASM (if needed) and call `upgrade` with its hash. Requires the **same approvals** as any upgrade | The previous hash must be known; the previous WASM must be able to read the state written by the faulty version |
| Upgrade hit an unsupported schema path | The new WASM must fail *before* writing storage (`SchemaVersionMismatch`). Confirm no `ContractUpgraded`-related state change, then follow [contract-upgrade.md](contract-upgrade.md#recovery-plan-for-an-unsupported-upgrade) | Only safe if no partial migration was written |
| Wrong admin proposed | `propose_admin` / `accept_admin` / `cancel_admin` have a 1-hour minimum delay and 24-hour expiry; cancel with `cancel_admin` | Once `accept_admin` succeeds the old admin has no authority |
| Backend/frontend problems | Redeploy the previous stable application versions ([mainnet-launch.md](mainnet-launch.md#rollback-plan)); the contract is unaffected | Does not change on-chain data |

Rollback triggers (from [mainnet-launch.md](mainnet-launch.md#rollback-criteria)): data corruption, an exploited vulnerability, more than 30 minutes of unavailability, loss of records. Notify stakeholders within 15 minutes, stop issuing/revoking through the API, and write a post-mortem.

### 6.1 Non-reversible actions

Treat each of these as permanent. Get the required approval first.

| Action | Why it cannot be undone |
|---|---|
| **Deploying a contract** | The contract ID is permanent; an abandoned deployment still exists |
| **`initialize`** | Guarded by a one-time flag; a second call fails (`AlreadyInitialized`). A wrong admin must be fixed with the admin-transfer procedure, not re-initialization |
| **Minting a record** | Records live on a public, immutable ledger; they cannot be deleted, edited, transferred or burned |
| **Revoking a record** | Irreversible; a revoked record can never be un-revoked or re-revoked |
| **Upgrading the contract** | Forward-only; storage written by the new code stays |
| **Accepting an admin transfer** | The previous admin immediately loses authority |
| **Losing or leaking the admin key** | No recovery or invalidation is built into the contract; leaked keys require migrating to a new contract and users |
| **Any mainnet transaction** | Fees are not refundable |

### 6.2 State lifetime

Persistent contract entries are extended on write (`PERSISTENT_TTL_THRESHOLD` 518,400 ledgers, extended to `PERSISTENT_TTL_EXTEND_TO` 6,307,200 ledgers, roughly 30 days and 1 year at 5 s per ledger). Plan periodic reads or writes so long-lived state does not expire; see the contract constants for the exact values.

## 7. Release record (copy into the release PR)

| Item | Value |
|---|---|
| Release tag / commit | |
| Network | testnet / mainnet |
| WASM SHA-256 (local and reproduced) | |
| Previous WASM hash (rollback target) | |
| New WASM hash (on-chain) | |
| Contract ID | |
| Deployment / upgrade transaction hash | |
| Approvers (two maintainers) | |
| Admin-key signer(s) | |
| Independent verification reviewer | |
| Smoke test and drill results | |

## 8. Known documentation gaps

Found while cross-checking this runbook; none are changed here.

1. **WASM file name.** `contracts/Makefile` builds and hashes `vaccichain.wasm`; [contract-upgrade.md](contract-upgrade.md) uses `vacci_chain.wasm`. This runbook follows the Makefile. The crate name in `contracts/Cargo.toml` is `vaccichain`, so `vaccichain.wasm` is correct.
2. **`make testnet-drill`** calls `./scripts/testnet_drill.sh` relative to `contracts/`, but that script is not present in the repository tree. Add it or update the target before relying on the drill.
3. **`make deploy` does not call `initialize`.** Initialization is a separate manual step (section 4), which is easy to forget; the deploy workflow's smoke test calls `verify_vaccination` only.
4. [contract-upgrade.md](contract-upgrade.md) mentions `contracts/vacci-chain/src/migration_tests.rs` and a `deployments/<network>.json` manifest; neither path exists in the repository at the time of writing.
5. The Makefile comments say the toolchain is pinned through `rust-toolchain.toml`, but no such file exists in the repository. Reproducibility currently relies on `Cargo.lock` plus whatever toolchain the build environment installs; record the `rustc` version in the release record.
