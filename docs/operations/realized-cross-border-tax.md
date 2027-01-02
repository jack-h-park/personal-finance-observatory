# Sales and tax by country

`/realized/cross-border` shows one year's closed lots beside what Korea and the
US each charged on them. It is reached from **Tax Lots → Realized → Tax by country**.

## What it reads

- **Sales** come from the same `realized_lots` rows as `/realized`. Each row shows
  proceeds, cost and gain in won and in dollars together (dollar cost at the
  acquisition-date rate, dollar proceeds at the sale-date rate, as on
  `/realized`), with the holding period and short/long term.
- **Tax figures** come from a reviewed private file,
  `realized-cross-border-tax.json`, in the Observatory state directory
  (`FINANCE_STATE_DIR`, the same place as `foreign-tax-credit-evidence.json`).
  It is never committed. The [synthetic example](../../examples/realized-cross-border-tax.synthetic.json)
  shows the shape; every value in it is invented.

A sale counts as taxed by both countries when its `brokerage` value is listed in
the year's `koreaReturnBrokerages`; every other sale of the year is US-only.
A Korean resident reports foreign stock sold through any broker, so list every
brokerage whose stock sales appear on the Korean return's per-sale statement,
US brokerages included. Crypto sales are always US-only, even at a listed
brokerage: the Korean foreign-stock return covers securities only.

## The record, per year

| Field | Meaning |
|---|---|
| `korea` | The filed Korean foreign-stock capital gains return: reported gain, basic deduction, tax base, national tax and local income tax as paid, filing date and document labels (with an optional SHA-256). |
| `us.status` | `estimated` until the amended return's figures are recorded, then `filed`. A `filed` status without `amended` figures is rejected, so an estimate is never shown as final. |
| `us.rates` | Marginal federal short- and long-term rates, NIIT and state rate, as fractions, with `rateSource` saying where they came from. |
| `us.originalReturn` | Filing date and the foreign tax credit claimed on the original return, shown as context. |
| `us.amended` | Federal, NIIT and state tax attributable to these gains from the amended return. Once present with `status: "filed"`, these figures replace the estimate. |
| `korea.paid` | Payment dates of the national and local tax, with at least one receipt or payment confirmation as `evidence`. Without it the tax is shown as filed, not paid. A payment slip with no stamp is not a receipt. |
| `us.scheduleD` | The filed return's Schedule D: `netShortUsd` and `netLongUsd` (signed), `deductionUsd`, `carryOutShortUsd`, `carryOutLongUsd`. Enter only from a return. |
| `us.ordinaryIncomeUsd` | Ordinary income on the filed return, kept for later estimates. |
| `choices` | Recorded decisions: `id`, `label`, `status` (`planned`, `filed`, `decided`) and `amountKrw` (`null` until known). |
| `koreaRefundClaim` | `planned`, `filed` or `decided`, with the amount once known (`null` until then). |

## On Tax by Year

`/tax-years` reads the same file. Korea's tax is `paid` with `korea.paid`, else
`filed`. A US figure from `us.amended` is labelled as computed from the return,
never as paid, and while `us.status` is `estimated` the estimate below is shown
as an estimate. These figures cover the sales both countries tax, not every sale
of the year. `us.scheduleD` supplies the carried loss. A gain on the Korean
return that differs from the ledger's is listed under "items to check". A
missing or invalid file leaves the ledger figures and says so.

## The US estimate

While `us.status` is `estimated`, the page nets the year's short- and long-term
dollar gains on the sales taxed by both countries (a net loss in one term
reduces a net gain in the other), then multiplies by the recorded marginal
rates: the federal rate for each term, NIIT on the total and the state rate on
the total. A net loss overall is zero. Rows without a dollar gain or a term are
left out and counted on the page. This is a marginal-rate approximation, not a
return calculation, and not tax advice: it ignores bracket boundaries, loss
carryovers and credit limits.

## Replacing the estimate

When the amended return is filed, set `us.status` to `"filed"` and fill
`us.amended`. When the Korean refund claim is filed or answered, update
`koreaRefundClaim`. No code change is needed. The file is read on every page
load; a file that fails validation is reported on the page with the reason,
and the sales table still renders.

The won gain on the sales taxed by both countries is compared with the gain on
the Korean return; a difference is shown, not corrected. The return is the
filed figure.
