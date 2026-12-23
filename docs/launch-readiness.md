# Launch readiness and backlog review

**Decision proposed on 2026-12-23 — hold mainnet.** The [review register](backlog-review.csv)
maps all 250 source items to existing [tracker issues](https://github.com/ZainabJane/VacciChain/issues).
There are 153 closed and 97 open, including 19 open Critical and 35 open High.
No source item needs a new issue. No tracker milestones were set in the snapshot.

## Owner decisions (#247)

Use the [roadmap](roadmap.md) response times and priorities. Confirm the listed
assignees have capacity and obtain security, privacy and production owner
acknowledgement before scheduling features. Resolve conflicting dependencies
first, then prioritize exposure to patient data, unauthorized actions and
blocked user journeys. Escalate unavailable owners to the maintainer.

For each issue, record the following in its thread and link the decision in
the register's owner_review field before applying tracker changes.

> Source ID · decision (accept, reprioritize, split or close) · owner and date ·
> user impact and risk · reason · capacity · milestone · evidence or related issues

Closed rows preserve tracker status. Open rows are proposals pending owner
review. For #247, confirm decisions before finalizing #249 and #250. Promote
#247 and #250 to High to prevent scheduling unreviewed work, #128 because
#132 depends on environment parity, and #230 because #244 needs record history.
This gives 58 proposed blockers and 39 deferred open items.

## Import reconciliation (#250)

The register uses VC-001 through VC-250 in source order. It separates actual
tracker labels from normalized source tags and the proposed priority label.
Use Small, Medium or Large for effort. Preserve existing campaign labels.
The review path points to relevant code, tests or documentation at
[the reviewed revision](https://github.com/ZainabJane/VacciChain/tree/78ce81eab64cdcb4d3145165b23c875a8b8bc25d).
It is a starting point for checking the exit criteria. File presence and
merged PRs alone cannot establish that every criterion passes.

- Reuse the issue URL for every exact source match. Related PRs are review
  leads. Check their current status before starting another implementation.
- Keep #179 and #218 linked. Use #179 for plan fixtures and #218 for security
  assertions. Reuse the same failing plan instead of writing it twice.
- Keep #191 and #206 linked for header design and deployed behavior. Compare
  the repository's PR_DESCRIPTION_SECURITY_HEADERS.md with #206 and
  PR_DESCRIPTION.md with #204 before duplicating hardening work.
- Keep #146, #187, #214 and #215 separate for inventory, minimization,
  jurisdiction review and immutable data impact. #224 owns correction policy
  and #244 owns visible replacement behavior.
- #223 has a [findings file](usability-findings.md) reporting zero completed
  sessions. Collect results there. The [SEP-10 review](security/sep10-review.md)
  alone does not establish an independent backend review for #186.

Before any further import, compare private project drafts with the register by
source ID, affected behavior and exit criteria. Private drafts were unavailable.
Link exact matches to the canonical issue, transfer unique criteria with their
original IDs, and obtain owner approval before closing duplicates. For a split,
link each child to the original ID. Never renumber subsequent items. Require a
documented gap against current code and drafts before creating anything.

## Release gates (#249)

Each table row links to its acceptance checklist. Both criteria in the
register's exit_criteria column must be evidenced by the assigned owner and
reviewed against the [definition of done](definition-of-done.md). The tables
group work by gate, not execution order. Complete prerequisites first and
carry unresolved gates forward.

1. Testnet requires a working authenticated mint and verification flow with
   denied replay, invalid claims and unauthorized access covered.
2. Staging requires parity checks, restore and incident evidence, transport and
   storage controls, and re-verification of security fixes on the release build.
3. Mainnet requires the [launch checklist](mainnet-launch.md), qualified review
   of jurisdiction and immutable data risks, and named approval under #220.
   Exclude unsupported compliance claims. Any unresolved Critical or High
   finding blocks release. The [verification package](mainnet-verification-package.md)
   for closed #100 still contains zero hashes. Require a real source revision,
   reproducible WASM digest and matching audit before deployment. Verify the
   actual deployment transaction and contract ID before opening traffic.

### v0.1 Testnet

| Priority | Blocker | Assigned owner | Source prerequisites |
| --- | --- | --- | --- |
| Critical | [#159 Add SEP-10 replay and concurrency integration tests](https://github.com/ZainabJane/VacciChain/issues/159) | @ochedev6789 | #46 |
| Critical | [#160 Test JWT rotation and revocation behavior end to end](https://github.com/ZainabJane/VacciChain/issues/160) | @ochedev6789 | #47 |
| Critical | [#161 Expand API authorization matrix tests](https://github.com/ZainabJane/VacciChain/issues/161) | @peterlegacy043 | #45 |
| Critical | [#210 Validate Stellar network and transaction replay boundaries](https://github.com/ZainabJane/VacciChain/issues/210) | @unixcherry | #46 |
| High | [#133 Replace placeholder API reference examples with tested contracts](https://github.com/ZainabJane/VacciChain/issues/133) | @elenajoyce | #43 |
| High | [#164 Add cross-service contract-to-API integration tests](https://github.com/ZainabJane/VacciChain/issues/164) | @peterlegacy043 | #99 |
| High | [#166 Add issuer mint journey end-to-end coverage](https://github.com/ZainabJane/VacciChain/issues/166) | @peterlegacy043 | #13, #26 |
| High | [#178 Add container integration tests using Docker Compose](https://github.com/ZainabJane/VacciChain/issues/178) | @georgeefaith | None |
| High | [#247 Prioritize backlog items through stakeholder triage](https://github.com/ZainabJane/VacciChain/issues/247) | @InfamousCanary | None |
| High | [#249 Create a prioritized launch readiness backlog](https://github.com/ZainabJane/VacciChain/issues/249) | @InfamousCanary | #247 |
| High | [#250 Review and deduplicate the imported issue backlog](https://github.com/ZainabJane/VacciChain/issues/250) | @InfamousCanary | #247 |

### v0.2 Staging

| Priority | Blocker | Assigned owner | Source prerequisites |
| --- | --- | --- | --- |
| Critical | [#146 Add a privacy data-flow and deletion map](https://github.com/ZainabJane/VacciChain/issues/146) | @margaretking76 | #53, #134 |
| Critical | [#153 Clarify regulatory and product claims in public documentation](https://github.com/ZainabJane/VacciChain/issues/153) | @mercyJJ | #134, #146 |
| Critical | [#180 Add release smoke tests for contract network identity](https://github.com/ZainabJane/VacciChain/issues/180) | @georgeefaith | #94 |
| Critical | [#185 Complete a system-wide security threat-model review](https://github.com/ZainabJane/VacciChain/issues/185) | @Hellenjoseph | None |
| Critical | [#186 Perform an independent backend authentication assessment](https://github.com/ZainabJane/VacciChain/issues/186) | @devUnixx | #46, #47 |
| Critical | [#187 Establish patient-data minimization policy](https://github.com/ZainabJane/VacciChain/issues/187) | @jaydenkalu | #76, #146 |
| Critical | [#188 Encrypt sensitive off-chain data at rest](https://github.com/ZainabJane/VacciChain/issues/188) | @Hellenjoseph | #52, #118 |
| Critical | [#189 Enforce encryption in transit between services](https://github.com/ZainabJane/VacciChain/issues/189) | @jaydenkalu | #112 |
| Critical | [#199 Verify AWS Secrets Manager IAM scope](https://github.com/ZainabJane/VacciChain/issues/199) | @jessicanath | None |
| Critical | [#207 Add authorization and audit controls to admin operations](https://github.com/ZainabJane/VacciChain/issues/207) | @Sammy-Samy | #45, #57 |
| Critical | [#208 Define and enforce patient consent as a security boundary](https://github.com/ZainabJane/VacciChain/issues/208) | @unixcherry | #98, #187 |
| High | [#128 Add environment parity checks](https://github.com/ZainabJane/VacciChain/issues/128) | @jonathansamuel11 | #111 |
| High | [#130 Add incident response and infrastructure recovery runbooks](https://github.com/ZainabJane/VacciChain/issues/130) | @jonathansamuel11 | #119, #125 |
| High | [#132 Maintain an accurate environment-variable reference](https://github.com/ZainabJane/VacciChain/issues/132) | @Gloriachinedu | #72, #128 |
| High | [#138 Publish the indexer consistency and recovery guide](https://github.com/ZainabJane/VacciChain/issues/138) | @jacobjacobb4242 | #69, #70 |
| High | [#162 Add database migration upgrade tests](https://github.com/ZainabJane/VacciChain/issues/162) | @ochedev6789 | #51 |
| High | [#163 Add indexer replay and reorg/finality tests](https://github.com/ZainabJane/VacciChain/issues/163) | @peterlegacy043 | #40 |
| High | [#179 Add Terraform plan policy tests](https://github.com/ZainabJane/VacciChain/issues/179) | @georgeefaith | #109, #115 |
| High | [#182 Define test data privacy and cleanup rules](https://github.com/ZainabJane/VacciChain/issues/182) | @Hellenjoseph | #146 |
| High | [#183 Add Python analytics auth and authorization tests](https://github.com/ZainabJane/VacciChain/issues/183) | @Hellenjoseph | None |
| High | [#190 Review CORS and credential policy for production origins](https://github.com/ZainabJane/VacciChain/issues/190) | @jaydenkalu | None |
| High | [#192 Add CSRF analysis for cookie and credentialed flows](https://github.com/ZainabJane/VacciChain/issues/192) | @jaydenkalu | #190 |
| High | [#195 Harden outbound alert webhook delivery](https://github.com/ZainabJane/VacciChain/issues/195) | @jessicanath | #194 |
| High | [#200 Add privacy-safe audit log access controls](https://github.com/ZainabJane/VacciChain/issues/200) | @katecatherina | #57, #187 |
| High | [#201 Add rate-limit and resource-exhaustion abuse testing](https://github.com/ZainabJane/VacciChain/issues/201) | @katecatherina | #55, #68 |
| High | [#202 Add dependency vulnerability response policy](https://github.com/ZainabJane/VacciChain/issues/202) | @devUnixx | None |
| High | [#203 Make dependency audit failures actionable and consistent](https://github.com/ZainabJane/VacciChain/issues/203) | @katecatherina | #202 |
| High | [#204 Add secret scanning to all branches and release artifacts](https://github.com/ZainabJane/VacciChain/issues/204) | @Sammy-Samy | None |
| High | [#205 Harden production container runtime settings](https://github.com/ZainabJane/VacciChain/issues/205) | @katecatherina | None |
| High | [#206 Review production HTTP security headers end to end](https://github.com/ZainabJane/VacciChain/issues/206) | @Sammy-Samy | #191 |
| High | [#209 Add security review for third-party verifier access](https://github.com/ZainabJane/VacciChain/issues/209) | @unixcherry | #66 |
| High | [#211 Review PDF and QR export data leakage](https://github.com/ZainabJane/VacciChain/issues/211) | @devUnixx | #31 |
| High | [#212 Add security incident logging for high-risk actions](https://github.com/ZainabJane/VacciChain/issues/212) | @devnWisdom | #57, #125 |
| High | [#216 Verify redaction across tracing, metrics, and crash reports](https://github.com/ZainabJane/VacciChain/issues/216) | @devnWisdom | #58, #62 |
| High | [#218 Add security policy tests for Terraform plans](https://github.com/ZainabJane/VacciChain/issues/218) | @becckyrebecca | #179 |
| High | [#219 Define secure disposal and demo reset procedures](https://github.com/ZainabJane/VacciChain/issues/219) | @becckyrebecca | #53, #182 |
| High | [#224 Define support and correction path for incorrect records](https://github.com/ZainabJane/VacciChain/issues/224) | @m03484422-max | #79, #142 |
| High | [#230 Add a patient-friendly record history timeline](https://github.com/ZainabJane/VacciChain/issues/230) | @Gina-georgina | #79, #44 |

### v1.0 Mainnet

| Priority | Blocker | Assigned owner | Source prerequisites |
| --- | --- | --- | --- |
| Critical | [#197 Use separate least-privilege Stellar keys per role and environment](https://github.com/ZainabJane/VacciChain/issues/197) | @jessicanath | #196 |
| Critical | [#214 Review data protection and jurisdictional compliance obligations](https://github.com/ZainabJane/VacciChain/issues/214) | @m03484422-max | #146, #153 |
| Critical | [#215 Add privacy impact assessment for immutable records](https://github.com/ZainabJane/VacciChain/issues/215) | @devnWisdom | #76, #214 |
| Critical | [#220 Conduct a pre-mainnet security readiness review](https://github.com/ZainabJane/VacciChain/issues/220) | @becckyrebecca | #73, #186, #214, #130 |
| High | [#198 Remove long-lived signing secrets from application tasks where possible](https://github.com/ZainabJane/VacciChain/issues/198) | @jessicanath | #197 |
| High | [#217 Add production access review and break-glass controls](https://github.com/ZainabJane/VacciChain/issues/217) | @becckyrebecca | #199 |
| High | [#225 Define patient account and lost-wallet recovery policy](https://github.com/ZainabJane/VacciChain/issues/225) | @Julianemeka | #143, #215 |
| High | [#242 Add demo environment safety labeling](https://github.com/ZainabJane/VacciChain/issues/242) | @m03484422-max | #94 |
| High | [#244 Define record correction and replacement user experience](https://github.com/ZainabJane/VacciChain/issues/244) | @Sabira2003 | #224, #230 |
