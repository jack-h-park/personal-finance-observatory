# Finance connector coverage and shadow observations

## Fidelity shadow reader

`finance-connectors` owns provider credentials and collection. This app only reads completed exports. This integration is opt-in, read-only, and shadow-only: it adds health checks without inserting holdings, cash, activities, tax rows or prices.

Configure these on the private application host after the collector has produced an accepted live run:

```dotenv
FINANCE_MODE=private
FINANCE_CONNECTOR_EXPORT_DIR=/absolute/private/finance-connectors/runtime
FINANCE_CONNECTOR_RECORDS_DIR=/absolute/private/finance-connectors/records
STOCK_CONNECTOR_ACCOUNT_MAP_PATH=/absolute/private/observatory-state/connector-accounts.local.json
FINANCE_CONNECTOR_CONNECTION=fidelity
```

The reader pins `live/latest-good/fidelity.json`, verifies the referenced immutable manifest, all current payload hashes/counts, the versioned schema, account references and raw provenance/dependency hashes and JSON pointers. Sandbox/demo/sample runs and incomplete required sections are rejected. v1 currently accepts complete snapshots only; `unchanged` requires a future section-specific lineage contract. Source dates may be older than the fetch date. Fetch age warns after 36 hours and reports an error classification after 72 hours; configured shadow checks remain warnings so they cannot replace existing accounting inputs.

`STOCK_CONNECTOR_EXPORT_DIR`, `STOCK_CONNECTOR_RECORDS_DIR` and `STOCK_CONNECTOR_CONNECTION` are supported aliases. Conflicting aliases fail closed. Private roots cause private-mode inference; explicitly selecting sample with connector roots is rejected. No SnapTrade credentials belong in this repository or app.

Account mapping uses exact collector account references and separately reviewed instrument identities. Create the local file with mode 0600, outside Git:

```json
{
  "schemaVersion": 1,
  "accounts": {
    "snaptrade:fidelity:PROVIDER_ACCOUNT_ID": {
      "account": "EXACT_EXISTING_ACCOUNT_LABEL",
      "instruments": {
        "snaptrade:PROVIDER_SECURITY_ID": "EXISTING_TICKER"
      }
    }
  }
}
```

Review the provider security ID against Fidelity evidence before adding a mapping; ticker text alone never establishes identity. A conflicting provider symbol is reported. Unknown accounts/instruments, missing positions in either direction, and exact decimal quantity differences produce warning codes. Core money-market funds remain unverified because their inclusion in cash is not established. No labels or mappings are guessed and no economic values appear in shadow warning details.

Collection health is independent from the historical last-good export. Missing, malformed or unreadable latest status stays unknown and warns; it is never treated as success. Review `connector_shadow_valid`, `connector_shadow_fresh`, `connector_last_collection`, and `connector_shadow_positions` after a separately authorized private ingest. This implementation does not run a production refresh or publish Sheets.

Before promotion or scheduling, compare selected accounts, quantities, cash/core treatment, valuation dates and representative activities against current Fidelity/CSV/statement evidence. Complete at least seven successful daily shadow collections and a statement comparison. Positions, balances, activities and tax lots require separate acceptance and cutover decisions. Retain historical CSV evidence and unknown coverage; API absence does not prove zero or deletion.

The vendored `contracts/finance-connectors/v1/run.schema.json` is copied from the private producer's v1 schema. Its SHA-256 and source repository are recorded beside it. Any contract change must update both repositories and repeat a producer-to-consumer synthetic check.

## Account connection coverage view

`/accounts/connections` (the Connections tab of Accounts & Sources) compares
reviewed evidence per account in the United States and South Korea. Store the
reviewed `account-connection-scope.json` in `FINANCE_STATE_DIR` on the private
app host. A version 1 `us-connection-scope.json` remains readable when the new
file is absent. It identifies reviewed accounts. A `shadow` status records
evidence of a recurring collection path. The snapshot has no schedule, last
successful run, or field-level coverage dates.

```json
{
  "schemaVersion": 2,
  "reviewedOn": "2026-01-01",
  "accounts": [
    {
      "key": "example-account",
      "market": "us",
      "label": { "en": "Example account", "ko": "예시 계좌" },
      "sources": {
        "snaptrade": { "status": "pilot" },
        "simplefin": { "status": "discovered" },
        "files": { "status": "required" }
      }
    }
  ]
}
```

Use `shadow` for recurring shadow collection, `pilot` for a reconciled trial,
`limited` for partial returns, `discovered` for account discovery,
`unreturned` for an observed omission, `existing` for a separate operating
feed, and `unknown` for unverified evidence. Korean rows use `other` for the
reviewed provider or supplementary source. Use `keep` or `required` for
`files`. An optional bilingual `detail` can state the specific evidence or
gap. Leave an unverified source absent or use `unknown`.

Keep this snapshot outside Git and omit account numbers, balances, credentials
and raw records. Update it after reviewing evidence. The page displays the
snapshot without querying providers, importing records or reporting live health.

### Review and update procedure

1. Read both country views on the running service. Check the displayed review
   date, row count, source statuses, and details against the host's scope file.
2. Compare each claim with the latest collector result and any relevant issuer
   original. Check schedule registration separately from observed success.
   Read holdings, balances, posted activity, and pending activity independently.
3. Use the source detail to state the fields that are covered and the specific
   evidence still needed. A returned account and a zero-row response do not
   establish activity coverage. For overlapping providers, designate the
   account and fields owned by each source before using any values together.
4. After applying a reviewed scope update on the private host, reload both
   country views and verify the changed rows and the review date. An account
   status update does not authorize an accounting change. Keep approvals and
   economic ingest configuration separate from the scope file.

### November 22, 2026 audit

The running service displayed 22 US accounts and 25 Korean accounts from its
reviewed scope snapshot. The review date matched the snapshot, but several
entries still reflected earlier trials. The table below records the evidence
as of this audit and the changes needed in the private scope.

| Accounts | Verified evidence | Scope update or remaining dependency |
| --- | --- | --- |
| Chase Checking, Amex Checking and Savings, and Bank of America Checking | All four SimpleFIN scheduled collections succeeded on the audit date. | Keep recurring shadow coverage. Note the outstanding November Amex Checking statement comparison and keep existing balance approvals scoped to their accepted evidence. |
| Bank of America Advantage SafeBalance | SimpleFIN returned a separate bank account. | Keep account discovery status pending an independent statement or transaction export. |
| Chase Self-Directed | SnapTrade recurring shadow collection succeeded. All 137 overlapping buy and sell rows matched the original CSV. QACDS was excluded from the trade comparison. | Keep SnapTrade as the holdings and trade collection path. The original CSV remains useful for coverage and independent checks. |
| Fidelity Individual TOD and CMA | SnapTrade recurring read-only collection had six successful dates at the audit. | Keep the seven-run verification open. Reconcile the seven CMA SPAXX dividend events in shadow and check that each appears once. |
| Robinhood Checking and Savings | The first SnapTrade shadow run returned both accounts. SimpleFIN returned overlapping posted activity, and neither account was in the SimpleFIN daily batch. | Replace the pilot status with recurring shadow and state that the first run is verified and repeat operation remains to be observed. Use SnapTrade for these bank accounts. |
| Robinhood Mid-term, Long-term, and Agentic | SnapTrade returned holdings for all three accounts in the first run of the daily workflow. The existing integration remains the trade source. | Mark recurring shadow for holdings only. State the existing trade source separately and preserve the adjusted-cost-basis hold. |
| Merrill Edge CMA | The later SimpleFIN response returned the account and four securities matched original quantities. One cash-like holding requires identity review. The inspected window returned pending activity without posted activity. | Change from unreturned to limited. Use SimpleFIN for holdings in shadow and issuer CSVs for posted trades. Confirm repeat coverage before relying on the feed. Plaid Investments is deferred because of usage-based pricing. |
| Korean won demand deposits at Saemaul, KB, and Hana | CODEF returned scoped balances and history. The November 23 Korean-date intraday response is preserved separately and the closing-day collection is scheduled. | Retain pilot status. Record the closing window only after success. Preserve original statements for historical gaps and post-demo updates. |
| Hana foreign currency and Saemaul member shares | Existing CODEF authentication returned both products with balances in the account list. Transaction coverage is unverified. | Change from unverified to account found. Keep issuer originals for activity. |
| Toss Bank demand deposits and savings subaccounts | Original XLSX and PDF paths exist. BankSalad is supplementary and its comparison found an omission in one posted transaction window. | State which originals are already held and ask for the next missing period only. Keep joint ownership separate. |
| Mirae ISA and general/CMA | Current ISA holdings and cash and the CMA certificate valuation were independently confirmed and applied after owner approval in [PR #426](https://github.com/jack-h-park/personal-finance-observatory/pull/426). Production checks confirmed the sold position was absent and the CMA valuation counted once. | Record certificate evidence and retain originals. Remove the stale CMA discrepancy language. Keep activities in shadow. |
| Mirae IRP and child pension accounts, Samsung pension and RSU, Mirae gold, and KakaoPay Securities | Reviewed holdings captures and owner confirmations updated their evidence. The gold and RSU accounts were confirmed empty, and KakaoPay Securities was confirmed closed. | Reflect the captured pension holdings and reported account states. Preserve separate child ownership and exclude the historical certificate aggregate from duplicate counting. Keep pension observations in shadow. |
| Samsung Card | The issuer's November statement reconciled to the bank debit plus welfare-point credits. | Record the completed statement reconciliation and preserve issuer evidence for future cycles. |

The private account inventory remains the source for exact dates, evidence
paths, and file requests. Card and crypto rows have their own scope and should
not be counted as completed bank or brokerage connections.

## Owner-approved current asset snapshots

An explicit balance or holding approval can be represented by
`approved-current-assets.json` in the private finance state directory. This is
a mode-0600 file with schema version 1 and an `observations` array. Each row
matches one existing self-owned USD account by its exact institution and
account labels and records its ISO business date and source snapshot SHA-256.
A cash row sets `kind: "cash"` and `amount`. A holding row sets
`kind: "holding"`, `ticker` and `quantity`. Quotes and FX use the existing
valuation sources. Record only explicitly approved observations in this file.

The current asset summary and the Holdings page use the approved current
quantities. The summary replaces matching keys and preserves unrelated
observations. A holding with a changed quantity retains its prior cost for
reference and suppresses the gain and lot-count display. A duplicate, conflicting or missing match leaves the approved
file unapplied. A later existing observation takes precedence. Account-level
portfolio value and cash-equivalent holdings must stay outside a cash receipt
when they would overlap an existing cash or position row. This entry point
leaves the activity, income and tax ledgers intact. Verify the applied row
count and the resulting current asset summary after publishing a private file.

### First KRW balances for housing savings and membership capital

An owner-approved first balance can be recorded in
`approved-first-balances.json` under the private finance state directory.
Use a regular mode-0600 file and publish it atomically. The reader accepts
schema version 1 with an `observations` array. Each observation has exactly
these six fields:

| Field | Value |
| --- | --- |
| `institution`, `account` | Exact canonical institution and account labels. Reuse the existing private account labels. |
| `kind` | `housing-subscription` for housing subscription savings principal, or `membership-capital` for cooperative member shares. |
| `balanceWon` | Nonnegative whole won as a JSON number. Use the confirmed principal or capital balance. |
| `asOf` | Observed date in Korea, `YYYY-MM-DD`, no later than the current Korean date. |
| `sourceSha256` | Lowercase SHA-256 of the reviewed balance evidence or dated owner confirmation record. The application checks the field format. The operator verifies the evidence before publishing. |

Use one observation per account and only owner-approved personal balances.
The reader rejects an invalid batch or duplicate identity. An account already
observed by the operating sources takes precedence over a first-balance
observation. Keep the source files and approval records private.

Total Assets and Overview count housing savings principal in cash and
membership capital in its own class. These observations affect the current
total, allocation and latest chart point. They do not backfill past snapshots
or create transactions, statement periods, or account ownership attestations.
Web writes are not required. Preview against the existing current asset
summary and compare both the overall change and the two class changes before
publishing a private file.

## US activity feed (first stage)

The goal is for collected SnapTrade activity to feed the US trade ledger, so
routine CSV downloads stop. The parts live under `scripts/us-feed/`. So far they
change no figure.

| Module | What it does |
| --- | --- |
| `activities.mjs` | Turns one brokerage account's raw activity into the rows the file parsers write. Core sweep trades make no row, a Merrill reinvestment's two rows become one, and anything unmapped is a finding, never a guess. |
| `merge.mjs` | Decides what the feed adds beside the files. Files own every day up to the account's cutover and every day a later file covers; the last five days of each of those windows, and the four days before a later file, are matched row by row. |
| `lots.mjs` | Rolls open lots forward from a holdings export. Chase sales consume first in, first out. Merrill and Fidelity sales, and shares transferred in, ask for a new export. A Fidelity position holds an average cost. |

`tests/us-feed-replay.test.mjs` replays saved provider reads against the issuer
files. Both hold private data, so it is skipped unless their folders are named:

```bash
STOCK_TRIAL_DIR=... STOCK_TRIAL_MERRILL_DIR=... STOCK_TRIAL_RECORDS_DIR=... pnpm exec tsx --test tests/us-feed-replay.test.mjs
```

`STOCK_TRIAL_RENAMES=OLD:NEW` applies a ticker rename to the run. The replay
covers Chase, Merrill and the Fidelity brokerage account; the Fidelity cash
management account comes with its own stage.

### Shadow mode

Each refresh compares the mapped accounts with their collected runs and changes
no figure. Without `us-feed-accounts.local.json` in the private state directory
(or `STOCK_US_FEED_MAP_PATH`) nothing runs. Create the file with mode 0600,
outside Git:

```json
{
  "schemaVersion": 1,
  "connections": { "CONNECTION_KEY": { "exportDir": "/absolute/runtime", "recordsDir": "/absolute/records" } },
  "accounts": [{
    "connection": "CONNECTION_KEY",
    "accountRef": "snaptrade:CONNECTION_KEY:PROVIDER_ACCOUNT_ID",
    "brokerage": "Chase",
    "fileAccounts": { "transactions": "LABEL_IN_TRANSACTION_ROWS", "positions": "LABEL_IN_HOLDINGS_EXPORT" },
    "mode": "shadow",
    "cutover": null
  }]
}
```

`brokerage` is `Chase`, `Fidelity` or `Merrill`, with at most one compared
account each. `mode` is `off` or `shadow`; `live` is not supported yet. Each
connection names its own folders, because the collector writes each under its
own root.

Every check is a warning, so none stops a refresh. Details carry codes, tickers
and dates, never amounts.

| Check | Fails when | What to do |
| --- | --- | --- |
| `us_feed_<broker>_collection` | the run cannot be read, was collected more than 36 hours ago, or the last collection failed | check the connector run |
| `us_feed_<broker>_rows` | a row is on one side only, an activity cannot be mapped, or the lots could not be rolled cleanly | read the named rows; a lot finding asks for a holdings export |
| `us_feed_<broker>_positions` | a rolled quantity differs from the provider's | `quantity_waiting` for three weekdays, then `quantity_differs` |
| `us_feed_<broker>_cash` | the last printed balance plus later flows differs from the provider's | look for a missing or doubled row |
| `us_feed_map` | the map is invalid or asks for `live` | fix the file |

`positions` also says when it cannot compare: `export_account_not_found` means
`fileAccounts.positions` matches no row of the holdings export, and
`export_has_no_securities` that the export lists none while the provider does.

A run is compared only up to the day it was collected. An export or a printed
balance newer than that reports `run_older_than_export` or
`run_older_than_anchor` until the next collection.

Since when each quantity has differed is kept in `us-feed-state.json`
(`STOCK_US_FEED_STATE_PATH`).

Still to build, in order: Merrill collection in `finance-connectors`, the switch
to live, Fidelity cash management, Robinhood gaps, and US bank balances.
