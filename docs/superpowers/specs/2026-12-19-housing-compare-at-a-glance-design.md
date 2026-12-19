# Jeonse vs monthly rent at a glance

## Intent

The jeonse vs monthly rent tab asks for about fifteen inputs before it shows anything. Most people opening it want a rough sense first: at what monthly rent does a jeonse of a given size stop being the better deal? The tab should give that sense with no input at all. The exact comparison of one listing stays available, with fewer inputs in front.

## Goals

- Opening the tab with no query shows an answer: a table of what a jeonse costs a month, for a few deposits and expected returns.
- The table uses the same cost model as today's comparison, including funding the deposit from the actual portfolio (cash first, then sales and their tax).
- The table connects to the affordable rent tab: it shows the rent the cash flow covers and marks the cells above it.
- The listing comparison asks for four things up front (jeonse deposit, monthly rent deposit, monthly rent, expected return). Everything else is folded under "Detailed conditions", filled from settings and defaults.

## Non-goals

- No new cost lines and no change to how a cost line is computed.
- No change to the URL keys, so existing links keep working.
- No editable deposit or return steps in the table.

## Anti-goals

- A table that looks precise while hiding that it assumes values: every assumption it uses is named under it.
- Mixing the table into the listing result so that neither reads clearly.

## Approaches

1. **Break-even table first, slimmed calculator below (chosen).** A table answers the rough question with no input, and the calculator stays for a real listing. Costs four cash-raise plans per page load.
2. **Slimmed calculator only.** Fewer inputs, but a rough sense still needs several tries with different numbers.
3. **A single rule-of-thumb formula.** The simplest, but it drops the sale tax and the actual funding, which are what this tab adds over a formula.

## Design

**The table ("A jeonse as monthly rent").** Rows are jeonse deposits of ₩300M, ₩500M, ₩700M and ₩1B; columns are expected returns of 3%, 5% and 7%. Each cell is the monthly cost of that jeonse with no monthly rent deposit to compare against: loan interest and its tax, what the funded cash and sold holdings give up, the sale tax spread over the contract, insurance and the loss allowance. That is the monthly rent at which the two cost the same, so a monthly rent below the cell is the cheaper option. Each deposit's funding is planned once with the cash raise planner, and the returns only change what the sold holdings give up. Loan, rates, years and the rest come from settings and the same defaults the calculator uses. Under the table: the rent the cash flow covers (from the affordable rent tab's 2023 basis, as the calculator already shows it), the reference return line the tab already has, and one line naming the assumptions. A cell above the rent the cash flow covers carries a short marker saying so. Money that cash and the planner's sales cannot raise is priced at the expected return, as money taken out of other investments, with no sale tax for it: the listing's cost model would count it as free, which understates the cost the more the larger the deposit, and the planner may sell nothing at all (it holds back holdings by its own rules and never sells US brokerage holdings). The row says how much is priced this way and the table is marked partial. A sale tax that could not be computed keeps the figure and marks the table partial.

**The calculator ("Compare a listing").** Below the table. Four fields are shown: jeonse deposit, monthly rent deposit, monthly rent and expected return. The rest (loan, loan rate, official rate, taxable base, the loan tax checkbox, conversion rate, cash rate, years, insurance, loss allowance, keep back, needed by) sit in a "Detailed conditions" disclosure, open when the URL sets any of them. The results stay as they are today. Without a deposit and a rent the calculator shows its empty state, which no longer reads as the tab having nothing to show.

**Default expected return.** 5%, the middle column, in place of 0, so the calculator gives a meaningful answer before the return is touched (my call).

## Left to the builder

The exact copy in both languages, within the repository's copy rules; the marker's wording and look, through the existing UI kit; the table component (DataTable with a caption).
