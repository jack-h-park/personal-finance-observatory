# Housing compare: deposit cards instead of the glance table

## Why

The "jeonse as monthly rent" table (2026-12-19 design) still did not read. A reader could not tell
what a cell meant (money paid, or return given up), which of the three return columns applied to
them, why a cell was far from deposit × return ÷ 12 (the loan and cash are priced at their own
rates), or what the table concluded. They also could not check where the "rent the cash flow
covers" figure came from without leaving the tab.

## Approaches

- **A. Keep the table, one column, a sentence per row.** Least change; still hides why a cell is
  not deposit × return.
- **B. One card per deposit, one return at a time, a verdict on top (chosen).** Each card says the
  monthly equivalent, how the deposit is raised and what each part costs, so the number explains
  itself. The return is a three-way switch, 5% by default.
- **C. Solve the largest deposit the cash flow covers.** Needs a cash-raise plan per candidate
  deposit; the verdict of B gives nearly the same answer from the four deposits already planned.

## Design

- The section keeps its accent card. It holds the return switch (3%, 5%, 7%; query key `g`,
  default the tab's default return), the verdict line and the cash-flow basis disclosure.
- Verdict, from the deposits shown, at the chosen return, against the rent the cash flow covers:
  all within it, none within it, or "up to X, from Y above". No verdict when the ceiling is unknown.
- Below it, one plain card per deposit (3억, 5억, 7억, 10억), two to a row:
  - the monthly equivalent, rounded as before;
  - how it is raised: loan, cash, holdings sold, and money priced at the return as taken from other
    investments, each shown only when non-zero;
  - what it costs a month: the non-zero cost lines with the same labels as the listing cards;
  - the reading: a monthly rent with no deposit below the figure costs less; a badge when it is
    above what the cash flow covers.
- The cash-flow basis disclosure shows, to the won, the affordable tab's 2023 basis: months
  averaged, earned and financial income, income, expenses less rent and where they come from, the
  rent covered, the ordinary-month figure and the share left to bonuses, with a link to the tab.
- The existing "how this is worked out" disclosure keeps the assumptions and notes.
- The listing comparison below is unchanged.

## Left to the builder

Card layout details, the exact wording, and the order of the cost lines (the engine's order).
