# Owner installation observation

Updated December 5, 2026 (America/Los_Angeles). This file preserves dated release acceptance separately from later installed-source observations. The December 5 sections record the bounded acceptance of the read-only MCP endpoint and source coverage calendar release, and the English-default web-only release. This documentation update performs no deployment, financial adoption or operating change. See the [2025 US federal comparison closeout](#2025-us-federal-comparison-closeout-december-3-2026) for the completed one-time comparison.

| Layer | Verified state | Interpretation |
| --- | --- | --- |
| Security source release | [#311](https://github.com/jack-h-park/personal-finance-observatory/pull/311) merged as `c1c4ffb739f62effb88b8f6791a8989bec754870` on November 13 local time | Both exact-head CI checks succeeded; package/lockfile and security assessment only |
| Security deployment | Next.js `15.5.28`, serving process `next-server (v15.5.28)`, build `4O1RLDxGA_mTDDkAc9AzY` | Installed build-manifest bytes matched through loopback and owner HTTPS; this is historical proof of that release |
| Repository main at preceding audit | [#320](https://github.com/jack-h-park/personal-finance-observatory/pull/320), `79435667e53823cf720b024c80cbf5f8326f140f` | Account inventory adapter/display #318 and Robinhood/pension compatibility #320 are merged; they are not in the observed operating checkout |
| Operating checkout at preceding audit | `e8d649ff8ac031442956f9b6305e50d57d53bd6d`, purchase-reimbursement source | This differs from both current main and the #319 GitHub merge `7854b1308bd94ab57d792475c2cabe6761a75f35`; do not equate a matching change title with exact merged-source parity. No source update occurred in this task |
| Build identity at preceding audit | Build `fhfJVvomExPZOp4P3kWqR` read from the operating installation | This task did not restart the listener or perform a new web acceptance; the earlier #311 checks retain their original release scope |
| Security-release web acceptance | Overview, total assets, tax history and a historical record verified in the browser; evidence downloads hash-matched with private/no-store caching | Overview monetary display and independently read page amounts matched the pre-release baseline; bounded verification, not every workflow or physical-device acceptance |
| Security-release preservation | Operating financial/data contents and selected original evidence hashes/mtimes matched baseline; environment, app service file and persisted/live gateway matched receipts | One transient SQLite SHM mtime-only difference was separately recorded with unchanged bytes; no financial content change |
| Current access/write observation | Owner-device notice and `FINANCE_STATE_WRITABLE=0` retained; environment, service file and gateway configuration unchanged across this audit | Approved-device web access remains intentional. #311 non-allowed LAN-source and spoofed-header requests received 403; not a physical other-device test |
| Registry audit at security rollout | Zero critical/high, two remaining moderate transitive findings | Historical audit result, not a claim of universal security or current alert closure; see [assessment and rollout](next-security-patch.md) |
| Coverage source | #304–#308 period/date evidence, #310 Samsung/Chase query-period work and #312 conditional account-update actions are merged | Current fetch age and actionable update prompts do not establish an authoritative expected-account inventory or complete history |
| Backup/recovery | Expanded custodian backup and pinned separate-location restore verified; see [backup status](finance-state-backup-and-restore.md#observed-operating-acceptance-november-13-2026) | Later ordinary daily snapshot evidence is now recorded in the [November 15 audit](finance-state-backup-and-restore.md#read-only-follow-up-november-15-2026); operating-host/cross-repository/application recovery remains separate |

## Security release boundary

The approved #311 release used an isolated synthetic candidate, frozen dependencies and an in-memory SQLite binding check. Only the application service was restarted after replacing its build/dependencies. The usual `make redeploy` includes refresh and was not used. No refresh, ingest, collection, source sync, tax import or backup/restore was run by that release. Previous build/dependencies remain retained privately for rollback; their cleanup requires a separate retention decision.

Earlier #290 tax-summary and #283/#286 gold/coverage acceptance retain their original scope. Annual component libraries and CLI are present in installed source; neither source presence nor the #311 smoke checks establish complete annual-tax totals, comparison eligibility or Korean reported amounts.

Hometax remains held; Korean line-specific reporting quantization is unresolved. The security-release authorization was completed and does not authorize another deployment. This documentation update changes no financial record, original evidence, access rule, web-write setting or operating configuration. Recheck source/build and protections before a later authorized release. Private figures, account identifiers, paths, snapshot IDs and detailed receipts remain outside this public repository.


## Later design-time observation: November 15, 2026

During the authority/path design, a fresh read-only observation found operating source `9c5e82adeaf09c87c4e2fc6a8b1df2639714f5e3` (#321) and build `XcfRnEjcmKuRsif7tYO7e`, unchanged across that design task. This source includes the #318/#320 commits by ancestry, unlike the preceding audit table. Neither the #322 documentation merge nor the design task installed or deployed that change. Source/build presence is not new browser acceptance of the account review surface or adoption of the private account proposal. Current repository main at the design branch base is #322, `fcf663ba352a469f4f71f27f4e15d10fcc6070be`; it is distinct from the observed operating source. The table above retains the preceding audit as historical evidence rather than attributing its checks to this later build. No additional deployment is authorized.


## Latest read-only observation and recovery checkpoint: November 17, 2026

A fresh read-only observation found application source `7b46b45b490679108efe4b00ef05185ea286decc` and build `owQLFmVlvOWHfurSJq_Jt`. These identify the observed installation, not a deployment performed or a browser workflow accepted by this documentation task. Earlier security and account-review acceptance retains its recorded scope.

The briefing producer is installed at the merged #76 source, with reviewed producer/consumer archive bindings. Its automatic job is disabled/paused and web financial writes remain disabled. The [November 17 backup/recovery acceptance](finance-state-backup-and-restore.md#briefing-scope-activation-and-isolated-recovery-november-17-2026) closes the newly identified operator-root gap through the applied #1924 backup scripts, actual expanded capture and scoped isolated restore. Do not list that path reconciliation or restore as unstarted work.

No real generation, archive record write, static publication or application restart was performed by those acceptance tasks. A concurrent gateway edit was observed during recovery; the pre-edit backup matched the baseline hash and the finance route was identical in pre-edit, post-edit and live configuration. This is finance-route preservation, not a claim that the entire gateway was unchanged. Original financial material, account maps and web-write prohibition were retained.

Actual generation and later publication remain separately held. A future scheduled run, future output custody, retention/cleanup, full fleet recovery and full application failover are not established by source installation or this scoped restore. Hometax remains held. Exact private evidence stays outside this repository.


## Account coverage and private tax readiness observation: November 17, 2026

A separately authorized read-only audit found authority checkout `2c3b215bfd8cfd08bcd8f86d97cd1bd27307904b` and build `NgT6wlW13vApDyCqM3fkP`, unchanged across the inspection. They supersede the earlier source/build identity for this observation only. Repository main contains merged #339 and #344; neither this audit nor the status PR updated the operating checkout, installed the comparison CLI or deployed a build. The observed checkout contains adapter #338 but lacks CLI #339. Source presence, serving build and private adoption remain distinct.

The installed read-only inventory/coverage adapters were invoked with network and file writes denied, except the existing SQLite SHM used for read-lock transport and the null device. `/accounts`, `/data-ops#account-coverage`, its supplementary section and `/data-map` were inspected through the existing owner HTTPS entry using browser navigation only. No refresh, download/collection action, form submission or data edit was performed. This is bounded browser observation of the existing review surfaces, not full account reconciliation, physical-device access testing or a new release acceptance.

The inventory remains unconfirmed because ownership/scope decisions are unresolved; zero explicit expected registrations and observed review groups are not a complete account denominator. Existing legacy pension closure/non-load annotations remain visible without a new source request. Investment freshness is within configured windows, while bank/CMA rows separately retain update-needed, unknown-query-period, no-recorded-data and historical-gap signals. The current labelled sections are not demonstrated to miscalculate their own totals. The [next source proposal](../product/account-coverage-follow-up-scope.md) is a read-only summary/navigation improvement across them, without mapping adoption or threshold changes.

The private readiness observation and non-executable minimum-input proposal are complete. The selected historical federal reference retains the owner-accepted final version; it was not reopened. At this checkpoint the reviewed inputs did not support an actual 2025 calculation, so the comparison was blocked. No operating input/review artifact, human role assignment or numerical approval was adopted. Do not install the missing CLI or expand unsupported methods as an incidental follow-up.

Financial/source inventories, DB/WAL contents, mappings and protection settings were preserved within the observed scope. The SQLite SHM read-lock transport had an mtime-only change with equal bytes; it is not a financial record change or evidence of a new capture. The environment, service configuration, persisted/live gateway identity and installed source/build were unchanged. Owner-device notice and disabled web writes remain in effect. This is preservation observation, not another cross-device authorization test.

Automatic briefing publication remained disabled/paused. Actual generation/archive writes, web publication, Hometax, operating settings changes, deployment and actual 2025 comparison were held at this checkpoint. No backup, restore, maintenance or cleanup was run. Prior scope/capture/recovery proof remains separate from future scheduled results and future artifacts. Exact account identities, figures, filenames, inventories and receipts remain in private session artifacts, not this public repository.


## Coverage summary release acceptance: November 17, 2026

[#347](https://github.com/jack-h-park/personal-finance-observatory/pull/347) is merged as `97c41df7bfd192f2e628348eebbf76a494056594` and its coverage summary/navigation change was separately authorized, deployed and verified on the owner HTTPS service. This status PR records that completed release; it performs no deployment, data change or new browser acceptance.

| Layer | Verified identity / outcome | Boundary |
| --- | --- | --- |
| Release source | `0eab5fc74478c7cf6426ffd0be3574ce2d688df7`, public branch `codex/coverage-summary-release`, based on prior serving `2c3b215bfd8cfd08bcd8f86d97cd1bd27307904b` | Isolated seven runtime files and one synthetic regression from #347; the added/deleted feature lines match exactly, with the insertion adapted to unchanged older page context |
| Installed build/runtime | Build `LIDgUtH4jeuiJhlWct6Kv`; existing Node 22.22.3, Next.js 15.5.28 and dependencies | Candidate built separately with invented sample data; package/lock/dependency installation and unrelated main changes were excluded |
| App activation | Source and build switched; only the application service restarted successfully | No refresh, ingest, extraction, source sync, importer, generator, publisher, backup/restore or schedule action |
| Owner HTTPS | Installed static-build manifest bytes match HTTPS; summary visible in English/Korean at desktop and narrow widths | Four language/viewport cases, not physical-device or whole-site accessibility acceptance |
| Counts and navigation | All displayed group status/gap values matched independently counted existing read-only adapter outputs; investment/supplementary anchors and inventory supplementary link worked | Source rows and overlapping gap signals are not unique economic accounts or an inventory-completeness score |
| Preservation | Root/net-worth monetary tokens unchanged; inspected financial/source/operator content and link targets, settings and access fingerprints unchanged | SQLite SHM read-lock transport had an mtime-only change with equal bytes; this is scoped preservation, not an atomic whole-host snapshot |

The deployed summary uses existing review states and explicitly leaves pre-gap freshness unavailable where the existing bank adapter overwrote its status for a history gap. It does not recalculate thresholds or assign account ownership. Existing unknown inventory and child-pension closure/non-load guidance remain. See the [implementation boundary](../architecture/account-coverage-summary.md).

The operating checkout intentionally differs from repository main: later comparison-CLI and unrelated GUI changes were not installed by this release. CLI #339 remains absent. A fresh read-only source/build/hold check during this documentation task corroborated the release identity, owner-device notice, `FINANCE_STATE_WRITABLE=0`, disabled/paused briefing job and absent comparison CLI. This is identity/hold observation, not another release or renewed owner acceptance.

At this release the actual 2025 tax comparison was still blocked; no supported private input, human role assignment or numerical approval was adopted. Actual generation/archive writes, briefing web publication, automatic resume and Hometax remain held. Future deployments or reconciliation of held main changes need separate scope; #347 is completed work, not permission for another rollout. The earlier read-only audit sections retain their historical installation identities and holds.

The previous build and baseline source/receipts remain privately retained for controlled rollback/reconciliation and owner review. No cleanup was performed. Detailed financial figures, account labels, paths, snapshots and screenshots remain outside this public repository.


## Supplementary freshness release acceptance: November 18, 2026

[#350](https://github.com/jack-h-park/personal-finance-observatory/pull/350) supplies the additive capture/reader contract. [#353](https://github.com/jack-h-park/personal-finance-observatory/pull/353) supplies its read-only summary/detail consumer and is merged as `01c583d250f0224e4919918a5684b319c886394a`. The owner separately authorized their bounded deployment. This documentation PR records that completed release; it performs no new deployment or private adoption.

| Layer | Verified identity / outcome | Boundary |
| --- | --- | --- |
| Isolated release source | `342f61c2c6ee9c3a8497da27dee41cf9c03e3fdf`, branch `codex/coverage-freshness-release`, based on prior serving `0eab5fc74478c7cf6426ffd0be3574ce2d688df7` | Includes the #350 capture/reader and #353 consumer only, plus the declared older-context/freshness-tone compatibility adaptations; not the whole main tree |
| Installed build/runtime | Build `Bf9HmGflkS1qZuZrYvxic`; existing Node 22.22.3 and Next.js 15.5.28 | Installed, loopback and owner HTTPS build-manifest hashes matched with TLS verification; no dependency or framework upgrade |
| Candidate verification | 52 focused tests passed; full isolated suite: 1,805 passed, 14 skipped, zero failures; typecheck, lint, UI guardrails and sample build passed | The release uses an older operating baseline, so its suite count differs from main's source-PR suite. Initial temporary-path/Python-dependency environment failures were resolved in disposable validation only. Fresh review found no blockers |
| Owner-web verification | English/Korean at 1280px and 375px; explicit freshness counts, source labels and exact recorded gap intervals matched the read-only source projection | Existing combined summary counts and detail actions matched the pre-release browser baseline; source freshness and historical gaps remain independent, with no inventory-completeness assertion |
| Preserved policy | Unknown inventory and existing pension closure/non-load guidance remained visible; no new write controls | This is bounded navigation/viewport validation, not physical-device, assistive-technology, full account reconciliation or owner completeness acceptance |
| Preservation at release | Inspected financial/original/operator content and link targets were unchanged; environment, app service and then-current persisted/live gateway fingerprints matched baseline | SQLite SHM had only a read-lock mtime change with equal bytes. This is scoped preservation, not an atomic whole-host snapshot |

The release retains the existing combined-status styling and action/reminder behavior. The older operating tone module lacks the later main severity helpers; a dedicated freshness-only map marks stale/missing/unconfirmed source freshness as warning, with current as success, following shared UX D6. At the November 18 release, this additive compatibility map and its regression test were on the release branch, not main. The current source-only reconciliation PR copies the exact map and adds bilingual consumer regressions without changing combined decisions; it does not install or deploy anything. The historical release identity and acceptance remain separate from that unmerged source work. The adapter capture's added/removed lines match #350 exactly; the pure reader, summary projection, summary component and copy match their approved source.

Only the app was switched and restarted after a synthetic candidate build. Package/lockfile, reminder implementation and briefing-summary transport were unchanged. No refresh, ingest, acquisition, tax import, backup, restore, actual tax comparison, actual generation or briefing publication was run. Comparison CLI #339 was absent at this release, when the actual 2025 comparison was still blocked. Automatic briefing stayed disabled/paused and web writes stayed disabled. Original material, mappings and unresolved decisions were not adopted or edited. The previous build, receipts and release checkout remain retained for rollback/reconciliation and review; no cleanup occurred.

### Later read-only access observation: November 18, 2026

The November 18 read-only check during this documentation task corroborated source `342f61c`, build `Bf9HmGflkS1qZuZrYvxic`, the owner HTTPS manifest, disabled web writes, owner-device notice, paused briefing and absent comparison CLI. It did not repeat the complete browser or financial-content acceptance above.

A resumed November 19 read-only identity/hold check again found the same source/build, owner-device notice setting, disabled web writes, disabled/paused briefing and absent comparison CLI. It did not repeat the November 18 gateway/helper probes or complete browser/data acceptance.

The shared gateway was changed after the release: both its full fingerprint and finance route now differ from the previously accepted fixed reviewed-device rule. The current persisted finance block imports a tailnet network restriction and `owner_only`; its live route calls the loopback `tailnet-whois` authentication service, overwriting the client-address header from the actual remote address before proxying to the same app upstream. The installed helper matched its inspected canonical source. It identifies the owner by the Tailscale user of the serving node, rather than a separately reviewed device list. Local helper probes returned 200 for the owner-loopback case and 403 for another account and an unknown address. Owner HTTPS manifest access still worked. These are scoped helper/config observations, not physical other-device tests or a complete tailnet-policy audit.

Therefore do not claim that the old fixed device allowlist or the entire gateway stayed unchanged after release. Owner-account-only access and a fixed reviewed-device list are different policies; the current UI notice does not itself enforce either. This documentation task makes no access change or retrospective approval of that replacement. Confirm the intended device-versus-account policy before any later access or notice change, using the gateway's current ownership contract. Other service configuration is outside this PR.

Actual 2025 comparison, generation, briefing web publication, automatic resumption and Hometax were held at this observation. Any further source reconciliation, operating change or deployment requires its own scope. Exact device/account identities, source intervals, figures, private paths, hashes and screenshots remain outside this public repository.

## Annual review and hypothetical planning release acceptance: November 20, 2026

The owner authorized merging [#371](https://github.com/jack-h-park/personal-finance-observatory/pull/371) and deploying it together with merged [#369](https://github.com/jack-h-park/personal-finance-observatory/pull/369). #369 merged at `8fe123380e296eec34cfe4c2b8f8861be47cb27b`; #371 merged at `836bc26911e86c574b754835fd943b4bd39744fe`. Both workflow implementations now have bounded operating acceptance, rather than source-only status. This documentation update records that completed authorization and performs no further rollout.

| Layer | Verified identity / result | Boundary |
| --- | --- | --- |
| Combined release source | `0621b6419efbde350dc95ba3db9a8a245cbe4011`, based on operating `9b299f517d2583663914bcaeb262d031acd55478` | All 22 selected tax-workflow source/test/example files matched the approved #369/#371 source bytes. The concurrent separately authorized bank update was retained; unrelated main changes were not installed |
| Accepted build | `D4KppbDAlxiiFP1urmlPw`; existing app service restarted | Owner HTTPS manifest bytes matched the installed artifact with TLS verification. Environment, service configuration and dependencies were preserved |
| Candidate verification | Native in-memory SQLite check, opt-in synthetic seed, focused acceptance, 2,082 full-suite tests passed / 14 skipped / zero failures, typecheck, lint, UI guardrails and production build | This selective release has a different base/test count from main's source PR; the results are release-specific |
| Annual review | All six recorded obligations matched the existing read-only amount projection; overview monetary display was unchanged. Selected year/unit/authority scopes retained each relevant tax type; exact return anchors, including accepted US 2025 v5, evidence and payment-date history worked | Structured prepayment/refund-request fields remained unavailable where not adopted. No new fact, receipt, basis or settlement-completeness claim was created |
| Private evidence | Four bounded KR/US downloads matched recorded SHA-256 hashes with `private, no-store` caching | Hash/link verification only; no filing re-extraction or reassessment |
| Hypothetical planning | Existing planning entry, all twelve invented sets, input/result identity, repeated-parameter rejection and recorded year/authority navigation verified | US ordinary/QDCG/NIIT components and KR exact national/local references only. No editable custom input, annual bill, reported KR amount, actual comparison, saving or real-input adoption |
| Browser acceptance | English desktop (1280 px), Korean narrow (375 px), light/dark screenshots inspected; no narrow page overflow; Enter submission and version/context navigation exercised | GET/HEAD only. Bounded browser proof, not physical-device, assistive-technology or owner financial acceptance |
| Preservation | Zero content/link changes in inspected financial/original/application-data/briefing-operator roots; existing asset/annual/account judgments, mappings, environment, service, persisted/live gateway, briefing bindings and dependencies preserved | One SQLite SHM read-lock mtime changed with identical bytes. Model equality excludes only volatile coverage generation time; amount/liability/status mutation checks still fail |
| Access and holds | Owner HTTPS worked; unapproved LAN source and spoofed forwarding headers each returned 403; app listener remained loopback-only. Web tax-history writes disabled; briefing disabled/paused | Existing gateway policy preserved, including the previously documented owner-account versus fixed-device distinction. Actual 2025 comparison, generation, publication, automatic resumption and Hometax were not run |

One app-switch attempt automatically restored the prior source/build because the preservation checker included a volatile `generatedAt` value. The checker was corrected and regression-checked against substantive changes; the same validated build was then installed successfully. No financial state was restored or rewritten. Private failed-attempt, rollback and successful-release receipts remain retained with the prior build/source pair. Cleanup or reuse of that old rollback target needs a current compatibility review.

The release performed no refresh, ingest, collection, tax import, actual comparison, backup/restore, actual briefing generation or publication, Hometax action or access-policy edit. Detailed figures, identifiers, document paths and receipts remain private.

### Later installed identity observed during this documentation update

A fresh read-only check found source `dbd2c212a4c0c22c574ff49c2841a6f801154f22` and build `0ZSrx_1SSFEFZk1SM-jdg`. Its owner HTTPS manifest matched the installed bytes. This source descends from the accepted combined tax release; all 22 tax-workflow files remain byte-identical. The intervening eight-file change concerns shared UI/formatting components and theme configuration.

This is a later identity/source-retention observation, not a deployment by this task or a repetition of the complete tax-workflow/financial-content acceptance on that later build. Web writes were still disabled and briefing still disabled/paused at the read-only check. The dated `D4KppbDAlxiiFP1urmlPw` walkthrough above remains the acceptance evidence for this session's tax release. Do not present it as the latest serving build or attribute every later presentation change to its tests.

Further deployment, actual comparison, data/mapping adoption, generation, briefing publication, automatic resumption and Hometax remain held. See the [outcome checkpoint and next priorities](../product/next-increment.md).

## Deposit evidence and federal payment closeout: November 24, 2026

The checks below record the two approved data changes on the existing owner web installation. They apply to the observed build and the specific records reviewed.

| Product outcome | Verified result | Remaining limits |
| --- | --- | --- |
| Evidence from Total Assets | [#478](https://github.com/jack-h-park/personal-finance-observatory/pull/478) merged as `77d5e86`. The serving build already included the deposit shortcut and evidence reader. After the two reviewed Robinhood checking and savings entries were placed in the operating private index, the deposit rows showed the statement period, closing balance, PDF page reference and separately dated owner-confirmed balance in English desktop and Korean mobile views. The covered total and every displayed deposit balance and valuation matched before and after. | Both CSV export periods remain unconfirmed. Original statements and the private evidence receipts stay in their existing archives. |
| 2024 US federal payment history | The latest-state preview at ledger revision 1 found one new IRS-posted payment, zero duplicate matches and zero updates to existing records. The scoped import advanced the ledger to revision 2. Both languages displayed the annual amount and IRS posting date. The original and the private HTTPS evidence download matched by SHA-256, and the download used `private, no-store` caching. | The bank debit date, final liability, outstanding amount and refund remain unconfirmed. The payment appears in the tax-year view and is excluded from cash totals bounded by occurrence date. |

The checks preserved existing financial records, prior-year projections, original evidence, account mappings and the effective access restrictions. Web tax-history writes remain disabled. The actual 2025 comparison and further deployment were held at this checkpoint. Both data changes were verified on the existing build. Detailed figures, exact evidence dates, paths and private identifiers remain in the operator's receipts.

## 2027 US income tax worksheet and Korea–US stock sale comparison: November 26, 2026

[#503](https://github.com/jack-h-park/personal-finance-observatory/pull/503) merged as `321355fc129ba32d986ce8361d940316870b4292`. [#505](https://github.com/jack-h-park/personal-finance-observatory/pull/505) merged as `2b508ca031e1e593b722497934e388fc734ab202`. The owner authorized a combined app-only deployment. The release applied the 16 changed app, component, library and test paths to the serving revision and retained the existing Holdings sale comparisons.

| Layer | Verified result |
| --- | --- |
| Installed source and build | Source `5aa3c001c95ef9a49658b66979c53a45eb3f7f10`, build `gYoDUaah4HvMbPrVaU_Vv`, based on the previous serving source `7b0171e39de38d6e8ad53f2755a7f543a58fbb44`. Installed bytes matched the loopback and owner HTTPS build manifests with TLS verification. A read-only identity check during this documentation update found the same serving source and build. |
| Candidate checks | An isolated synthetic candidate passed 39 focused tests, including the existing Holdings comparisons, plus UI guardrails and the production build. |
| US worksheet | The English desktop and Korean 375px browser flows exercised Schedule D and distributions-only input. In the synthetic case, USD 12,000 of net long-term gain and USD 7,000 of total net gain, with USD 3,000 of qualified dividends, produced USD 10,000 in the preferential brackets and USD 2,398 in additional regular federal tax plus NIIT. Selecting an unsupported method such as PFIC withheld the estimate. |
| Korea–US comparison | The same synthetic sale increased combined tax by KRW 5,208,599 before credit. An input of USD 1,500 of creditable Korean tax and a USD 1,200 US limit reduced the increase to KRW 3,647,999. The separate KRW 700,000 Korean national-credit case produced an increase of KRW 4,508,599. Unknown credit treatment exposed only the before-credit result. US NIIT and Korean local tax stayed unchanged by the credit. |
| Browser and data preservation | Both languages showed the expected result, the combined form reset on reload, and no write requests were sent. The standalone Korean estimate retained its synthetic KRW 2,090,000 change and displayed its before-credit scope. Its route and the existing Holdings route were reachable. After the successful switch and browser checks, all 11,717 inspected entries matched the activation baseline. The existing persisted and live gateway configurations matched and web writes remained disabled. |

The release waited for an existing scheduled refresh to finish before taking its activation baseline. The first switch automatically restored the previous source and build after the preservation check detected five concurrent changes in a separate spending-pipeline staging source tree. Those were code files. The second switch used the same validated candidate after a stable baseline check. The complete inventory was checked again, with prior build and private receipts retained.

The supported 2027 planning workflow is complete within the released scope. The combined view takes the two countries' annual inputs for the same sale and applies one independently determined current-year credit direction and limit. Treaty eligibility, sourcing or resourcing, statutory limit determination, special methods and credit carryovers remain outside the model. Revisit those only if an actual investment decision depends on them. See the [US worksheet](../product/investment-tax-reserve-2027.md) and [cross-border scope](../product/cross-border-sale-tax-2027.md).

At this release, the accepted 2025 v5 return remained closed to filing review and the actual 2025 comparison was still blocked.

## 2025 US federal comparison closeout: December 3, 2026

An owner-authorized, one-time read-only comparison of the accepted 2025 US federal return against the calculator completed for Form 1040 line 24. The isolated run used the merged source from [#514](https://github.com/jack-h-park/personal-finance-observatory/pull/514), confirmed the selected recorded return basis, and verified the linked evidence hashes.

The difference was traced to rounding intermediate amounts in the Qualified Dividends and Capital Gain Tax Worksheet. The calculator retains cents through the sum and then rounds the total, in line with the [2025 IRS Form 1040 instructions](https://www.irs.gov/instructions/i1040gi) and the [worksheet's addition step](https://www.irs.gov/pub/irs-pdf/i1040gi.pdf#page=38). The rounding review is closed with no calculator change required.

The one-time run used a separate pinned source revision. [#525](https://github.com/jack-h-park/personal-finance-observatory/pull/525) keeps that comparison profile out of the shared operating source on main.

The filing, evidence, and operating records were preserved. Detailed amounts and execution receipts remain private. This comparison required no web deployment.

## Read-only MCP endpoint and source coverage calendar release acceptance: December 5, 2026

[#517](https://github.com/jack-h-park/personal-finance-observatory/pull/517) (read-only CLI commands served as MCP tools) and [#518](https://github.com/jack-h-park/personal-finance-observatory/pull/518) (month-by-month source coverage calendar) were installed as two release commits on a per-PR release branch based on the previous serving source `dfa4eab`, not by moving the installation to `main`. The owner rebuilt and restarted the app service. Roughly twenty merged PRs between them and the previous release remain deliberately uninstalled. The checks below are the bounded acceptance the calendar design's rollout section asks for. They were made afterwards from an approved owner device and through read-only commands the owner approved.

| Layer | Verified result | Boundary |
| --- | --- | --- |
| Installed source and build | Source `db65a40f47cde85c21c2277a490348c5c686aaed`, build `5b_MM4Ivf2mb85E3sZUfj` (previous build `P0H6po7gYWGfMGidiEoK5`). Working tree clean, no refresh lock present, app service running. | Identity read on the host; served-manifest bytes were not compared in this check. |
| MCP endpoint | `FINANCE_MCP_TOKEN` is unset. GET and POST `/mcp` (an `initialize` request) both returned 404 through owner HTTPS. | The endpoint stays disabled. Setting the token is a separate owner decision. |
| Data Ops calendar | Korean and English desktop views showed the legend, the 12 / 24 / 36 window chips with the active one marked, and one table per source group (investments, banks and CMA, crypto). `?months=12`, `24` and `36` drew 12, 24 and 36 month columns; `?months=7` and `?months=abc` fell back to 24. | Browser text, accessibility labels and screenshots. Not a physical-device or assistive-technology check. |
| Narrow viewport | In a 375 px frame, in both languages and on both pages, the month strip is hidden, the covered-runs column remains in the DOM and the page does not overflow horizontally. | See finding 3: the runs column is reached only by scrolling the card sideways. |
| Accounts calendar | The bank and CMA card lists only that group, links to the full calendar on Data Ops, and every missing-cell link goes to the supplementary section. | Same browser scope. |
| Row parity | The bank and CMA calendar rows match the bank rows of the supplementary table in labels and order, with retired accounts absent. The crypto rows match the crypto rows of the account coverage table. The investment rows are the Korean statement accounts. | US brokerage rows, pensions without statement periods and the gold price stay out of the grid by design. |
| Masking | `pnpm sources:calendar --json` on the host and both rendered cards carried account tokens masked in file names, no hex string longer than eight characters, hash prefixes of exactly eight characters, and no digit run of five or more outside dates and hash prefixes. Neither card has a form or a write control. | The shared provenance block carries the policy file hash in full by design. |
| Preservation | Stat listings (modification time, size, path) of the environment file, the checkout data directory and the private source data tree, taken before and after the CLI run, differed only in the SQLite shared-memory file's modification time, with the same size. | The listings bracket the CLI run, not the later browser page loads. Those were GET requests only. |
| Metadata coverage | Rows whose producer recorded no period metadata show "no period metadata" for every month, as the rollout note expects. | Regenerating that metadata needs a separately authorized extraction. |

Findings for the owner. None was fixed in this check:

1. On Data Ops, missing cells in four investment rows (the IRP, the gold account and the two child pension savings accounts) link to the account coverage section. Those rows appear only in the supplementary section, so the link lands where the row and its action are absent. The page maps each calendar group to one anchor, and the investment group spans both detail sections.
2. Every row with declared periods marks the current month missing, and some rows mark earlier months missing too, because the expected range runs to today. The linked cell's accessible label offers "Open this row's action", while several of the linked detail rows read as current and need no additional data. The design's rule allows this, but the "missing" status and the link wording promise an action the detail section does not show.
3. Below the `md` breakpoint each row's explanatory note widens the account column, which pushes the covered-runs column past the right edge of a 375 px viewport. It is reachable only by scrolling the card sideways, so the narrow-viewport text column is not visible at first sight.
4. In English, a single-source cell's accessible label reads "1 sources".

No refresh, ingest, extraction, database change, mapping change, environment change or access-policy edit ran in this acceptance. Account labels, figures, periods and file names seen during the check remain private.

## English-default web-only release: December 5, 2026

[#528](https://github.com/jack-h-park/personal-finance-observatory/pull/528) (English as the default interface language, Korean second) merged as `4f60bce73c455bc3ba3bbf5716f5225509a2dbf9` and was installed with the [web-only release command](legacy-stock-operations.md#production-web-only-release) from [#527](https://github.com/jack-h-park/personal-finance-observatory/pull/527). The checkout predated the command, so it was loaded from the approved commit as the procedure describes for a first release. The exact SHA had a successful main CI run. The release moved the serving checkout from `8866f68` ([#526](https://github.com/jack-h-park/personal-finance-observatory/pull/526)) to `4f60bce`, which also carries #527 and the documentation-only [#521](https://github.com/jack-h-park/personal-finance-observatory/pull/521). The owner authorized the deployment.

| Layer | Verified result | Boundary |
| --- | --- | --- |
| Installed source and build | Source `4f60bce73c455bc3ba3bbf5716f5225509a2dbf9`, build `4yfzKVBFI6Rutl4plCGvX` (previous build `J-SfkdxYMsUlJIcz2qNeQ`), receipt `release.GUOAkjsw`. The command reported the verified source and build on owner HTTPS. | Rollback uses `make rollback-web RECEIPT=release.GUOAkjsw`. |
| Service | `system/com.jackpark.stock-observatory` running with a new process; run count advanced from 16 to 18. | Only the web listener restarted. The spending collector and review LaunchDaemons were not touched. |
| Release checks | The command's built-in checks passed: build manifest on loopback and owner HTTPS, and HTTP 200 from Health, Holdings, Spending, Data Ops, Taxes and annual tax planning. | Route status only; no page-by-page visual review. |
| Default language | Without a `jhp_lang` cookie the root page rendered `<html lang="en">`; with `jhp_lang=ko` it rendered `<html lang="ko">`, both on loopback and through owner HTTPS with HTTP 200. | Document language attribute only; translated copy was covered by the PR's tests, not re-read in the browser. |

No refresh, ingest, importer, publisher, database change, environment change or access-policy edit ran in this release.
