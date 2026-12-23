# Cross-service definition of done

The author traces the user journey across affected services and completes the
[PR template](../.github/pull_request_template.md). Link evidence per row or
write **N/A** with a reason. Use **Pending** for missing evidence. The reviewer
checks linked dependencies and approvals before merge. Keep release-only work
on an owned, blocking [launch item](launch-readiness.md) until verified.

| Area | Evidence required when affected |
| --- | --- |
| API, workers and analytics | Document payloads, errors and permissions. Show old and new clients can coexist or specify deployment order. Check retries and duplicate requests. |
| UI | Show loading, empty, success and error states, keyboard navigation, accessible announcements and locale coverage. |
| Soroban | Review authorization, storage, events and client bindings. Link testnet results and the [release checklist](contract-release-checklist.md). |
| Migrations | Record upgrade order, backfill checks, backup and tested restore or forward repair. Flag irreversible writes before deployment. |
| Tests | Link unit and integration results plus an end-to-end success and failure case across changed boundaries. Use synthetic records. Include commands and any skipped checks. |
| Security and privacy | Changes to authentication, roles, signing, secrets or trust boundaries require security review and a [threat model](security/threat-model.md) check. Changes to patient data, consent, retention, exports, telemetry or immutable fields require privacy review. Record named reviewers and decisions. Redact evidence. |
| Documentation | Update affected API examples, user guidance, configuration and runbooks. Link changes and note any breaking behavior. |
| Observability | Identify a signal for success and failure, alert threshold, responder and runbook. Verify logs omit identifiers and credentials. |
| Rollout | Name the release owner, dependencies, staging smoke check, rollout order, stop condition and rollback or recovery steps. |

For example, a consent change needs a denied API request, a corresponding UI
state, and verification that a revoked record cannot leak through analytics,
contract events or logs. A passing UI test alone leaves that review pending.
