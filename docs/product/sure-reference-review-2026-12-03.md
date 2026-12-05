# Sure reference review and improvement plan — December 3, 2026

Scope: compare [Sure](https://github.com/we-promise/sure), the community fork of Maybe Finance, with the Personal Finance Observatory as it stands after the November 20 [completion checkpoint](next-increment.md), and decide how Sure should inform the next increments. Three ways of using it are weighed: running Sure as-is beside this app, making Sure the system of record with this app as a reader, and porting selected ideas into this codebase. This is a documentation and source review. It authorizes no deployment, data import, credential, configuration change or new write path; every item below keeps the [preserved gates](next-increment.md#preserved-gates).

Sure was read at commit `fc05655` (December 3, 2026). The observatory was read at `ae82125`. Both move quickly; re-check a claim against the live tree before building on it.

## What Sure is

Sure is a self-hosted, multi-user personal finance web application: Ruby on Rails 8.1 with Hotwire, PostgreSQL, Redis and Sidekiq, shipped as a Docker image with a documented 512 MB footprint and a 1 GB recommendation when AI features are on. Its schema has about 164 tables. The product is organized around families, users, accounts, entries and a daily materialized balance:

| Area | What Sure has | Notes for this review |
| --- | --- | --- |
| Account model | Nine `accountable` types: Depository, Investment, Crypto, Property, Vehicle, OtherAsset, CreditCard, Loan, OtherLiability. Each entry is a Valuation, Transaction or Trade. Daily balances and holdings are materialized by a syncer, forward for manual accounts and reverse from a provider anchor for linked ones | Liabilities are first class; net worth is assets minus liabilities by construction |
| Data ingestion | More than thirty provider adapters (Plaid, SimpleFIN, SnapTrade, IBKR Flex, Trading 212, Trade Republic, Wise, several crypto exchanges, on-chain wallets, bank APIs for specific countries), CSV imports for transactions and trades with column mapping, Mint/YNAB/Monarch migration, QIF, an AI-assisted PDF import, and a Sure-to-Sure NDJSON export/import | No Korean broker, bank or card source. SimpleFIN and SnapTrade overlap with the shadow collection already run through `finance-connectors` |
| Securities and FX | Pluggable price providers (Twelve Data, Yahoo Finance, Tiingo, EODHD, Alpha Vantage, a Binance public feed, MOEX, an Indian mutual fund feed), one exchange-rate concept with validation, a MIC-keyed `Security` | Yahoo maps a KRX exchange to a Korean country code; whether KR tickers price reliably is untested here |
| Investments | Holdings per account/security/date; derived lots from trades plus an "opening lot" for units no imported trade explains; lot disposals written by a FIFO calculator; a manual total cost that a user can set and later unlock; an investment statement with contributions, withdrawals, buys, sells, dividends and interest totals | FIFO only; no tax-year, jurisdiction or wash-sale logic |
| Cash flow and budgeting | Categories with hierarchy, merchants, tags, budgets per month, a rules engine (conditions, actions, preview, apply with a token, rules saved inactive), transfer auto-matching within a four-day window with cross-currency tolerance and a thirty-day window once confirmed, rejected-transfer memory, recurring transactions, bills with occurrences and payment state, a Sankey cash-flow graph with category netting | This is Sure's strongest area and the observatory's thinnest |
| Insights | Twelve deterministic generators (idle cash, savings-rate change, spending anomaly, subscription audit, fixed-commitments ratio, net-worth milestone, bank fees, bill not covered, loan repayment change, budget, cash-flow warning, depleted reserve) producing an acknowledgeable feed | No LLM required; preview-gated |
| Documents | A Statement Vault: PDF/CSV/XLSX archive keyed by SHA-256, period and institution detection from filename and content, suggested account match with confidence, a month-by-month coverage map (`covered`, `missing`, `mismatched`, `ambiguous`, `duplicate`, `not_expected`), and statement-versus-ledger reconciliation once a person has typed the opening and closing balances | Nothing is extracted from the document; bytes are never returned over the API or MCP |
| Clients | Web, a Tauri macOS shell, a Flutter mobile app limited to login and balances, a `/api/v1` HTTP API with API keys or OAuth (Doorkeeper), and an MCP endpoint that exposes the same tool registry the in-app assistant uses, with OAuth dynamic client registration or a static bearer token, transient per-request sessions, and an optional Pipelock scanning proxy | The MCP tool list and its guardrails (dry-run flags, preview tokens, a citation grammar for `record_valuation`) are directly reusable as a design |
| AI | A routing matrix per feature (chat, PDF extraction, embeddings, categorization, merchant detection) with per-user and per-family consent, usage accounting, Langfuse tracing, and an "MCP only" mode that removes the in-app chat | Optional; the whole app works with AI off |
| Multi-user | Family tenancy, roles (guest, member, admin, super admin), per-account sharing with `full_control`, `read_write`, `read_only` and annotate-only semantics, invitations, impersonation with logging, MFA, passkeys, OIDC/SAML | Built for a household, not a single operator |
| Operations | Docker Compose with web, worker, Postgres, Redis, a backup service and an optional rclone off-site copy; Helm chart; CalVer releases; a demo family; a security-health job for price data | Monthly-plus release cadence with a large active contributor base |

Sure also ships two documents worth reading in full even if nothing else is adopted: the [wealth agent harness guide](https://github.com/we-promise/sure/blob/main/docs/llm-guides/wealth-agent-harness.md) and the anonymized [wealth blueprint](https://github.com/we-promise/sure/blob/main/docs/llm-guides/wealth-blueprint.md). They describe a "two-install shape" in which Sure is the system of record and a separate git repository, driven by an agent over MCP, holds the provenance-first model: catalogs, tax criteria, golden tests and a compiled workbook. That is a close description of what this repository already is, which matters for the options below.

## Where the two products stand

| Capability | Observatory today | Sure today | Gap direction |
| --- | --- | --- | --- |
| KR brokerage, bank, card and pension sources from statements and certificates | Implemented: PDF/XLS/XLSX extractors with per-source identity checks, findings that reach `/health` | None | Observatory ahead; nothing to import |
| US brokerage and bank sources | CSV exports, PDF evidence, Robinhood MCP snapshot, shadow SimpleFIN/SnapTrade through `finance-connectors` | Live SimpleFIN, SnapTrade, Plaid and others writing directly into the ledger | Different posture by design: the observatory keeps connectors shadow-only until reconciled |
| KR/US investment tax scenarios, annual components, filed-return history with evidence | Implemented and bounded | None | Observatory ahead |
| Evidence discipline | Hash-checked evidence reads, single writing authority, bounded acceptance records | Statement Vault with SHA-256 and a coverage map, but user-typed balances and no extraction | Comparable intent; Sure's coverage map is the better presentation |
| Liabilities and complete net worth | Unsupported; explicitly deferred | First class | Sure ahead; the observatory's biggest product gap |
| Spending, categories, merchants, rules | Read-only `/spending` over a pilot ledger; reviewed category hints and merchant aliases in private JSON; no rules engine | Mature | Sure ahead |
| Transfer matching | Hand-written pairing rules per institution pair; manual attribution for specific cases | General matcher with windows, currency tolerance, kinds by destination and rejection memory | Sure ahead in generality; the observatory's rules are more precise for its known pairs |
| Recurring transactions, bills, subscription audit | None | Implemented | Sure ahead |
| Proactive insights | Rebalance triggers and notifications, coverage reminders, freshness tones | Twelve generators and a feed | Sure ahead in breadth |
| Cash-flow visualization | Period income/expense tiles and stacked bars on the overview | Sankey plus monthly series, with documented netting rules | Sure ahead |
| Agent access | Read-only CLI envelope (`schemaVersion`, provenance, exit codes) consumed by another repository | MCP endpoint plus HTTP API | Sure ahead in protocol; the observatory ahead in provenance per answer |
| Household and sharing | Default self-owner scope; household view must select members explicitly; no login model beyond the gateway | Family, roles, per-account sharing | Sure ahead; the observatory's constraint is deliberate |
| Bilingual UI, Korean copy guardrails | Implemented, CI-ratcheted | English with i18n files | Observatory ahead for its owner |
| Public code, private records, synthetic sample | Implemented | Demo family; records live in the database | Observatory's model is stricter |

## Options

### Option A: run Sure as-is beside the observatory

Install Sure (Docker Compose) and feed it the same money. The observatory keeps its scope; Sure covers spending, budgets, bills, liabilities and the household view.

What it gives: every Sure capability on day one, maintained by its community; a second opinion on figures; a working MCP endpoint for Claude.

Costs and risks:

- Korean sources have no path in. Every KR brokerage, bank, card and pension figure would have to be re-entered by hand or pushed through a bespoke CSV built from the observatory's own extracted tables. That makes the observatory Sure's upstream, so this is Option B in disguise for KR data.
- A second ledger of record. The observatory's design rests on one writing authority per store and on figures that trace to a document. Sure's materialized balances, anchors and auto-matched transfers are a second truth that will drift, and the owner would have to decide which one is right every time they disagree.
- Hosting. The Studio's governance prefers native LaunchDaemons and treats Docker/Colima as optional, not a boot service. The NAS already runs Container Manager for restic and cloudflared and has the memory for a 512 MB app, but it is not an approved home for financial records today, and putting the household's whole ledger behind a new login on a new host is a separate access review.
- Exposure. Sure brings a multi-user login surface, OAuth endpoints and a public-style MCP route. All of it would sit behind the owner-only Tailscale gateway, but it is far more surface than the current app has, and the current access policy question (device list versus account) is still unresolved.
- Operations. Postgres, Redis, Sidekiq, an image upgrade cadence and database migrations join the backup and recovery scope, which is itself mid-rollout.

Verdict: not as a system of record. Worth a bounded sandbox evaluation with synthetic data (see below) because it is the cheapest way to see several of the features in operation before deciding what to port.

### Option B: Sure as system of record, observatory as the reader

Sure's own documents propose this: Sure keeps accounts, values and statements; a harness repository keeps the provenance model and talks to Sure over MCP.

Why it does not fit here: the observatory already is the harness, and more. It holds the extractors Sure lacks, the tax layer Sure has no room for, the hash-checked evidence and the acceptance records. Moving the account registry and daily values into Sure would hand the authoritative ledger to a system that cannot ingest most of the sources, cannot return a document's bytes, reconciles only against balances a human typed, and whose rows are mutable with no diffable history. The guide itself lists those as invariants Sure cannot give. Option B would also mean re-reconciling every KR account into Sure through CSV and defending two truths.

Verdict: rejected. Keep the observatory as the system of record.

### Option C: port selected ideas and build them here

Treat Sure as a design reference and a sandbox, and implement chosen capabilities in this codebase on its own contracts (read-only adapters, private state roots, single writer, bilingual copy, synthetic fixtures, bounded acceptance).

What it gives: the capabilities that matter arrive inside the existing evidence and access model; no second truth; no new host or runtime.

Costs and risks: each item is a real increment with its own design, and the spending and liabilities items are the largest product work since the tax history slice. Nothing arrives on day one.

Licensing: Sure is AGPLv3; this repository is MIT. Copying Sure source into this tree is not possible without relicensing the repository. Port ideas, models and tool contracts; write the code here. Cite the Sure document or file that inspired a design in the design doc, not in code comments.

Verdict: the main line.

### Option D: Sure for one domain only, over its API

Run Sure only for spending and bills (US cards and Korean card workbooks), read its `/api/v1/cash_flow` and transactions into the observatory, and keep assets and taxes here.

Why it is weaker than it looks: the spending pilot already has a ledger with replay, hash-based archival, held rows and reviewed classifications, and the Korean card and bank-aggregator workbooks have no Sure importer. The parts Sure would add (rules, recurring detection, budgets) are the parts in Option C's backlog, and they would arrive with a second ledger and a second host. Keep this as a fallback only if the spending backlog below proves too large to build.

### Option E: reference only, build nothing from it

Read Sure, cite it where useful, do nothing else. The November 21 spending plan already lists Sure this way, beside Actual Budget and Firefly III.

Verdict: insufficient. Sure covers more of the observatory's declared gaps than the other two references, and several of its designs are directly transferable.

## Recommendation

Choose Option C, with one bounded sandbox evaluation drawn from Option A to de-risk the three largest ports. Keep Option D as a fallback for spending only. Reject Option B.

## Backlog of ports, ranked

Each item needs its own design doc under `docs/superpowers/specs/` before implementation, per the repository's practice. Ranking weighs owner value, fit with the existing gates, and how much of Sure's design transfers.

### Priority 1

1. **Statement and record coverage calendar.** A month-by-month grid per account with Sure's six statuses (`covered`, `missing`, `mismatched`, `ambiguous`, `duplicate`, `not_expected`), computed from existing source declarations, statement period provenance and the supplementary coverage adapter. The observatory already distinguishes freshness, unknown query periods and recorded gaps as separate signals; this is the presentation that lets a reviewer see the gap at a glance and ask for exactly the missing period. Read-only; no new store. Fits `/data-ops` and `/accounts`.
2. **MCP endpoint over the read-only CLI.** Expose the existing CLI commands (`sources:status`, `tax:scenario`, `tax:calendar`, `tax:realized`, `fbar:table`, rebalance status) plus holdings, net-worth and coverage reads as MCP tools, keeping the CLI envelope's `schemaVersion`, provenance block and refresh-lock behavior in every result. Follow Sure's guardrails: `tools/list` as the source of truth, per-request transient context, `dry_run` on anything that could later write, and no tool that returns document bytes. Static bearer token only, served on loopback or through the owner-only gateway; no OAuth, no dynamic registration. This replaces copying CLI output into a chat and lets the briefing and trading repositories consume the same contract. Writes stay out of scope until a separate design.
3. **Liabilities, as a bounded first slice.** Sure's model is the reference: a liability is an account whose balance is what is owed, with payments arriving as transfers whose kind depends on the destination (credit-card payment, loan payment). The observatory already observes card payments in the spending ledger and bank statements. A first slice records card balances and loan balances from statements as dated observations, adds them to a new "covered liabilities" subtotal, and shows net worth only where both sides are covered on the same date. This is the one item that changes the product's headline claim, so its design needs owner review of scope (which liabilities, which evidence, which owner scope) before any code.

### Priority 2

4. **Transfer matcher with memory.** Generalize the hand-written institution pairings into one matcher with Sure's shape: a short window for candidates, a cross-currency tolerance using dated rates, a longer window once a pair is confirmed, a kind derived from the destination account, and a persisted rejection list so a wrong guess is never proposed again. Keep the existing specific rules as the first matcher stage; they are more precise than any generic rule for the pairs they know. Fits `household-transit`, the Robinhood transfer attribution and the spending ledger's payment links.
5. **Rules engine for spending classification.** Replace the private `category-hints.json` lookups with saved rules (conditions on account, description, amount, currency; actions set category, merchant alias, tag, exclusion). Adopt Sure's safety properties: preview before apply, a preview token that expires and refuses if matches changed, rules saved inactive, a rule deactivated when its conditions change, hand-set values kept unless explicitly overridden. Writes go through the spending ledger's existing review token and single-writer path.
6. **Recurring transactions and a bills view.** Detect recurring series (salary, rent, subscriptions, insurance, card autopay) from the spending and bank ledgers, materialize expected occurrences, and show what is due before the next pay date and what is overdue. Sure's `get_bill_audit` is a good checklist: duplicates, price changes, trials about to convert, undeclared recurring patterns.
7. **Deterministic insights feed on `/review`.** Port the generator pattern, not the generators: each insight is a pure function over existing adapters with a stable key, a body, a severity and an acknowledgement. Candidates that fit the observatory's data today: idle cash above a threshold in a non-interest account, savings-rate change between periods, spending anomaly versus trailing months, net-worth milestone crossed, fixed-commitments ratio, and a coverage insight that says which account's statements block the next tax year. No LLM in the loop.

### Priority 3

8. **Sankey cash flow on the overview.** Adopt Sure's documented netting rules (refunds netted within a category, parent direct amounts excluding children, surplus and deficit nodes balancing the center) so the graph agrees with the existing period tiles. Only once spending coverage is adequate for the chosen months.
9. **Opening lot and clamped-lot concepts.** The lot calculator already does FIFO. Borrow two reconciliation ideas: an explicit opening lot for units no imported trade explains, and a flag when stored lots exceed the position so a reader trusts lots only where they agree with the holding. Both improve the realized-gain and cost-basis pages' honesty about unknown basis.
10. **Explained balance anchors.** Sure's optional behavior for linked accounts: when imported transactions explain the move from the last anchor to the new reading, move the anchor forward; otherwise keep the old anchor as a waypoint and add a new one. Relevant to the estimated cash balances for closed and parking accounts, which today pair transfers to cancel legs. Flag-gated, with a backup before enabling, exactly as Sure documents.
11. **Household view with per-account sharing semantics.** Sure's `AccountShare` tiers (`full_control`, `read_write`, `read_only`, annotate-only) are a clean vocabulary for the explicit member selection the product definition requires. This is a model and copy change first; the gateway remains the access boundary.
12. **Portable export.** Sure's NDJSON per-record-type export and re-import, with verification statuses, is a good shape for an observatory export that another installation or a future migration can read. Lower priority because the private state roots and backup scope already cover recovery.

### Deferred or declined

- **AI assistant, LLM categorization, AI PDF import.** The observatory's stance is that records are extracted deterministically and an LLM judges only proposals (rebalancing). Keep that. Sure's routing matrix and consent model are worth reading if an AI feature is ever added, but none is proposed here.
- **Live provider writes (Plaid, SimpleFIN, SnapTrade into the ledger).** Already covered by the shadow-only connector policy; promotion is its own gate.
- **Mobile and desktop shells.** The PWA already exists; a Tauri shell adds nothing the owner has asked for.
- **Multi-user SaaS features** (invitations, trials, impersonation, OIDC, SAML, Stripe). Out of scope by the product definition.

## Bounded sandbox evaluation (from Option A)

Purpose: see three of the ported designs working before writing their design docs, and measure how far Sure's generic importers get with this repository's source shapes. Nothing real touches Sure.

| Item | What to do | What to record |
| --- | --- | --- |
| Where | Docker Compose on the MacBook, or a throwaway project in the NAS Container Manager, with Sure's demo family. Never the Studio ops account, never a tailnet or public route | Image tag, host, start and stop dates |
| Data | Sure's `demo_data:default` only, plus synthetic CSVs generated from this repository's sample seed. No private records, credentials or account identifiers | The synthetic files used |
| Trades import | Load a synthetic US trade CSV and a synthetic KR trade CSV through Sure's TradeImport (date, ticker, qty, price, optional MIC and currency). Check whether Yahoo prices KR tickers and how KRW holdings appear in a USD-preferred family | Which columns mapped, which failed, how KR prices behaved |
| Statement Vault and coverage | Upload synthetic PDFs with period text; check detection, suggested account, and the coverage map's statuses over a year with deliberate gaps | Screenshots of the coverage grid; how `ambiguous` and `duplicate` arise |
| Rules and transfers | Create two accounts with offsetting synthetic transactions; observe auto-match, rejection, cross-currency tolerance; write one rule, preview, apply, edit, observe deactivation | The exact behaviors to carry into items 4 and 5 |
| Recurring and insights | Enable preview features on the demo family; read `get_bill_audit`, `get_insights`, `get_paycheck_plan` over MCP with a static token from a local Claude Code session | Which outputs the owner found useful; which assumptions (pay cadence, categories) they rest on |
| Sankey | Compare the Sankey totals with the income statement for one demo month and confirm the netting rules in the docs | Any disagreement and its cause |
| Exit | Stop and delete the containers and volumes; keep only notes and screenshots under the private review folder | A one-page note feeding the three Priority 1 and 2 design docs |

Budget: one to two working days. The evaluation is optional for items 1 and 3, which can be designed from Sure's documents alone, and most useful for items 2, 4, 5 and 6.

## Sequencing

1. Owner reads this review and picks the option and the first two backlog items. Default proposal: item 1 (coverage calendar) and item 2 (MCP endpoint), because both are read-only, need no new store, and make the owner acceptance routine from the November 20 checkpoint easier to run.
2. Optional sandbox evaluation, in parallel with the first design doc.
3. Design doc, synthetic tests, PR and bounded acceptance per item, following the existing gates: no deployment or private adoption from a merge, no new write path without its own authorization, no change to the held items (actual comparison, Hometax, briefing publication).
4. Liabilities (item 3) only after the owner scopes which obligations and evidence are in the first slice; it changes the product's headline wording and the support matrix.
5. Revisit Option D only if item 5 or 6 proves larger than the spending ledger can carry.

## Decisions for the owner

- Confirm Option C as the main line and that Sure will not become a system of record for any account.
- Approve or decline the sandbox evaluation, and if approved, pick the host (MacBook Docker or NAS Container Manager) and the dates.
- Pick the first two backlog items. The proposal is items 1 and 2.
- Say whether the MCP endpoint may expose rebalance proposal status and saved tax plans, or only the source, coverage, holdings and tax-scenario reads.
- Decide whether liabilities enter planning now or stay deferred until the current account-inventory decisions are applied.

## References

- Sure repository: README, `docs/llm-guides/architecture.md`, `docs/llm-guides/providers.md`, `docs/hosting/mcp.md`, `docs/hosting/balance-anchors.md`, `docs/api/imports.md`, `docs/api/account_statements.md`, `docs/llm-guides/wealth-agent-harness.md`, `docs/llm-guides/wealth-blueprint.md`, `docs/roadmap.md`, `config/schedule.yml`, `app/models/holding_lot.rb`, `app/models/holding_lot_disposal.rb`, `app/models/account_share.rb`, `app/models/insight/generators/`.
- This repository: [product definition](personal-finance-observatory.md), [support matrix](support-matrix.md), [next increments](next-increment.md), [implementation status](implementation-status.md), [spending plan](../superpowers/plans/2026-11-21-us-kr-spending.md), [connector coverage](../operations/finance-connectors.md), [data sources](../data-sources.md), [CLI envelope](../../lib/cli/common.ts).
