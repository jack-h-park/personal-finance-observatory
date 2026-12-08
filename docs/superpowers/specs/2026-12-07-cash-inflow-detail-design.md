# Cash inflow: a readable drill-down

## Intent

Opening a period on `/cash-inflow` should answer why it was large. The panel was a flat, unsortable list of every credit with the broker's raw description, so the reader had to add rows up by hand.

## Decisions

- **Summary first.** Credits grouped and ranked by amount, with count and share: dividends by security code across brokers, interest by account, other bank credits by description. The largest eight show; the rest fold away.
- **Account country.** The panel says how much arrived in Korean and in US accounts when both did.
- **List second.** Date, security with its account, amount (the credit's own currency beneath when it differs), withholding. Headers sort through the URL; the default is largest first.
- **Detail on demand.** The raw description, gross amount and classification reason open from the row's name.
- **One name per security.** Taken from holdings and lots by code; a code with neither keeps the source's name for a KRW row and the code otherwise. Stored data is not rewritten.

## Chart: split by account country

Under Financial income, Dividends, Interest and Excluding earned income, with every account country showing, the bars split dividends and interest into Korea and the United States: one hue per category, lighter for the United States, stacked country by country. A segment opens that month's credits for that category and country. The basis is the receiving account, as in the filter and the lead card. All and the earned filters stay unsplit, where more segments would not read.

## Approaches

- Summary above a compact list (chosen).
- Only tidy the existing table: smaller, but still no answer to why a period was large.

## Non-goals

Changes to the lead card, period table or classification.
