# Cash raise planner: page layout

## Problem

The page stacks the planner's outputs in calculation order, so the answer (which
plan, what it costs in tax, how the amount is put together) has to be assembled
from three cards. The sales list is very long, a negative tax figure is shown
without saying it is a reduction, and a plan comparison of zeros appears when
nothing needs to be sold.

## Approaches

1. Keep the layout and only fix labels and spacing. Cheap, but the answer stays
   scattered.
2. Lead with a verdict, choose a plan from cards, list sales by account, and
   fold the supporting detail away. **Chosen.**
3. A step-by-step wizard. More clicks for a page that is read repeatedly with the
   same inputs.

## Design

Calculation, parameters and links are unchanged; this is presentation only.

1. **Form.** "Keep back in cash" becomes "Cash not to use". The subtitle is one
   short sentence.
2. **Verdict card.** The shown plan, its tax effect in words (added, reduced or
   none), and the amount as `needed = cash used + sales per year + not raised`.
   When cash covers the amount, it says nothing needs to be sold and no plan
   cards or sales are shown.
3. **Plan cards.** One link card per plan with its tax effect and realized gain;
   the shown plan is marked. The full comparison table is folded below them.
4. **Sales.** Per year, grouped by account, one line per holding.
5. **Folded detail.** Cash counted, holdings not sold and caveats, and the notes.
   A folded section with something to report shows the count on its heading.
   The not-advice line stays visible under the verdict.
