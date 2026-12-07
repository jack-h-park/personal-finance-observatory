# Cash inflow: financial income in the lead card and the filter

## Intent

`/cash-inflow` should say how much of the inflow is financial income (dividends plus interest). Today the lead card shows only the total, its change and the monthly average, and the existing dividends-plus-interest filter is labelled in a way that does not read as financial income.

## Decisions

- **Definition: money actually received.** Dividends net of withholding, interest as deposited, within the chosen range, source and currency. It is not the tax-return figure, and the page says so wherever the figure appears.
- **Filter:** no new option. The `investment` option is relabelled "Financial income" and moved next to "Excluding earned income". The URL value stays `investment`.
- **Lead card:** beside the monthly average, one figure per part of the current filter, each with its share of the headline total and its change against the previous period:

| Filter | Parts |
|---|---|
| All | Earned income, Financial income, Other |
| Excluding earned income | Financial income, Dividends, Interest, Other |
| Financial income | Dividends, Interest |
| Earned income | Salary, Bonus, Expense payout |
| A single category | none |

## Approaches

- Relabel and extend the lead card (chosen): reuses the existing filter and totals.
- A tax-basis view (gross, calendar year, against the comprehensive-taxation threshold): needs account exemptions and gross-up of bank interest, which is a separate project.

## Non-goals

Tax-basis figures, new filter values, changes to the chart, the composition card layout or the period table.

## Follow-up: averages over completed months

The first version showed each part's total but not its monthly average, and the monthly average divided the range total by every calendar month, including the one in progress.

- Each part of the lead card leads with its monthly average; the total, share and change follow.
- Every `/cash-inflow` average (lead card and period-table footer) divides completed months only, and the lead card says how many. A range with no completed month shows no average.
- Range totals still include the month in progress.
- The Overview's inflow tile reads the same figure, so its label names the 11 completed months.
- `/spending` and the Overview's income-and-spending card are unchanged.
