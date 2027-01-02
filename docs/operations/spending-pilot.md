# US and Korea spending pilot

This local pilot imports normalized synthetic CSV and API fixtures, saved
SimpleFIN Chase Checking runs, paired Samsung Card and BankSalad workbooks, and
saved SnapTrade Chase card activity paired with a Chase issuer CSV into SQLite.
The CLI uses workspace-local roots and makes no provider requests. Product scope and
operating targets are documented in the
[spending plan](../superpowers/plans/2026-11-21-us-kr-spending.md).

## Implementation status

Updated November 22, 2026 (America/Los_Angeles).

| Area | Verified scope | Open work |
| --- | --- | --- |
| Local import and ledger | Preview and apply, hash-based archival, row provenance, exact replay, overlapping files, and retention of legitimate repeated purchases. Synthetic checks also covered concurrent apply, settlement and original currencies, and links for payments, transfers, and refunds. The paired workbook and saved API paths record held rows with source row numbers. | Add edited classifications, reviewed merges, and recovery. |
| US checking | Saved SimpleFIN posted rows and an issuer activity CSV agreed in their overlap and reconciled to the saved balance. The CLI reuses the collector's saved-run verifier, maps checked transactions to a reviewed inventory ID, and preserves reviewed classifications. Replay of one run and application of overlapping saved runs preserved totals. | Owner-reviewed adoption in the operating inventory and acceptance of the collection window, product coverage, and reconnect behavior for spending. |
| US cards | An issuer export reconciled to a closing statement and to payment evidence from checking. the reviewed Chase card reconciled 337 SnapTrade card activities against the issuer CSV with a zero signed-amount difference. The saved-input CLI preserved totals on exact replay and a seven-row overlapping import. | Establish SimpleFIN coverage for new the reviewed Chase card card activity. Verify original-purchase evidence for refunds and a foreign-currency sample with the original amount. Other cards require product-specific validation. |
| Korea card and BankSalad | The Korean workbook adapter imports domestic single-payment approvals and linked cancellations. It links unambiguous BankSalad observations and holds ambiguous or shifted dates. A saved issuer/export pair and a reordered overlapping subset were verified in an isolated ledger. Selected statement cycles reconciled to billed principal in a separate evidence review. | A real installment sample, independently downloaded overlapping exports, and explicit review of card identity and unresolved observations. The issuer's approval date is available for the observed cancellations. The separate cancellation processing date is unresolved. |
| Operating integration | The owner has a local archive convention under `FINANCE_RECORDS_DIR/spending/`, with separate statement, activity, and card-only export folders. Pilot ledgers and detailed receipts remain private. Local spending panels appear in `/accounts` and `/data-ops` when the development ledger is configured. | Production ledger adoption and scheduled collection for spending. |
| Combined isolated ledger | 955 unique USD and KRW transactions, including two BofA purchases, 29 balanced payment pairs, and unchanged Korean billing evidence. A review linked 93 Samsung BankSalad observations through one-to-one legal-name normalization without changing spending. | A follow-up merchant alias review linked 68 more observations to existing purchases. It left 62 Samsung observations and two Robinhood credits held. Transaction counts, native currency totals and billing evidence were unchanged on replay. |

Use the issuer activity export to record spending and link cancellations.
Use billing statements when reconciling an amount due, a card payment, or a
specific coverage gap. A statement's informational cancellation table is
evidence of cancellation. Establish its effect on a bill from the charged
line items and total, or an explicit billing-cycle field. A cancellation may
already appear in activity, so supplemental statement notices must not
create a second refund. Selected matched statements close the pilot checks
for those cycles. Routine statement collection is optional for tracking spend.

## Open the local spending view

In a development checkout without operating environment values, set
`SPENDING_PILOT_DB` to the absolute path to the combined ledger under
`state/spending.sqlite`. Keep its sibling `records/` directory beside
`state/` so the page can verify archived review evidence. Run the development
server on loopback.

```sh
FINANCE_MODE=sample SPENDING_PILOT_DB="$pilot_ledger" \
  pnpm exec next dev --hostname 127.0.0.1 --port 3391
```

Open `http://127.0.0.1:3391/spending`, or use the Spending item of the sidebar.
Its tabs are `/spending/transactions` and `/spending/review`; old
`/cash-flow/spending` links answer with a 307 to the matching tab.
For the accompanying `/accounts` and `/data-ops` views, seed the sample
portfolio database in the same checkout with `pnpm seed:sample` if needed.
The spending coverage and review panels link to the selected account.
The development database opens read-only. If available, set `SPENDING_PILOT_BANKSALAD_OBSERVATIONS` to the
absolute path to the normalized BankSalad `observation.json` beside its
manifest. The page verifies the observation hash and matches the workbook
hash to the ledger before using observation dates and amounts. Held rows
without linked dates remain visible across month filters. Optional private account
labels and coverage notes can be stored in `account-labels.json` beside
`state/`. The file maps language keys (`en` and `ko`) to account IDs with
`label` and optional `note` fields. Ledger IDs are displayed by default.

Purchase totals use transaction dates when available. Refunds use posted
dates. Payments and transfers appear as transactions and are excluded from
spending. Account coverage shows the first and last available posted dates
without assuming continuity. A held observation may be a source row pending
an issuer match, so it does not increase ledger spending.

Each account also gets a coverage status, computed from the published ledger
alone (`lib/domain/spending-coverage.ts`). The expected gap is the 90th
percentile of the gaps between the account's posting days in the year before
its last posting, and at least seven days. The account is behind when more
days than that gap plus three have passed since its last posting. It is
unknown with fewer than six gaps, and dormant after 180 idle days. The ledger
does not record which months a source covered, so a rarely used card can show
as behind while its source is current. The status line shows the gap and the
idle days so the reader can tell. The accounts page draws twelve month
squares per account. The spending summary lists the behind accounts with
their last posting, and the header names them when nothing else needs review.

Choose 12 or 24 calendar months, including the current partial month. The
summary leads with the combined KRW equivalent and shows USD and KRW native
totals as a breakdown. A single signed monthly trend and the category, merchant
and purchase rankings use the same KRW basis. The monthly table and transaction
details retain original settlement amounts. Category and
merchant rankings open a filtered transaction list. Individual purchases open
the exact transaction while retaining the selected account and analysis period.
Data review contains account coverage, held observations, and evidence guidance.

The optional private `category-hints.json` beside `state/` accepts version 1.
Its `usdIssuer` object maps canonical transaction IDs to category labels
previously matched to issuer CSV rows. Its `usdNotion` object maps normalized
merchant descriptions to reviewed category labels. Keys use Unicode NFKC, lower
case, and collapsed whitespace. Optional `merchantAliases` uses the same keys
for reviewed display labels and merchant grouping. Issuer labels take precedence. For the pilot,
issuer transaction matches used reviewed account identity, both dates, signed
cents, and description. Notion references used consistent labels with a
confirmed observation or repeated dates, excluding duplicate-marked rows.
The local page reads this file only for labels. The BankSalad observation file
supplies Korean labels through ledger links whose date and amount agree.
Keep the source exports and category mappings private.

The combined view looks up the transaction posting day's USD-to-KRW exchange
rate in the existing `historical_fx_rates` table. When the day has no quote, it
uses the most recent quote within the preceding seven calendar days. It rounds
each signed conversion to won before summing. Unpriced rows retain their native
amounts and are identified as omitted from the KRW equivalent. Development can
use an explicit rate database via `SPENDING_PILOT_FX_DB`. Sample finance data is
never used to price the private spending ledger.

### Review bank debits with an unclear purpose

Use the posted bank record to establish the debit and its source account.
Review the payment detail, a receipt, or the owner's confirmation to
establish whether the debit represents a purchase, a reimbursement, a
balance top-up, or a transfer. A wallet name, a generic transfer type, or
an amount similar to a previous expense is insufficient to establish the
purpose. A confirmed purchase can enter spending with no category when the
item details are unavailable. Preserve any explicit owner classification
with its evidence and date.

Deduplicate repeated observations of the same posting to the same account.
Use a stable reference where available. For overlapping bank exports, use
the account, compatible timestamps, amount, description, and adjacent
running balances. Keep distinct account postings even when they relate to
one payment. Link those postings as counterparts only when the evidence
establishes that relationship.

Keep unresolved cases in the private review record with the posting date,
signed amount, bank description, and evidence needed to resolve the case.
Keep personal transaction details and raw source files outside the code
repository. Verify monthly deltas and exact replay before publishing any
approved batch.

### Publish a read-only snapshot

Production enables the route, navigation and panels in private finance mode
when `FINANCE_STATE_DIR/spending-readonly/snapshot.json` is present. Use the
existing owner-only HTTPS gateway and keep the app listener on loopback. A
development ledger flag cannot enable a production route.

Build a projection from the reviewed isolated ledger using
`pnpm exec tsx scripts/export-spending-view.ts` with the absolute ledger path,
publication date and optional absolute BankSalad observation path. Redirect
stdout to a private file. Compare transaction counts, totals and hold counts
with the source ledger before publishing it. Stage the file with owner-only
permissions. If the scheduled review runner is installed, publish manual
batches through the same guarded receiver while the runner is paused. Adopt
the manually updated ledger and matching snapshot as the new local baseline
before resuming the runner. All operating writers must use the receiver lock.
The app
serves only the projected fields and displays the publication date. Raw
evidence, SQLite and ingestion configuration stay at their existing locations.

## Import saved SnapTrade Chase card activity

Prepare a private workspace, its confirmed primary account inventory, and a
binding with `accountId`, `providerAccountId`, and `maskedSuffix`. The Chase CSV
carries no account identifier, so confirm at download that it belongs to that
card. The saved SnapTrade JSON contains `fetchedAt`, `account` with `id`,
`maskedSuffix`, `product`, and `rawType: "CREDITCARD"`, the complete `data` array
from the activities endpoint, and `pagination` with `offset: 0`, `limit`, and
`total`. A truncated page fails validation. Keep the saved response and CSV
private. The importer reads only these saved files and the local account metadata.

```sh
pnpm spending:import --workspace "$pilot_dir" --accounts "$inventory" \
  --binding "$binding" --input "$snaptrade_snapshot" --chase-csv "$issuer_csv"
```

Review projected totals, `held` rows, and `fallbackMatches` without matching
descriptions. Row numbers are one-based data records
in the indicated source, excluding the Chase CSV header. The importer compares
the SnapTrade settlement date and signed USD amount to the issuer posting date
and signed amount. It prefers description matches, uses purchase dates to
disambiguate repeated purchases, and accepts a date-and-amount fallback only
when exactly one unmatched row remains on each side. The issuer type supplies
classification. Merchant returns offset purchases. Card payments, fees, and
recognized statement credits and balance payouts remain visible outside net
spending. Unmatched rows, ambiguous matches, unfamiliar classifications, and
conflicting existing records stay on hold. Refund and payment counterpart
links require separate evidence.

Apply the reviewed matches by repeating the same command with
`--apply --review-token TOKEN`. The archive retains exact input bytes, their
hashes, and cross-source row references. The workspace-local SQLite ledger
uses stable SnapTrade activity IDs for overlap. A new ID that resembles an
existing transaction is held for review. Retain held evidence for subsequent
review with corrected or more complete source files.

### Monthly SimpleFIN coverage check

SimpleFIN Bridge remains the primary source for US bank and card transactions.
SnapTrade serves primarily as a brokerage connector. Its saved card data is a
the reviewed Chase card fallback for the verified SimpleFIN historical coverage gap.

During the pilot, check that card approximately once a month in the existing Bridge
connection. Use an account-scoped read for the preceding completed month and
compare posted dates, signed amounts, and row counts against the Chase issuer
CSV for the same window. Record the coverage dates, missing or unmatched rows,
and any provider warning in the private pilot evidence. Include purchases,
refunds, and card payments when present. Record a zero-activity month as
inconclusive for transaction coverage. Keep this as a read-only check until
the card has matched issuer activity and any cross-source overlap has been
reviewed before switching the ledger source.

## Import a saved SimpleFIN Chase Checking run

Use an existing private workspace, a built and trusted `finance-connectors`
checkout, its non-secret Chase Checking selection config, and a
`banking/1.0` latest-good JSON pointer. The importer calls the collector's
read-only `readBankRun` to validate the pinned run, checksums, and source
provenance. Neither a collection command nor a credential file is needed.
Pin a copy of the pointer when the collector may publish a new run during
review. Keep both the pointer and the producer's immutable records.

Prepare a private inventory file with a unique primary account ID and
confirmed owner. The private binding names that ID and the two identities
from the already-reviewed Chase selection config.

```json
{
  "accountId": "example-checking",
  "providerAccountId": "example-provider-account-id",
  "connectionId": "example-connection-id"
}
```

```sh
pnpm spending:import --workspace "$pilot_dir" --accounts "$inventory" \
  --binding "$binding" --input "$pinned_pointer" \
  --simplefin-config "$chase_checking_config" --connector-repo "$connector_repo"
```

Preview without decisions to list held posted rows and their fingerprints.
Use the original normalized transaction table to inspect the one-based row
numbers. A private decisions file has `schemaVersion: 1` and a `decisions`
array. Copy a row's `fingerprint` fields (`sourceId`, `postedDate`,
`amountMinor`, and `descriptionSha256`), add a reviewed `kind` and a
nonempty `basis` describing its evidence. For payments and own transfers,
an optional `transferRef` can retain a counterpart reference.

For a cross-source duplicate, preview with the classification decisions
first. A held row may show `linkCandidateId` when the posting has one
matching ledger entry. Check the account, posting date, currency, signed
amount, bank description, and classification against the saved source.
Add `linkToTransactionId` to the decision only when those checks confirm
the same posting. This attaches an observation to the existing transaction
and retains its original source and classification. A one-to-one provider
ID binding is stored with the link. Competing postings, conflicting
classifications, changed provider records and attempts to remap the binding
remain held. Later saves still require a valid reviewed fingerprint.

Run preview with `--decisions "$decisions"` and review the projected totals,
excluded count, held rows, and `pendingIgnored`. Repeat with the same inputs
plus `--apply --review-token TOKEN`. The ledger is under
`private-data/personal-finance-offline/state/` within the workspace. The
archived artifact includes the validated run, original provenance pointers,
manifest hash, and relevant decisions. Preview output and archived data may
contain private account and transaction references.

The importer groups checking transactions by their New York posted date and
keys them by account and provider transaction ID. Confirmed payments,
own-account transfers, and deposits remain outside net spending. An
unreviewed row, a mismatch with the decision fingerprint, or a change to an
accepted transaction is held. Pending rows remain out of the ledger.
An overlapping run can add evidence to a known transaction. Missing rows in
a later export never remove retained history.

## Schedule reviewed SimpleFIN spending refresh

The Mac Studio system LaunchDaemon `com.jackpark.stock-observatory.spending-review`
runs the review code as `runtime` every 30 minutes. The daily SimpleFIN collector
runs separately on that host. The review runner pins each saved run, writes
`runs/<run-id>/preview.json`, and invokes the local receiver after an exact
approval. Hermes monitors the services. Neither the collector nor reviewer
requires an interactive session.

A SimpleFIN preview with only existing transaction matches and no holds or
issues closes automatically through the same approval and publication journal.
The runner retains the provider evidence without adding a spending row.

Keep the runner configuration and state outside Git. The configuration
uses absolute paths for `pointer`, `accounts`, `binding`, `simplefinConfig`,
`connectorRepo`, `checkout`, `node`, and `tsx`. `publishCommand` is an
argument array invoking the receiving script on the operating host. The receiver's
last argument is the expected previous operating snapshot hash.
Initialize `runs/seed/snapshot.json` and
`runs/seed/private-data/personal-finance-offline/state/spending.sqlite`
from the same accepted state, copy its records and label files alongside
the ledger's state directory, and set `current.json` to `{"run":"seed"}`.
The active run selected by `current.json` owns the current ledger and
snapshot. Retain earlier run directories and their receipts for provenance.

Put reviewed importer decisions in `runs/<run-id>/decisions.json` and
refresh the preview with `python3 scripts/spending-daily.py tick CONFIG`.
Check the proposed changes and record the exact approval with
`python3 scripts/spending-daily.py approve CONFIG RUN_ID REVIEW_TOKEN`.
The next tick applies that approval only when the recomputed preview
matches the token and has no issues or holds. Pending provider rows remain
outside the applied batch. A stale or incomplete approval leaves the run
available for review and does not change the operating view.

On the serving host, invoke
`python3 scripts/spending-daily.py receive SNAPSHOT OWNER_HTTPS_URL PREVIOUS_SHA`
with the candidate snapshot on standard input. The receiver checks the
previous hash and atomically replaces the snapshot. The live check loads
the transaction detail for each new posting. A durable receiver backup
allows a failed check or interrupted recovery to restore the prior bytes. If an approved run publishes evidence only, the
receiver verifies the existing snapshot without rewriting it. If an
interrupted run may have published, the next tick retries the prepared
candidate before adopting the new local ledger. An unexpected operating
snapshot hash requires reconciling the competing publication first.

### Collect and review the Amex and Amazon cards

Install the card collector launch agent on the collector host with the
merged finance-connectors CLI and a separate mode-0600 SimpleFIN batch config.
The operating selection includes Chase Checking and two USD cards. The cards
use the existing grant and the verified `americanexpress.com` and
`amazon.syf.com` institution domains. The operating collection schedule is
10:05 Pacific local time and the review timer checks every 30 minutes.
The collector stores immutable runs and updates each account's latest-good
pointer. Actual provider history can be shorter than the requested window.

For multiple accounts, put source-specific paths under `sources`, keyed by
the connector's connection key. Each entry supplies `pointer`, `binding`,
and `simplefinConfig`, with optional localized `accountLabels` and
`carryDecisions`. Keep the inventory and publisher shared. Use bindings with
`accountKind: "credit_card"` for cards. Existing checking bindings retain
their prior shape and New York posting-day convention. Card runs use the UTC
posted day supplied by the connector. The ledger permits one approved mapping
per canonical account and provider identity.

For a verified credit card whose provider display name omits the word
`Card`, set `expectedAccountName` in the private card binding to the exact
display name returned by the provider. The account ID, connection ID,
canonical inventory ID, and currency checks still apply. A name change
requires review of the binding.

Enable `carryDecisions` to seed a new preview from the last applied run of
the same connection. The runner verifies its archived evidence hash before
writing `carried-decisions.json`. To edit the carried set, copy that file
to `decisions.json` and add reviewed decisions for new transactions. A previously reviewed row must still match its signed
amount, posted date, source ID, and original description hash. Review new
purchases and merchant refunds, and record repayments as card payments and
explicit card benefits as other. Pending rows and unreviewed credits are
excluded from publication. Same-day, same-amount card purchases with
different provider IDs remain distinct. Each batch needs its own exact
approval, including an overlap-only batch.

Issuer files can supplement unavailable history or resolve an exceptional
item. The daily review uses the stored SimpleFIN run and does not require a
monthly issuer statement.

If a verified SimpleFIN run has only pending rows or no posted rows, the
runner reports `no_posted_activity` and leaves the operating snapshot in
place. That status describes the archived run. It does not establish an
issuer's historical coverage. An account with new posted rows is still
subject to the exact review-token gate.

## Run the Korean workbook importer

Use a dedicated, existing private workspace outside Git. Set up the pinned
extractor Python environment with `make python-env`. The CLI uses the project
virtual environment when present. `STOCK_PYTHON_BIN` can select a local
interpreter with `openpyxl`.

Prepare a private account inventory file with a valid primary account ID and
confirmed owner. Prepare a separate private binding for that one card.
`samsungCardNumber` must equal the masked value in the Samsung workbook.
`bankSaladPaymentMethod` must equal the exact label in the BankSalad workbook.
A workspace can hold several cards. Each account keeps the binding it was first
imported with, and an approval already recorded under one account is refused
under another.

```json
{
  "accountId": "sample-card",
  "samsungCardNumber": "0000-****-****-1234",
  "bankSaladPaymentMethod": "Example Samsung Card"
}
```

```sh
pnpm spending:import --workspace "$pilot_dir" --accounts "$inventory" \
  --binding "$binding" --input "$samsung_xlsx" --banksalad "$banksalad_xlsx" \
  --from "$banksalad_period_start" --to "$banksalad_period_end"
```

A family card (`본인가족구분` is `가족`) needs `"samsungHolder": "가족"` in its
binding. If BankSalad does not track the card, set `bankSaladPaymentMethod` to
`null`: the rows then come from the Samsung workbook alone, over its whole
window, and no BankSalad links or holds are recorded for that card.

The dates are the declared inclusive BankSalad export window (YYYY-MM-DD).
The Samsung workbook declares its own window. Review projected totals,
`evidenceLinked`, and `held` (workbook, Excel row, reason). Repeat with the
same inputs plus `--apply --review-token TOKEN` to apply exactly that preview.
Held rows stay outside spending. Apply archives both workbooks by SHA-256 and
records the held rows and accepted evidence in the same SQLite transaction.
The ledger is at `private-data/personal-finance-offline/state/spending.sqlite`
within the workspace. Use a fresh preview after any intervening apply.

Only the Samsung export contributes transaction amounts. Purchases key on card,
approval date, and approval number. A cancellation must match one original
approval, and repeated or conflicting cancellation histories are held. The
approval date also serves as the ledger date until independent posting or
cancellation dates are available. The original workbooks retain the issuer's
other fields. BankSalad links require a one-to-one match on date, signed amount,
and normalized merchant across the retained ledger and the submitted rows.
When only a leading or trailing company marker differs, a debit can link if
both sources have exactly one matching date and signed amount and the remaining
merchant names agree. The retained ledger must also have a single candidate.
Unknown matches, conflicting identifiers, and installments remain in the
review records. This path does not import issuer statements or authenticate to
either service.

## Existing foundations

| Foundation | Reuse and boundary |
| --- | --- |
| [Account inventory](../architecture/account-inventory-foundation.md) | Reuse validated, unique primary `inventory.accountId` values with explicit owner metadata. Existing bank aliases and statement evidence help review provider-to-inventory mappings. Legacy registrations and new cards without a primary ID need owner-reviewed metadata before a live pilot. Account label, masked suffix, and default owner cannot establish identity. |
| [Finance connector exports](finance-connectors.md) | Keep credential handling and polling in the producer. Its separate `contracts/banking/v1/run.schema.json` and SimpleFIN bank pilot already separate posted/pending and retain run hashes, raw JSON pointers, revisions, account references and last-good/status. Start the US bank-side pilot from that contract. Bank v1 is USD-only and does not establish card coverage. The producer currently describes a 45-day initial and 14-day repeat window, including an observed warning on larger requests. The spending plan's 30-day overlap is a future collector adjustment. SnapTrade/Fidelity position exports remain independent. |
| [Records and state roots](../architecture/private-storage.md) | Use the existing resolver. The sample stores original normalized input bytes under `records/spending/` by hash, and the dedicated `spending.sqlite` under `state/`. A future reviewed private adapter can use the corresponding `FINANCE_RECORDS_DIR` and `FINANCE_STATE_DIR` boundaries. The portfolio refresh has no dependency on this ledger. |
| [Bank statement extractors](../../scripts/extract-bank-statements.py) and [period evidence](../architecture/statement-period-provenance.md) | Chase and BofA CSVs and Amex Checking PDFs supply dated cash rows and balances, and Korean bank parsers supply account-specific statement evidence. Reuse those readers after checking the relevant product and retaining row provenance, exact decimals and original type fields. Asset-oriented output and balance rows alone cannot distinguish purchases, refunds, card payments and remittances. A totals-only PDF supplies reconciliation evidence. |
| [Actual Budget](https://actualbudget.org/docs/api/) | First comparison for file import, transaction matching and classification rules. Firefly III remains a separate-budget option, and Sure a transaction UI reference. The pilot has no dependency on those apps. |

## Run the synthetic examples

From the repository root, use a dedicated existing absolute scratch directory.
The command reads its explicit inputs and does not load `.env.local`.

```sh
pnpm spending:import --workspace "$pilot_dir" --accounts examples/spending/accounts.json \
  --input examples/spending/first.csv --source synthetic-file --from 2026-10-01 --to 2026-11-10
```

Repeat with `--apply --review-token TOKEN`, using the token printed by preview.
It binds the input bytes, batch metadata, inventory bytes, ledger path and
applied batch count. An intervening apply requires a fresh preview. Exact batch
replay reports `already_applied`. Preview includes projected ledger totals by
month and currency when the batch can be applied, and current totals if it is
held. Issue row numbers count data records from one, excluding the CSV header.

Use `overlap.csv --source synthetic-file --from 2026-11-01 --to 2026-11-30` to
exercise another file from the same stream. November remains USD 24.00 and
KRW 15,000 net. The JSON fixture `api.json` carries its own source and period;
omit the CSV flags. Applying it adds USD 7.00 to November. Its envelope
illustrates the Observatory side of a producer adapter.

## Normalized input contract

- JSON version 1 supplies `schemaVersion`, `mode: synthetic`, `status: complete`,
  `source`, `periodStart`, `periodEnd` and `transactions`. CSV supplies the same
  rows with source and inclusive posted dates passed as flags. A source names a
  stable export stream and its transaction ID namespace across delivery windows.
- A row requires `accountId`, `postedDate`, `description`, `amountMinor`,
  `currency` and `kind`. Dates are YYYY-MM-DD. Amounts are signed integers in USD
  cents or KRW won; money flowing out is negative. Kinds are `purchase`, `refund`,
  `card_payment`, `own_transfer`, `fee`, `tax` and `other`. Only reviewed, posted rows
  belong in this contract. The input contract selects types explicitly.
- Optional columns are `transactionDate`, `sourceId`, the paired
  `originalAmountMinor` and `originalCurrency`, `relatedSourceId` for refunds,
  and a shared `transferRef` for reviewed payment/transfer legs within a source.
  An unresolved refund target stays queryable in `spending_refund_link`. Purchases
  use the transaction month when supplied; refunds use the posted month. In the
  app's spending views, purchases and fees (annual card fees included) add to
  spending and refunds and statement credits subtract. `tax` (payments to or
  refunds from a tax authority, either sign) stays out of spending; `/spending`
  shows the period's net tax on its own line. The import preview's totals still
  count purchases and refunds only. Original amounts remain queryable in the
  ledger.
- The same source/account/stable ID matches exactly. Without an ID, identical
  rows in one batch receive distinct occurrence ordinals. Overlapping exports
  from the same stream match those ordinals, retaining the largest observed
  count and never deleting omitted transactions. This assumes complete, consistent
  posted-day exports from that stream. Changed descriptions or dates on rows
  without stable IDs can require manual reconciliation.
- A changed stable ID payload, repeated stable ID within a batch, or a collision
  on settlement account, posted date, currency and signed amount across sources
  or ID modes holds the batch for review. The pilot does not resolve candidates
  automatically, and shifted posted dates require external reconciliation.
  Raw bytes and batch/row references connect each accepted observation to its
  ledger transaction, even across overlapping imports.
- Apply commits ledger rows and provenance in one transaction after writing the
  content-addressed input. An interrupted apply can leave reusable archived bytes
  without a committed batch. A missing feed does not certify zero spending.
  Operator classification history, reviewed merge/rollback, live coverage and
  reconciliation receipts belong to the private adapter phase.

## Inputs for expanding the pilot

Reuse the verified samples when developing the offline adapters. The inputs
below are for expanding account coverage or checking a case that remains open.

| Source | Sample and fields to confirm |
| --- | --- |
| US cards | Select the two or three highest-spend cards, starting with the relevant Chase, BofA, and Amex Gold products. For each, compare a redacted SimpleFIN discovery and posted/pending export to the issuer activity file and one closing statement. Verify account/connection identity, USD, transaction ID stability, posted versus purchase date and timezone, sign, merchant, credit/payment classification, overseas original amount/currency, and actual earliest available date. Include a refund, card payment, and repeat same-amount purchase. |
| US payment account | Prefer Chase Checking if it pays the chosen cards. Otherwise use the relevant BofA or Amex Checking and confirm that specific product. Obtain matching dates from the account activity export and its statement. Include both legs of a card payment and a self-transfer where available. Compare actual availability against the collector's banking contract. Compare Plaid only if a material account remains missing. |
| Korea BankSalad | Provide a redacted initial export covering up to 12 months and a second export with two completed overlapping months. Preserve headers, sheet names, original cell types, date precision, row order and repeated transactions. Confirm transaction/posting date, merchant, category, payment instrument and stable masked identifier, signed amount and currency, approval/reference IDs, original currency/amount, cancel/refund links, installment count/sequence and purchase-versus-billing values. Include easy-pay duplicates and inter-account transfers when possible. |
| KR/US issuer files and statements | Provide a Korean representative card's approval/activity export and a matched billing cycle with an installment and cancellation. For unsupported accounts or history, prefer CSV, XLSX, OFX or QFX with a stable transaction ID. Capture declared period and opening/closing totals separately. A PDF with monthly totals and no transaction rows can validate totals only. |

Retain mappings and originals privately. Verify exact account and currency
bindings, date-window coverage, product support, and statement-cycle differences
before a live adapter is accepted. The public examples exercise synthetic
import behavior. The archived real-source results apply to the accounts and
periods checked in the isolated pilot.

## Review additional US bank deposits and receive BankSalad files

Use explicit checking or savings bindings for the approved BofA and Amex
saved SimpleFIN accounts. Continue using the original Chase binding and
archive keys. Review each signed transaction before publication. A reviewed
cross-source match may identify a different issuer description by its
target hash, while still requiring a unique account/date/currency/amount
match and the same classification.

For the Samsung BankSalad intake, configure a runner source with
`kind: "workbook"`, a private pointer path and the existing Samsung
binding. On the operating host, register the original BankSalad export
together with the eligible Samsung issuer workbook and the actual inclusive
export window:

```sh
python3 scripts/spending-daily.py enqueue-workbook CONFIG SOURCE \
  BANKSALAD_XLSX SAMSUNG_XLSX FROM_DATE TO_DATE
```

The command pins both workbook contents, binding and period. The next review
tick builds the normal transaction and duplicate preview. Use the existing
approval and publication path. The optional `--keep-holds` records exactly
which reviewed holds stay out when approving confirmed rows and evidence.
This option applies to the workbook source or deposit sources explicitly
configured with `keepHeld`. The published hold list preserves unresolved
observations. Inspect the preview before accepting them. Unmatched BankSalad rows
remain evidence and cannot independently create spending. Re-registering
identical inputs yields the same run and does not change spending totals.
The operating configuration can specify `workbookPython` for the installed
extractor dependencies. Complete an open workbook review or use `reject-workbook CONFIG SOURCE RUN`
before registering a corrected export. Rejection preserves the source and
does not approve a batch. Published holds are tied to the workbook batch;
later exports preserve earlier unresolved evidence.

Keep Samsung issuer coverage current and retain out-of-window or ambiguous
evidence privately. Additional Korean products need their own verified
issuer and account bindings.

### Hana Card, Hana Bank and Toss Bank BankSalad evidence

A `banksalad-evidence` source accepts a BankSalad workbook and a pinned
issuer original (XLSX, XLS or PDF) through the existing `enqueue-workbook`
command. Bind a canonical account and its observed payment label. For a
shared label, use explicit reviewed references and avoid automatic exact
matching. The review tick verifies file hashes, previews links to existing
native-currency spending rows, and exposes unmatched spend observations for
the configured account. Incoming deposits and generic transfers do not
automatically create spending.

A private per-run `decisions.json` may record bank-confirmed row links or
issuer-grouped card transit. Check the original, signed amount and
account before recording the reviewed references. The issuer fee option
accepts explicit outbound remittance references confirmed in bank
activity. It preserves the original workbook, issuer file and decision
hashes and holds competing ledger candidates. Re-run preview after
changing decisions and approve the exact token. Recorded decisions belong
to their run: a row link applies to its own export only and is not carried
to the next one. The normal publisher
preserves existing amounts and shows approved unresolved holds. The
same-file replay never changes monthly totals.

The export for a source without `banksaladSpending` is still registered by hand: the
folder and mail intake below do not feed it. A source with that option is fed from the
inbox (next section). For the next monthly refresh, use the
two preceding completed months and keep originals in the financial-records
inbox. This workflow can use already archived issuer evidence; new issuer
exports are needed only for an uncovered period with relevant activity.

#### BankSalad spending: the exception to the issuer-binding rule

Korean spending normally enters the ledger only from an issuer original, with
BankSalad as corroborating evidence. Some accounts have no issuer file the
runner can read: their history came from one-time reviewed imports, and the
evidence path above only links to rows that already exist, so new months never
reached the ledger. For those accounts a `banksalad-evidence` source may opt in
to BankSalad spending, and BankSalad becomes the record from a start date on:

```json
"banksaladSpending": { "from": "2026-11-04", "sharedLabel": true }
```

- **Trigger.** The newest BankSalad export the inbox archived (whose last day is
  on or after `from`) is queued for the source on its own, with no issuer file
  and no `enqueue-workbook`. Of the exports that end on the same day, the file
  modified last is used; one placed by the mail intake has the time its mail arrived.
  A batch still waiting for a decision keeps its place;
  the next export waits for it.
- **Catch-up order.** After a long wait the newest export may start after the last
  day of the export queued before it, and the days between may be listed only by an
  export in between. Then the export with the latest last day among those that start
  on or before that day and end after it is queued first, and the following ones once
  it is decided. If no export reaches back that far, the newest is queued. An export
  that was already closed or rejected is passed over.
- **Scope.** Only the source's payment label is read. Rows before `from` are
  left to the evidence rules above. A row on or before the last day of the
  account's one-time imports is never inserted (it is held as
  `on_or_before_ledger_end`), so those imports are not repeated. Rows that
  BankSalad spending inserted do not move that day: a later export may still add
  an earlier row that BankSalad listed late. Set `from` to the day after the
  last one-time import.
- **Classification.** A merchant payment (`지출`, money out) is a `purchase`. An
  approval cancellation (`지출`, money in) is a `refund` linked to the one
  purchase with the same merchant and amount; with none or several it is held.
  `내계좌이체` is `own_transfer` and `카드대금` is `card_payment`. Money in from
  someone else (`수입`, a generic incoming `이체`) is not spending and is
  skipped. Anything else, a generic outgoing transfer, cash or a foreign
  currency row, is held.
- **Replays.** Each row gets a stable id from its day, amount, merchant and
  occurrence, so an overlapping later export links the rows already inserted
  instead of adding them again.
- **Edited rows.** When a row inserted earlier is missing from an export that
  covers its day, a new row that resembles it (the same day and amount, the same
  merchant and amount within three days, or the same merchant and day in the
  same direction) may be an edited copy. It is held as `possible_changed_row`
  instead of being counted twice. A row inserted up to three days before the
  export's first day counts as a possible original too, for the same merchant and
  amount within three days, so a copy moved across the start of the window stays
  held. A genuine repeat purchase there is held as well. A row link recorded in
  `decisions.json` settles the copy in its own export only: a later export that lists
  the copy without the original holds it again.
- **Excluded rows.** A held row that the owner excluded is never inserted, also when
  a later export could classify it. It is held as `owner_excluded` and not listed.
  The exclusion follows the row's day, amount, merchant and occurrence. An exclusion
  made before held rows had an identity names its row only by day and amount, so every
  row of the account with that day and amount that would be inserted is held, and
  stays listed. Exclude the right one once more to record its identity.
- **Nothing new.** An export that adds no row, holds only rows that are already
  held or that the owner excluded, and releases no hold closes itself with the
  status `nothing_new`. It needs no approval and publishes nothing, and the next
  export is queued as usual. A run that contains `decisions.json` never closes by
  itself: it waits for approval so the recorded links are applied.
- **Account missing.** An export with no row at all for the payment label, although
  the ledger has BankSalad spending rows of the account on the days it covers,
  closes itself with the status `account_missing`. The label was probably renamed in
  BankSalad, or the account's connection dropped. The intake page shows the source as
  failed with that code, and coverage by transaction rhythm reads unknown instead of
  current. The state stays while later exports still have no row for the label, even
  when they cover no day of the account's ledger rows, and `observatory-spending-health`
  reports it as `<source>: account missing from the BankSalad export`. It clears when an
  export has a row for the account again. Reconnect the account, or correct
  `bankSaladPaymentMethod` in the binding; the next export is then processed as usual.
  Exports that already closed are not read again, so check that the next one reaches
  back to the account's last ledger row.
- **Review.** No approval rule applies: the source refuses `autoCardPolicy`,
  `autoBankPolicy` and `autoFallbackPolicy`, and every batch waits in the Data
  Ops queue, which lists the rows it would insert, unless it changes nothing. A
  batch with new held rows and nothing to insert can be approved too: its rows
  stay out of spending and are listed as held. The inserted rows carry the source
  `offline-banksalad-spending`.
- **Shared labels.** BankSalad names an account only by its payment label. When
  two sources share a label, a row could belong to either, so the tick fails
  (`shared_banksalad_label`) unless the one spending source says
  `"sharedLabel": true`, asserting that it owns the label. Two spending sources
  never share one.

The intake page shows these accounts as fed by the inbox (BankSalad spending,
with its start date) rather than by hand.

### Retained US provider and issuer pairs

Register an explicitly scoped `snaptrade-card` (Chase) or `us-evidence` source,
then enqueue a saved provider JSON and an issuer activity CSV:

```sh
python3 scripts/spending-daily.py enqueue-us CONFIG SOURCE PROVIDER_JSON ISSUER_CSV FROM TO
```

The runner checks queued pairs at its regular interval. Audit the private
preview and use the existing review-token approval; `--keep-holds` publishes
only accepted evidence while preserving unresolved rows. Chase uses the
existing card importer, with SnapTrade as the fallback for the two verified
historical card downloads. The evidence-only source supports scoped SimpleFIN
card captures and retained SnapTrade bank runs. A reviewer can attach pinned
decisions to link an existing USD transaction or record an explicit bank
exclusion. The evidence-only helper creates zero economic rows. A one-day
difference between the captured bank date and issuer posting date requires
an explicit review decision and an exact signed amount match.

Robinhood Checking and Savings can use the scoped SimpleFIN deposit importer. Keep the
existing ledger account identifiers and review retained SnapTrade evidence for
overlap before approving a SimpleFIN batch. An empty deposit run records provider
status without changing the published snapshot. A reviewed deposit decision can
pin an existing transaction on an adjacent posting day with `targetPostedDate`,
`linkToTransactionId`, and `targetDescriptionSha256`. Confirm the original
payment and bank evidence before supplying the date. Keep the provider date in
the fingerprint and preserve the original ledger transaction date and amount.

This queue consumes saved input pairs. Collection and delivery of new files
for accounts outside the scheduled SimpleFIN bindings are separate steps.
An account present in a connection or in a historical batch has no implied
ongoing transaction coverage.


### Scheduled Chase card fallback

The Studio spending review runner can collect Chase card activity from an
existing read-only SnapTrade connection once each Pacific day, starting at
10:15 a.m. Register each card as a `snaptrade-fallback` source with an
existing account binding, a private pointer location, and a
`fallbackCapture` object containing the earliest posted date (`from`) and
the runtime-owned credentials file path (`credentials`). Keep the primary
SimpleFIN source in the same review configuration. The capture reports
the provider's last successful sync day even when the query returns zero.

A nonempty capture stages a pinned provider snapshot. Unknown rows are
held by default. Review the scoped SimpleFIN postings and existing ledger
before entering a `snaptrade-decisions.json` with `snapshotSha256` and
`rows` containing `sourceId`, `kind`, and `basis`. Review overlapping
or shifted posting dates before classifying a new purchase. The importer holds
equal signed amounts on the same account with posting dates within three days
across the two feeds. The normal
review token gates publication. Unchanged captures reuse the same batch;
an empty capture has no economic effect. An issuer statement is useful
for a specific unresolved classification or overlap.


### Samsung and BankSalad folder intake

The Studio review runner can be configured with a private `workbookInbox`
object with absolute `folder` and `binding` paths. Use the validated Samsung
workbook binding. The Studio runtime user owns access to the inbox and intake
state. Copy the original BankSalad workbook and Samsung domestic activity XLSX
with their downloaded names. The scanner waits for a stable file, identifies the
workbook by sheet structure, and archives its original bytes by SHA-256. It
retains either file when its companion has not arrived.

The next review tick pairs intersecting observation windows. Only issuer rows
inside the BankSalad window can enter the review. Unsupported payment instruments
and missing issuer coverage require evidence. An eligible preview approves the
exact token, posts supported issuer transactions, links matching evidence and
retains unresolved rows. The existing immutable publication receipt makes
identical replays safe. The authorized copy path and receipts are private.
The runtime `intake-status.json` reports file and pair status (below). Other file types
are retained as unsupported until their parser contract has been validated.
Keep the general finance inbox and the dedicated spending drop separate.

Further cards in the same Samsung workbook are listed in the inbox's
`additionalCards`: objects with the canonical `accountId`, an absolute `binding`
path and `accountLabels` (`en`, `ko`). Each one gets its own review and receipt.
A workbook that does not list the card is skipped for it. The account must be in
the inventory file first.

- **Pair status.** `published` and `already_published` are in the ledger. `awaiting_review`
  was not published (next item). `no_card_activity` is closed without a publication:
  the pair has nothing to insert, match or link on the days both files cover, and every held
  row there is already listed as held for the account or excluded by the owner. Held rows on
  other days do not keep it open; they belong to another Samsung workbook. A closed pair is
  not previewed again.
- **Waiting pair.** A pair reads `awaiting_review` when its preview reports an issue, or when
  it has nothing to post but a held row, on a day both files cover, that is listed nowhere
  yet. Data Ops does not list it for approval. It is judged again on every tick, and until no
  pair waits, no inbox card is judged by received date (see "Coverage by received date").
  The reason is in `preview.json` in the pair's run folder, `runs/` and the `run` that
  `intake-status.json` gives for the pair: `issues`, and `held` with the workbook, row number
  and reason of each held row. The importer currently reports a problem with a row of these
  files as a held row, not as an issue.
  - A held BankSalad row: look for it in the Samsung workbook. If its purchase is in another
    period, such as last month's purchase with a later cancellation, drop the Samsung
    workbook of that period. The pair closes once another publication lists the row.
  - A held Samsung row is known only by its number in that file, so no other publication
    closes its pair. Correct the card's binding if the reason comes from it. Otherwise the
    pair keeps waiting.
- **Failed pair.** A pair that fails is listed as `failed` with its reason, and the other
  pairs and the BankSalad spending sources are still processed. The inbox and the tick read
  as failed until it is repaired, and the pair is tried again on every tick. A failed
  folder scan still fails the whole inbox, and an unfinished publication stops everything
  until it is recovered.
- **Corrected binding.** After a change to a card's binding, a pair that was closed, failed
  or left waiting is judged again under the new one. A published pair is not. This holds
  for the inbox only: any other source keeps its open review until it is decided or rejected.
- **Known limit.** The scan recognizes a Samsung workbook by a row of the main card. One
  without any is recorded as `unsupported_workbook` and not read, so a further card's
  purchases in it are not posted. Export a wider period that includes a main-card purchase.
  Dropping the same file again does nothing, because it is remembered by checksum. That also
  holds after the card number in the binding was corrected: only a file with different content
  is read again, so export once more for another period.
- **Size.** In a synthetic year of weekly exports with two cards the `runs/` folder grew to
  260 runs and 1.2 GB, about 85 percent of it the full ledger copy each run keeps and most of
  the rest archived workbooks copied along. Nothing removes old runs.

`tests/spending_inbox_load.py` measures that year. It is run by hand from the repository
root, takes several minutes and uses invented data only. It needs the checkout's `.venv`
(`make python-env`), the installed packages (`pnpm install`) and `node` on the `PATH`. It
exits 1 when:

- the weekly exports and one export for the whole year give different ledgers, or the weekly
  ledger differs from what the invented household spent;
- the published snapshot does not list exactly the ledger's rows;
- a tick fails, or new files are not settled after eight ticks;
- a tick with nothing new changes something or takes 600 seconds.

```sh
.venv/bin/python -u tests/spending_inbox_load.py                      # 52 weeks
.venv/bin/python -u tests/spending_inbox_load.py --weeks 6 --seed 2   # a short run on other data
```

The operating acceptance test is a normal Studio tick with a matching pair,
a repeat drop and an overlapping export, plus recovery when a companion arrives
on a later tick. Check current file and review receipts and the live spending
view after publication.

US card sources can opt in to `autoCardPolicy` with a start date (`from`) and
an account-specific `merchants` list of exact, independently reviewed
descriptions. The runner proposes purchases only for unique posted debits
with no same-amount ledger observation on the card within three days.
Existing exact approvals may carry forward. Unapproved merchants, repeated
postings, credits, and bank transfers continue through manual review.

`{"from": DATE, "allDebits": true}` replaces the merchant list: every unique
posted USD debit from `from` on is a purchase unless its description reads as
an issuer charge or cash (interest, fees, finance charge, cash advance,
balance transfer, adjustment, payment). Merchant descriptions vary between
postings (processor prefixes, store numbers), so an exact list kept missing
repeat purchases. The same-amount rule still holds back possible duplicates.
Credits, issuer charges and repeated postings stay held and out of spending,
and the purchases are approved without them, as the batch review's approval of
confirmed rows does. A policy names one mode, never both.

A policy reaches a capture only while that capture waits for review. A capture
that was approved before the policy was set or widened keeps its qualifying
debits held, and nothing refreshes them while collection fails. Each tick
therefore replays the policy on the holds the source's last published capture
kept: it re-reviews that capture with the policy's choices added, the way an
owner classification on Data Ops does, and posts only when the preview inserts
exactly those rows. A refused replay is recorded in its review directory
(`rejected.json`, `auto_policy_replay_mismatch`) and is not retried for the
same policy and choices. The tick report names each replay under
`autoCardReplay`.

### BankSalad mail intake

BankSalad can mail an export as a password-protected ZIP. With `mailIntake` in the
runner's `config.json`, each tick reads a Gmail mailbox before the folder scan
and places the workbooks it finds in the `workbookInbox` folder, as
`banksalad-` and the start of their checksum. From there they are handled like a file
dropped by hand, so `workbookInbox` must be configured too. A placed file's modification time
is the time its mail arrived. The scan leaves a file alone for its first two minutes, so it
usually reads a placed one on the same tick. Of two exports that end on the same day, the
later mail is used, in whatever order they are read. A person still starts each export in
the app.

```json
"mailIntake": {
  "enabled": false,
  "signingDomain": "example.com",
  "credentials": "/absolute/path/outside/backups/banksalad-mail.json"
}
```

`signingDomain` is the domain whose DKIM signature Gmail must have verified on the mail;
its subdomains count too. The mail step asks Gmail only for mails whose From header names the
export address in `scripts/banksalad-mail.py`, so the mailbox may be used for other things and
no other mail is fetched. Only a mail from that address with that signature is opened. The app
password still gives access to the whole mailbox, so do not use one that receives sign-in or
password-reset mail. The mailbox is only read, never
changed: no mail is marked, moved or deleted. Only the inbox is read, and only the last 60
days of it, so add a Gmail filter that keeps mail from the export address out of Spam and
does not archive it.

Run the commands from the runner's checkout, as the runner's own user, with the interpreter
that `workbookPython` in the config names. A plain `python3` lacks `openpyxl`.

```sh
WORKBOOK_PYTHON scripts/banksalad-mail.py setup CREDENTIALS_PATH
WORKBOOK_PYTHON scripts/banksalad-mail.py check CONFIG
```

- **`setup`** asks for the mailbox address, its Gmail app password and the ZIP password at
  hidden prompts and saves them. The mailbox needs 2-step verification for an app password.
  The file must belong to the runner's user, allow no access to anyone else (mode 600) and
  not be a link; `setup` writes it that way into a folder that already exists. Keep it
  outside every backup set, and check that against the host's backup configuration.
- **`check`** looks at every such mail in the 60 days and writes nothing, also while `enabled`
  is false. It prints each mail's outcome, the period of its workbook and `signedBy`, the
  domains whose signatures Gmail verified. `CONFIG` is the runner's own `config.json`,
  because the state is read from the folder it is in.
- **`run CONFIG`** is what the tick calls. It does nothing and exits 1 unless `enabled` is
  `true`. Do not use it by hand while the runner is active: nothing keeps the two apart, and
  each would overwrite the other's record. Use `check`.

**Turning it on.** Keep this order:

1. Create the credentials file and add `mailIntake` with `enabled: false`.
2. Send one real export to the mailbox and run `check` until its line reads `received`
   (`duplicate` if the same workbook was already dropped by hand). If it reads `unverified`,
   `signedBy` shows what to compare `signingDomain` with. Use only a domain that belongs to
   the exporter. If only a mail delivery service signed it, stop: anyone can send through one.
3. Run the Hermes installer on the ops host, from the runner's checkout. It adds the notice
   job, and it also updates the installed copy of the health check, which must know the mail
   step before that step is on:

   ```bash
   OBSERVATORY_REPO=$PWD FINANCE_OPS_CRON_DELIVER=telegram:<finance-ops-chat-id> \
     deploy/hermes/install-cron.sh telegram:<trader-chat-id>
   ```

   Without the trader target, as the argument or in `TRADER_CRON_DELIVER`, it exits 2.
   Without `FINANCE_OPS_CRON_DELIVER` it skips every `finance-ops` job, and says so. It
   refreshes the scripts of the other jobs too, leaves existing schedules alone and creates
   missing jobs paused, `banksalad-mail-notice` among them.
4. Set `enabled: true` and wait until a tick reports `mail.status` as `checked` in
   `status.json`, beside the config. `mail-intake.json` is no proof: it is written even when
   the read fails.
5. Resume the notice job. Its first run sends a line for each export mail already on record.

   ```bash
   hermes --profile finance-ops cron resume banksalad-mail-notice
   ```
6. Only then set `everyDays: 7` for the weekly request (see the reminder below). The whole
   Saturday reminder fails while `mail-intake.json` is missing.

**Outcomes.** Each mail is judged once (a rejected password excepted, see Recovery) and its
outcome kept in `mail-intake.json` for 90 days. `banksalad-mail-notice` (Hermes cron,
`finance-ops` profile, every 30 minutes) sends one Korean line per outcome, once, and
nothing when there is nothing new.

| Outcome | Meaning | What to do |
| --- | --- | --- |
| `received` | The workbook is in the folder. | Approve on Data Ops what the next ticks list there. |
| `duplicate` | The same workbook is already in the folder or the archive. | Nothing. A mail announced before is not announced again for this. |
| `password_rejected` | The ZIP password does not open it. | Export again with the saved password, or save the new one with `setup`. Announced once for each password saved. |
| `invalid_attachment` | Not one ZIP with one readable BankSalad workbook, too large, or given up. | Export again. |
| `unverified` | From the export address, without the required signature. Not opened. | Look at the mail in Gmail. If it is genuine, compare its signature with `signingDomain` using `check`. At most one line a day, however many arrive. |
| `ignored` | Names the export address in its From header and is not from it. Not opened. | Nothing. Not announced; counted only in a weekly request that is sent, for the last seven days. |

A mail announced as `received` or `duplicate` is never announced as `password_rejected` or
`invalid_attachment` later, for example when a lost record makes the intake judge an old
export under a newer ZIP password. When one mail is found twice, only one line is sent.

A mail that cannot be fetched is tried again on later ticks, after all others. When that has
gone on for 12 hours it is given up as `invalid_attachment`, so that one mail cannot stop the
intake. Send the export again. A mail judged under a wrong `signingDomain` is not judged
again after a correction; send that export again too.

**Faults.** The tick report carries the step under `mail`: `checked`, or `failed` with
`mail_unavailable`, `invalid_credentials_file`, `mail_step_timeout` (60 seconds) or
`mail_step_failed`. A failed step does not make the tick fail, because most network faults
pass. `observatory-spending-health` reports `banksalad mail: not read for 24 hours` when the
mailbox has not been read for that long. The 24 hours count from the last successful read or
the last change to `config.json`, whichever is later, so turning the step on again after days
off raises no alert, and any edit of the config delays a real one. A run stops starting new
mails after 30 seconds and leaves the rest for the next tick; it still counts as a read. The
notice job says once when `mail-intake.json` is unreadable.

**Turning it off.** Set `enabled: false`, and remove `everyDays` with it: that request looks
only at mails, so it would come back every Saturday even when files are dropped by hand. The
health check stops looking at the mailbox. Files already placed are processed as usual.

**Recovery.**

- **Changed ZIP password.** Run `setup` again with all three values. Saving the file makes the
  next tick try every mail that read `password_rejected` once more. If one is still refused,
  that is announced again, once for each time the file is saved.
- **Lost credentials file.** Run `setup` again. If the file may have been read by someone else,
  revoke the app password in the Google account first and make a new one. Also choose a new ZIP
  password for later exports and save it with `setup`; the old one still opens every export
  already mailed.
- **Lost or damaged `mail-intake.json`.** The next successful tick writes a new one and judges
  the last 60 days again. Workbooks already archived come back as `duplicate`, and nothing is
  posted twice. Until then the Saturday reminder fails if `everyDays` is set, and the health
  check reports `not read for 24 hours` at once if `config.json` is older than that, because
  the time of the last read is lost.
- **Lost `mail-notice.json`.** The notice job repeats a line for each mail still on record, up
  to 90 days back, and no longer knows which mails it announced as received.
- **Damaged `mail-notice.json`.** The notice job writes a new one by itself. It announces only
  mails that arrived in the last 24 hours and counts all others as announced, so a line that
  was due for an older mail is not sent. If the file cannot be written, the job sends nothing
  and exits 1 on each run that has something to record.

### Budget

`/spending/budget` compares each month's spending with a monthly limit, one
budget per currency so exchange rates never move a verdict. Fixed costs are
counted apart: a row whose description or merchant label contains a listed
text (case- and width-insensitive) belongs to its group (housing, phone and
utilities, education, subscriptions), and the limit covers the rest. Spending
is purchases and fees less refunds, by the day they happened; taxes and
transfers stay out, as everywhere else. In the month in progress the verdict
also follows the pace: spending above the share of the limit the days so far
allow reads "ahead of pace". Accounts whose data has not arrived through today
are named on the card, since their month can read low.

The owner edits the limits and the fixed-cost texts on the page itself. They
are stored in `data/spending-budget.json` (`SPENDING_BUDGET_PATH`), a file the
serving host owns like `housing-settings.json`: gitignored, never pushed, and
empty by default, so the repository holds no personal values. A file that does
not parse as `{"version": 1, "limits": {"USD": cents, "KRW": won},
"fixed": {GROUP: [TEXT]}}` is reported on the page and no budget is used.

### Cards

`/spending/cards` lists each card's benefits, what has been used, what lapses
next and the annual fee. It reads the published spending snapshot and the
review queue and changes no ledger row or spending total. A statement credit is
detected from its ledger text, including a credit still waiting for review, and
a period whose data has not arrived reads "not confirmed", never "unused".

The serving host owns two files, both gitignored and never pushed:

| File | Setting | Written by | Holds |
|---|---|---|---|
| `data/card-benefits.json` | `CARD_BENEFITS_PATH` | hand, from `data/card-benefits.example.json` | cards, fees, benefits, the text that detects each credit, and where each term was read |
| `data/card-status.json` | `CARD_STATUS_PATH` | the page | marks entered by hand (used, enrolled, received) and late credits moved to the previous period |

After editing the benefit file, check it. A field it does not know is an
error, so a mistyped name cannot turn a benefit or its reminder off unnoticed:

```bash
pnpm cards:check
```

Without a benefit file the page says so and shows no card. A benefit file with
errors shows no card either. A status file that cannot be read leaves terms and
detected use on the page and turns saving off, so the file is not overwritten.

#### Reminders

The Hermes job `card-reminders` (`finance-ops`, 08:00 daily, installed by
`deploy/hermes/install-cron.sh`) sends a Telegram message for what is about to
lapse: a credit with an amount left 10, 3 and 1 days before its period ends, a
yearly opt-in in January, and an award 90, 30 and 7 days before it expires. A
day with nothing due sends nothing, and a day that does not run sends nothing
for that day. An input that cannot be read is reported, and the job exits 1. A
stopped intake is not an error here: the item goes out marked as not confirmed,
and the intake's own health check reports the stop.

To see what would be sent:

```bash
pnpm cards:remind --today 2026-12-28
```

### Kind corrections

The ledger is append-only, so a posted row's kind is corrected beside it rather
than in it. `kind-corrections.json` sits beside the published `snapshot.json`
(`spending-readonly/` under the state folder; in development, beside
`category-hints.json` in the ledger workspace):
`{"version": 1, "rows": {ROW_ID: {"kind": KIND, "note": TEXT}}}`, with the
snapshot's row ids. The page applies them when it reads the publication, and
the publication itself keeps the ledger's kinds, because the runner refuses to
extend a publication whose row kinds differ from the ledger
(`ledger_snapshot_diverged`). A missing file corrects nothing. An entry that
names no row, an unknown kind, a field other than `kind` and `note`, or a kind
the amount's sign does not allow (a credit as a purchase or fee, a debit as a
refund) makes the spending view unavailable, so a typo never shows half a
correction. Use it
for rows posted before a rule existed, such as statement credits recorded as
`other` or tax payments recorded as purchases.

US bank sources can opt in to `autoBankPolicy`:
`{"from": DATE, "moneyIn": true, "descriptions": {EXACT: KIND}, "reviewMoneyIn": [PREFIX]}`.
From `from` on, money into the account is recorded as `other`, outside
spending, and each exact description in `descriptions` gets its kind
(`card_payment`, `own_transfer`, `tax` and so on; a kind that does not fit the
row's direction is ignored). Money in whose description starts with a
`reviewMoneyIn` prefix stays for review even with `moneyIn`: an employer's
deposit can repay spending (choose a refund) or be income (choose other), and
only the owner knows which. An exact description still wins, so a payroll line
can be listed as `other` while the same employer's expense repayments wait. Bank transfer descriptions repeat exactly, unlike card merchants,
so a list is safe here. The runner approves the batch only when the policy
resolves every held row. Otherwise the batch stays in the review queue with
only the rows the policy did not know, so an unlisted debit is never dropped
silently.

A SnapTrade fallback source can name its SimpleFIN source with
`autoFallbackPolicy: {"primary": KEY}`; both must bind the same account. When
every fallback row has its own posted row in the primary's latest capture
(same amount, within three days, one to one), the fallback batch would only
add duplicates. The runner marks it `covered_by_primary` and leaves it out of
the queue. A row the primary lacks keeps the whole batch in review.

Chase documents can be enabled with the inbox's `chaseDocuments` map from
issuer card suffix to canonical ledger account. The supported CSV names are
the original Chase activity export name and the documented archive name.
CSV posting groups are reconciled with multiplicity against the ledger.
A text PDF with the Chase account suffix and a balanced statement summary
reports the purchase total and ledger difference for the statement window.
These formats provide evidence and flag differences. They do not create
spend from an unmatched CSV row or a statement total.

The Studio runner's `ownerReview` option enables processing of decisions
saved from Data Ops. It reads the private owner-review folder next to the
published snapshot. An exact current exclusion is recorded in the ledger
and clears only the corresponding hold. A held SimpleFIN row can also be
classified: a debit as personal spending or a fee, a credit as a refund,
and either as a card payment, an own transfer or other. This is how a card's
refunds enter spending, because `allDebits` approves the purchases and leaves
the credits held outside the batch queue. The runner posts the exact archived
row when it has a verified account, stable provider identity, and no competing
same-amount ledger entry, and later captures carry the decision. Published
holds show the provider's description and keep one identity across captures,
so an exclusion outlives the renumbering of the next one. Other sources and
requests for more evidence remain held. Replay keeps the journal and the financial totals stable. The operating
web release and the review runner can be installed independently.

The Data Ops spending batch queue shows the latest unpublished provider previews.
Review the source descriptions and classify supported transactions there. A batch
approval references the exact preview. The next runner tick revalidates the
approval against the current ledger before applying it. A transaction that still
conflicts with the ledger stays in review. Leaving a row undecided retains its hold.

### Category edits

`/spending/transactions` can set, split and exclude the category of a purchase, and
undo the last change. The edits live in `spending-owner.sqlite`, never in the ledger
or the publication: it sits in the state root on a serving host, beside
`SPENDING_PILOT_DB` in development, or where `SPENDING_OWNER_DB` points.

Editing is off until the file exists. Create it once:

```sh
pnpm exec tsx scripts/spending-owner-store.ts init "$state_root/spending-owner.sqlite"
```

The file cannot be rebuilt from sources, so confirm it is covered by the state backup
(see [finance state backup and restore](finance-state-backup-and-restore.md)) before
the first edit. A file that cannot be read makes the spending pages unavailable rather
than showing totals without the edits.

The pages apply the edits when they read the rows, after kind corrections. A split
counts each part under its category's parent; a part marked as not household spending
leaves every spending total, and the purchase stays listed. Cash flow still pairs a
partly excluded purchase with the bank outflow for its full amount. An edit whose
transaction changed amount, stopped counting as spending or disappeared is not applied
and is listed on the review tab.

Parts add up to the transaction exactly, in minor units. Two people saving from the
same view cannot overwrite each other: the second save is refused.

### Intake paths page

`/accounts/spending-intake` shows, per spending account, how its data arrives, what a
person still does for it, and its coverage. The app does not read the runner config.
On each tick the runner writes `automation-summary.json` beside `batch-queue.json` in the
owner-review folder (`publish_automation_summary` in `scripts/spending-daily.py`), and
the page joins it with the snapshot's coverage and the batch queue.

The summary holds, per configured source: its kind, the accounts its binding names,
whether its files arrive automatically or by hand, which approval rules are on, the last
tick's status, and when its latest capture arrived. Rules appear as names and counts
only; merchant and description lists stay in the config. The summary also lists the
inbox's accounts, the last day each archived workbook kind reaches, the periods of the
archived Samsung workbooks, and the ledger's source names per account. While the mail
intake is on it carries that step's status and counts.

- **Path.** The most automated of an account's sources: automatic approval (an
  `autoCardPolicy` or `autoBankPolicy`), automatic collection (SimpleFIN or the SnapTrade
  fallback without a rule; the fallback rule approves nothing), inbox pairing, or manual
  enqueue (`enqueue-workbook`, `enqueue-us`).
- **Manual only.** An account no source feeds, whose ledger rows all come from
  `reviewed-*` or `owner-reviewed-*` imports. Rows from a source no longer configured
  read as no path. Without the ledger's source names such an account is unknown.
- **States.** A summary older than 90 minutes is stale (warning), and no run reads as
  finished then. A missing summary leaves every path unknown, never automated.
- **How far data reaches.** A SimpleFIN source also carries `dataThrough`, the Los Angeles
  day of the oldest balance as-of time in its last good capture (the fetch time when no
  balance has one), and `lastAttempt` from the collector's `status/<key>.json`: success or
  failed, when, and the error code. A BankSalad spending source carries `dataFrom` and
  `dataThrough`, the period of the export it last queued. An inbox that did not run on the
  tick reports `unknown`, not `checked`.
- **Collection failures.** The pointer keeps the last good capture, so a failed collection
  used to read as already published. The tick now lists such sources under
  `collectionFailed` and reports `attention_required`. The intake page shows the source as
  failed with the collector's error code.
- **Coverage by received date.** `/accounts`, `/spending` and the intake page judge each
  account by how far its data reaches when a fresh summary says so (`receivedByAccount`). A
  bank feed whose capture is in the ledger is current while its data is at most three days
  old, even with no transactions, and behind after that. A BankSalad spending account counts
  only when its export reaches back to the source's `from` date; a later start leaves a gap,
  and the account falls back to the transaction rhythm. An inbox card counts through the
  last day both of its files reach, once no pair waits, and not past a gap between the
  archived Samsung periods. The gap counts only after the card's last ledger row, so gaps
  among older files change nothing. A file-fed account is current once its files reach the
  end of the last complete month. Accounts with neither keep the rhythm rule, and so does
  every account while the summary is missing or stale. The monthly reminder still uses the
  rhythm rule.
- **Queue age.** The intake page counts waiting batches only from a fresh batch queue; an
  old one shows a warning instead of reading as nothing waiting.

In development, point `SPENDING_PILOT_AUTOMATION_SUMMARY` at a summary file; the page reads
`batch-queue.json` from the same folder.

### Monthly export and approval reminder

`ledger-monthly-inputs` (Hermes cron, `finance-ops` profile, Saturday 10:05) sends one
Korean message naming the spending exports last month still needs and the number of
batches waiting on Data Ops. It sends nothing when nothing is owed, and repeats weekly
until the files arrive and the batches are decided. It only reads.

```bash
pnpm exec tsx scripts/ledger-monthly-inputs.ts                       # what it would send today
pnpm exec tsx scripts/ledger-monthly-inputs.ts --today 2027-01-09    # and on another day
```

- **When.** The previous month is asked for from the 3rd, because issuers need a few days
  to post it.
- **What counts as received.** The files the inbox has archived must together cover the
  whole month. A BankSalad range starts and ends at a transaction, not at the export
  window, so it gets a few days of slack. A received month then reads as waiting until
  published pairs cover it. A `no_card_activity` pair counts for the days its two files
  share, and only when the pair of the same two files is published or `no_card_activity` for
  every other card too. It never makes a month done without a published file in it.
- **Weekly BankSalad request.** With `everyDays` on the BankSalad entry, the export is also
  asked for when no mail with a usable workbook (`received` or `duplicate`) arrived in that
  many days, on any day of the month. The line names the period to export, the first of last
  month to today, and how many mails of the last seven days were `ignored` or `unverified`.
  When the last read of the mailbox failed (`error` in `mail-intake.json`), a line under it
  says that an export already mailed may be missing from this check. While the month still
  needs a BankSalad file, the weekly line is shown instead of the monthly one, even when a
  mail arrived this week. The field needs the
  mail intake above, and only BankSalad accepts it. A value above 90 has no use, because mail
  records are kept for 90 days.
- **Evidence sources.** The Hana and Toss sources (kind `banksalad-evidence` in
  `automation-summary.json`) that are fed by hand with `enqueue-workbook` are counted
  here; the inbox never sees them. A BankSalad spending source (`spending` in the
  summary) is fed by the inbox export, so the BankSalad check covers it instead. Each one is owed until a file is enqueued after the month's last day (local
  time), because a file enqueued earlier cannot cover the month. The message names only
  how many of them are owed and the date of the latest enqueue, never a source or account;
  one whose file waits for approval is reported as received.
- **Exit 1** when an input (including `automation-summary.json`, and `mail-intake.json` with
  `everyDays`) is missing or unreadable, when the batch queue or the summary is older than 90
  minutes, or when the inbox or one of its pairs failed, so silence never means that it could
  not check.

BankSalad and Samsung Card are asked for by default. A host replaces that list with
`ledger-monthly-inputs.json` in the state directory: `kind` is an inbox workbook, and
`accounts` is a list of canonical accounts whose coverage says whether a file is owed.

```json
{
  "schemaVersion": 1,
  "exports": [
    { "label": "뱅크샐러드", "kind": "banksalad", "everyDays": 7 },
    { "label": "삼성카드", "kind": "samsung" },
    { "label": "Example Card", "accounts": ["example:card"] }
  ]
}
```

### Spending collector health check

`observatory-spending-health` (every 30 minutes, `finance-ops` profile, delivered
nowhere) exits 1 when the SimpleFIN collector or the review runner is broken or late, when
BankSalad no longer lists an account it feeds (`account missing from the BankSalad export`;
see BankSalad spending above), or when the mail intake is on and its mailbox was not read for
24 hours. A failed inbox pair shows as `spending review: preview or publication failed`. A
batch that waits for a person is not a fault: the weekly reminder above reports it.
