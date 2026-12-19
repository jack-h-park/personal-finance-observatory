# Housing: affordable rent and jeonse vs monthly rent — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a Housing page with two tabs (affordable rent, jeonse vs monthly rent) and a Housing settings tab, computed on the server from data the app already holds.

**Architecture:** Pure calculation modules under `lib/housing/` (tax, params, income attribution, affordability, comparison) are tested in isolation. A thin adapter, `lib/adapters/housing-income.ts`, reads inflows through the existing `getCashInflow` / `getCashInflowRows`. The pages call these modules and the existing cash-raise planner (`getCashRaiseInput` + `buildCashRaisePlans`). Personal defaults come from a host-owned `housing-settings.json`, built like `lib/net-worth-settings.ts`.

**Tech Stack:** Next.js 15 server components, TypeScript, better-sqlite3, `node:test` run through `tsx` (`pnpm test`).

**Spec:** `docs/superpowers/specs/2026-12-18-housing-rent-and-jeonse-design.md`

## Global Constraints

- **Public repository:** no real amounts, employer name, employer pay-item names or personal income in code, tests, fixtures, docs or commit text. Fixtures use invented figures and labels such as `EXAMPLE PAYROLL` and `EXAMPLE YEAR-END INCENTIVE`.
- **Built-in settings defaults are neutral:** loan 0, no expected spending, no incentive rule, no taxable base.
- **Inputs:** go in the URL query. Won amounts use the same strict parser as the cash-raise page. An unreadable entry is reported and never guessed.
- **Copy:** Korean-first through `lib/ui-copy` with English alongside. Every state (empty, partial, error) is worded for a person, following `workspace-governance/docs/ux/guidelines.md`.
- **Amounts:** all in KRW. Income figures are take-home deposits, and the page says so beside the ratio.
- **Fixed rates:**
  - Deposit interest tax: 15.4%.
  - Local income tax: 10% of national.
  - Default official rate: 4.6%.
  - Default rent ratio: 25%.
  - Default contract length: 2 years.
  - Default sensitivity step: ±2%p.
  - Minimum spending months for the reference average: 6.
- **The 2023 basis:** year 2023, counted by attribution year with the settings rule (spec § "2023 basis").
- **Repository text:** English. Never quote the maintainer in it.

## Review Focus

1. **An empty or partial 2023 basis:** with no 2023 salary rows, or fewer than 12 months, the page shows "partial" with the count, and never a confident figure. The test lives in Task 4.
2. **Loan larger than the deposit, or a deposit funded entirely by the loan:** `L` is capped at `D`, the funding target is 0, and the planner is not called. The test lives in Task 6.
3. **No flip:** when jeonse and monthly rent sell the same amount, the break-even return does not exist. The page says the answer does not depend on the return, and does not divide by zero. The test lives in Task 6.
4. **Short funding:** when the planner cannot raise the full need, the cost is shown as partial with the unfunded amount. The test lives in Task 6.
5. **A taxable base not entered, with the loan tax on:** the loan tax line reads "not computed", and the total is marked partial instead of using 0 tax. The test lives in Task 6.

---

### Task 1: Korean progressive income tax and the loan benefit tax

**Files:**
- Create: `lib/housing/tax.ts`
- Test: `tests/housing-tax.test.ts`

**Interfaces:**
- Produces:
  - `KR_INCOME_TAX_BRACKETS: readonly { upToKrw: number; rate: number; deductionKrw: number }[]`, where the last bracket uses `upToKrw: Infinity`.
  - `krIncomeTaxWithLocalKrw(baseKrw: number): number`, returning national plus 10% local, rounded to whole won.
  - `loanBenefitTax(args: { loanKrw: number; loanRatePct: number; officialRatePct: number; taxableBaseKrw: number; daysUsed: number; daysInYear: number }): { gapPct: number; imputedKrw: number; taxKrw: number }`.

- [ ] **Step 1: Write the failing tests**

```ts
test('the tax table is the current national table plus 10% local', () => {
  assert.equal(krIncomeTaxWithLocalKrw(0), 0)
  assert.equal(krIncomeTaxWithLocalKrw(14_000_000), 924_000)        // 6%
  assert.equal(krIncomeTaxWithLocalKrw(200_000_000), 61_666_000)    // 38% band: (76,000,000 − 19,940,000) × 1.1
})
test('the loan benefit is taxed at the margin above the base', () => {
  const r = loanBenefitTax({ loanKrw: 250_000_000, loanRatePct: 2.0, officialRatePct: 4.6, taxableBaseKrw: 180_000_000, daysUsed: 365, daysInYear: 365 })
  assert.equal(r.gapPct, 2.6)
  assert.equal(r.imputedKrw, 6_500_000)
  assert.equal(r.taxKrw, 2_717_000)                                 // 6,500,000 × 38% × 1.1
})
test('a benefit that crosses a bracket is taxed in both', () => {
  const r = loanBenefitTax({ loanKrw: 1_000_000_000, loanRatePct: 3.6, officialRatePct: 4.6, taxableBaseKrw: 145_000_000, daysUsed: 365, daysInYear: 365 })
  assert.equal(r.imputedKrw, 10_000_000)
  assert.equal(r.taxKrw, 4_015_000)                                 // tax(155M) − tax(145M)
})
test('a loan at or above the official rate has no benefit', () => {
  assert.equal(loanBenefitTax({ loanKrw: 300_000_000, loanRatePct: 5, officialRatePct: 4.6, taxableBaseKrw: 100_000_000, daysUsed: 365, daysInYear: 365 }).taxKrw, 0)
})
```

- [ ] **Step 2: Run and confirm the failure**

Run: `pnpm exec tsx --test tests/housing-tax.test.ts`. Expected: FAIL, because the module is not found.

- [ ] **Step 3: Implement `lib/housing/tax.ts`**

Brackets as data, upper bound with deduction:
- 14,000,000: 6%, deduction 0
- 50,000,000: 15%, deduction 1,260,000
- 88,000,000: 24%, deduction 5,760,000
- 150,000,000: 35%, deduction 15,440,000
- 300,000,000: 38%, deduction 19,940,000
- 500,000,000: 40%, deduction 25,940,000
- 1,000,000,000: 42%, deduction 35,940,000
- Infinity: 45%, deduction 65,940,000

Other rules:
- `gapPct = max(official − loanRate, 0)`, rounded to 4 decimals to avoid float noise.
- `imputed = round(loan × gap/100 × daysUsed/daysInYear)`.
- `taxKrw = tax(base + imputed) − tax(base)`.
- A one-line comment says the table is the one place a law change goes.

- [ ] **Step 4: Run and confirm the pass**

Run: `pnpm exec tsx --test tests/housing-tax.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib/housing/tax.ts tests/housing-tax.test.ts
git commit -m "feat(housing): Korean income tax table and loan benefit tax"
```

---

### Task 2: Housing settings file

**Files:**
- Create: `lib/housing/settings.ts`
- Modify:
  - `lib/cash-raise/params.ts`: rename the private `amount` to an exported `parseWonAmount(value: string | undefined): number | null`, with unchanged behaviour, and use it inside the file. Also export the private `isDate` and `addMonths` for Task 3.
  - `config.ts`: add `stockHousingSettingsPath: env('STOCK_HOUSING_SETTINGS_PATH', repoPath('data/housing-settings.json'))` beside `stockNetWorthSettingsPath`, with the same host-owned comment.
  - `.gitignore`: add `data/housing-settings.json` beside `data/net-worth-settings.json`.
- Test: `tests/housing-settings.test.ts`

**Interfaces:**
- Produces:
  - The settings type:

    ```ts
    export type HousingSettings = {
      loanKrw: number; loanRatePct: number; officialRatePct: number; taxableBaseKrw: number
      cashRatePct: number; insuranceRatePct: number; conversionRatePct: number; ratioPct: number
      expectedSpendKrw: number; incentivePattern: string; incentiveMonth: number
    }
    ```

  - `DEFAULT_HOUSING_SETTINGS`, with values:
    - `loanKrw` 0
    - `loanRatePct` 0
    - `officialRatePct` 4.6
    - `taxableBaseKrw` 0
    - `cashRatePct` 0
    - `insuranceRatePct` 0
    - `conversionRatePct` 0
    - `ratioPct` 25
    - `expectedSpendKrw` 0
    - `incentivePattern` `''`
    - `incentiveMonth` 1

    A value of 0 or `''` means not entered.
  - `parseHousingSettings(input): { settings: HousingSettings; errors: { code: 'not_a_number' | 'out_of_range' | 'write_failed'; field?: keyof HousingSettings }[] }`.
  - `housingSettingsFromFormData(formData: FormData)`.
  - `getHousingSettingsState(filePath?): { settings; path; custom; error }`.
  - `saveHousingSettings(settings, filePath?)`.
  - `resetHousingSettings(filePath?)`.

  All of these mirror `lib/net-worth-settings.ts`, with the same atomic write and the same "unreadable means defaults plus a reason" behaviour.

- [ ] **Step 1: Write the failing tests** (invented figures)

```ts
test('the built-in defaults carry no personal values', () => {
  assert.equal(DEFAULT_HOUSING_SETTINGS.loanKrw, 0)
  assert.equal(DEFAULT_HOUSING_SETTINGS.taxableBaseKrw, 0)
  assert.equal(DEFAULT_HOUSING_SETTINGS.expectedSpendKrw, 0)
  assert.equal(DEFAULT_HOUSING_SETTINGS.incentivePattern, '')
  assert.equal(DEFAULT_HOUSING_SETTINGS.officialRatePct, 4.6)
  assert.equal(DEFAULT_HOUSING_SETTINGS.ratioPct, 25)
})
test('won fields take the strict won parser, rates take decimals, and bad entries name their field', () => {
  const ok = parseHousingSettings({ ...asStrings(DEFAULT_HOUSING_SETTINGS), loanKrw: '₩100,000,000', loanRatePct: '2.0', incentivePattern: 'EXAMPLE YEAR-END' })
  assert.deepEqual(ok.errors, [])
  assert.equal(ok.settings.loanKrw, 100_000_000)
  assert.equal(ok.settings.loanRatePct, 2)
  const bad = parseHousingSettings({ ...asStrings(DEFAULT_HOUSING_SETTINGS), loanKrw: '1억', ratioPct: '120', incentiveMonth: '13' })
  assert.deepEqual(bad.errors.map((e) => [e.field, e.code]), [['loanKrw', 'not_a_number'], ['ratioPct', 'out_of_range'], ['incentiveMonth', 'out_of_range']])
})
test('save, read back, unreadable file and reset', () => { /* same shape as tests/net-worth-settings.test.ts */ })
```

Limits:
- Rate fields: 0 to 30. `ratioPct`: 1 to 100. `incentiveMonth`: 1 to 12.
- Won fields: 0 to 10,000,000,000.
- `incentivePattern`: up to 64 characters, stored trimmed.

- [ ] **Step 2: Run and confirm the failure**

Run: `pnpm exec tsx --test tests/housing-settings.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement the `parseWonAmount` export, `lib/housing/settings.ts`, the config entry and the `.gitignore` line**

Won fields use `parseWonAmount`.

- [ ] **Step 4: Run and confirm the pass**

Run: `pnpm exec tsx --test tests/housing-settings.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib/cash-raise/params.ts lib/housing/settings.ts config.ts .gitignore tests/housing-settings.test.ts
git commit -m "feat(housing): host-owned housing settings file"
```

---

### Task 3: Query parameters for both tabs

**Files:**
- Create: `lib/housing/params.ts`
- Test: `tests/housing-params.test.ts`. Run `tests/cash-raise-*.test.ts` unchanged.

**Interfaces:**
- Consumes: `HousingSettings` (Task 2), and `parseWonAmount`, `isDate` and `addMonths` from `lib/cash-raise/params.ts` (exported in Task 2).
- Produces:
  - `HOUSING_PATH = '/housing'`, `HOUSING_COMPARE_PATH = '/housing/compare'`, `HOUSING_SETTINGS_PATH = '/housing/settings'`.
  - `type IncomeBasis = 'recent' | '2023'`.
  - `parseAffordableParams(raw, settings): { basis: IncomeBasis; ratioPct: number; expectedSpendKrw: number | null; unreadable: [field, text][] }`.
    - `basis` defaults to `'2023'`.
    - `ratio` defaults to `settings.ratioPct`.
    - `spend` defaults to `settings.expectedSpendKrw`, with 0 → `null`.
  - `parseCompareParams(raw, settings, today: string): CompareParams`:

    ```ts
    export type CompareParams = {
      depositKrw: number; wolseDepositKrw: number; rentKrw: number
      loanKrw: number; loanRatePct: number; loanTax: boolean; officialRatePct: number; taxableBaseKrw: number | null
      returnPct: number; cashRatePct: number; years: number
      insuranceRatePct: number; lossAllowancePct: number; conversionRatePct: number
      neededBy: string; keepBackKrw: number
      error: 'needed_by_past' | 'needed_by_invalid' | null
      unreadable: [string, string][]
    }
    ```

    Query keys:
    - `D`, `d`, `R`: won amounts.
    - `L`: won, default from settings, capped at `D` when `D > 0`.
    - `rl`, `off`, `e`, `c`, `ins`, `loss`, `conv`: percents. Defaults come from settings where a setting exists (`conv` from `conversionRatePct`); `e` and `loss` default to 0.
    - `B`: won, default from settings, 0 → `null`.
    - `tax`: `'0'` means off; on by default.
    - `T`: whole years 1 to 10, default 2.
    - `by`: date, same rules and 6-month default as the cash-raise parser.
    - `keep`: won.
  - `affordableHref(p, patch)`, `compareHref(p, patch)`.

- [ ] **Step 1: Write the failing tests**

```ts
test('the basis defaults to 2023 and the ratio and spending come from settings', () => {
  const p = parseAffordableParams({}, { ...DEFAULT_HOUSING_SETTINGS, ratioPct: 30, expectedSpendKrw: 4_000_000 })
  assert.deepEqual([p.basis, p.ratioPct, p.expectedSpendKrw], ['2023', 30, 4_000_000])
  assert.equal(parseAffordableParams({}, DEFAULT_HOUSING_SETTINGS).expectedSpendKrw, null)
})
test('an unreadable amount is reported, never guessed', () => {
  const p = parseCompareParams({ D: '5억', R: '1,500,000' }, DEFAULT_HOUSING_SETTINGS, '2026-12-18')
  assert.equal(p.depositKrw, 0)
  assert.equal(p.rentKrw, 1_500_000)
  assert.deepEqual(p.unreadable, [['D', '5억']])
})
test('the loan is capped at the deposit and the tax is on by default', () => {
  const p = parseCompareParams({ D: '200000000', L: '300000000' }, DEFAULT_HOUSING_SETTINGS, '2026-12-18')
  assert.equal(p.loanKrw, 200_000_000)
  assert.equal(p.loanTax, true)
  assert.equal(p.taxableBaseKrw, null)
  assert.equal(p.neededBy, '2027-06-18')
})
test('compareHref round-trips through parseCompareParams', () => { /* parse(href query) deepEquals the original */ })
```

- [ ] **Step 2: Run and confirm the failure**

Run: `pnpm exec tsx --test tests/housing-params.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement `lib/housing/params.ts`**

Percent parser: a plain decimal from 0 to 100, unreadable otherwise. The date rules call the exported cash-raise helpers rather than copying them.

- [ ] **Step 4: Run and confirm the pass, with no cash-raise regression**

Run: `pnpm exec tsx --test tests/housing-params.test.ts tests/cash-raise-page.test.ts tests/cash-raise-plan.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib/housing/params.ts tests/housing-params.test.ts
git commit -m "feat(housing): query parameters for the housing tabs"
```

---

### Task 4: Earned and financial income, with the 2023 attribution year

**Files:**
- Create:
  - `lib/housing/income.ts` (pure)
  - `lib/adapters/housing-income.ts` (reads the database)
- Test:
  - `tests/housing-income.test.ts` (pure)
  - `tests/housing-income-adapter.test.ts` (temp SQLite, built like `tests/cash-inflow-earned.test.ts`)

**Interfaces:**
- Consumes:
  - `getCashInflow`, `getCashInflowRows` and `type CashInflowRow` from `lib/adapters/portfolio-db.ts`.
  - `HousingSettings` (Task 2).
- Produces:
  - `KOREA_BASIS_YEAR = 2023`.
  - `type IncentiveRule = { pattern: string; month: number } | null`, built from settings (`''` → `null`).
  - `attributionYearEarned(rows: Pick<CashInflowRow, 'date' | 'category' | 'label' | 'amount'>[], year: number, rule: IncentiveRule): { totalKrw: number; salaryMonths: number; shiftedOutKrw: number; shiftedInKrw: number }`.
    - `rows` must cover `year` and January of `year + 1`.
    - Count `salary` and `bonus` only.
    - A row matches when its category is `bonus`, its month equals `rule.month`, and its label contains `rule.pattern` (case-insensitive).
    - Matching rows dated in `year` are left out. Matching rows dated in `rule.month` of `year + 1` are added. Every other row in `year + 1` is ignored.
    - `salaryMonths` is the count of distinct months in `year` that have a salary row.
  - `type HousingIncome`:

    ```ts
    {
      recent: { earnedMonthlyKrw: number | null; months: number }
      korea: { earnedMonthlyKrw: number | null; salaryMonths: number; partial: boolean; ruleSet: boolean; shiftedOutKrw: number; shiftedInKrw: number }
      financial: { monthlyKrw: number | null; months: number }
    }
    ```

  - `getHousingIncome(now: Date, settings: HousingSettings): HousingIncome` in the adapter:
    - `recent` = `getCashInflow('month','KRW',now,'All',{range:'12m'}).totals`: `byCategory.salary.monthlyAverage + byCategory.bonus.monthlyAverage` (null when both are null), with `months = averageMonths`.
    - `financial` = `groups.financial.monthlyAverage` from the same call.
    - `korea` = `attributionYearEarned(getCashInflowRows('2023','KRW',['salary','bonus']).concat(getCashInflowRows('2024-01','KRW',['salary','bonus'])), 2023, rule)`.
      - `earnedMonthlyKrw = total / 12`, or null when the total is 0.
      - `partial = salaryMonths < 12`.

- [ ] **Step 1: Write the failing pure tests**

```ts
const row = (date: string, category: 'salary' | 'bonus', label: string, amount: number) => ({ date, category, label, amount })
const ROWS = [
  row('2023-01-20', 'salary', 'EXAMPLE PAYROLL', 6_000_000),
  row('2023-01-18', 'bonus', 'EXAMPLE HOLIDAY BONUS', 4_000_000),
  row('2023-01-31', 'bonus', 'EXAMPLE YEAR-END INCENTIVE', 20_000_000),   // the year before's
  row('2023-05-19', 'bonus', 'EXAMPLE TEAM BONUS', 10_000_000),
  row('2024-01-19', 'salary', 'EXAMPLE PAYROLL', 7_000_000),             // next year's, ignored
  row('2024-01-31', 'bonus', 'EXAMPLE YEAR-END INCENTIVE', 40_000_000),  // this year's
]
test('the year-end incentive counts toward the year it was earned', () => {
  const r = attributionYearEarned(ROWS, 2023, { pattern: 'year-end', month: 1 })
  assert.equal(r.totalKrw, 6_000_000 + 4_000_000 + 10_000_000 + 40_000_000)
  assert.equal(r.shiftedOutKrw, 20_000_000)
  assert.equal(r.shiftedInKrw, 40_000_000)
})
test('with no rule the year is the plain calendar year', () => {
  assert.equal(attributionYearEarned(ROWS, 2023, null).totalKrw, 6_000_000 + 4_000_000 + 20_000_000 + 10_000_000)
})
test('a January bonus that does not match the pattern stays in its own year', () => {
  assert.ok(attributionYearEarned(ROWS, 2023, { pattern: 'year-end', month: 1 }).totalKrw >= 4_000_000)
})
test('months without salary make the year partial', () => {
  assert.equal(attributionYearEarned(ROWS, 2023, null).salaryMonths, 1)
})
```

- [ ] **Step 2: Write the failing adapter test**

Use a temp database with invented rows:
- 12 months of 2023 salary at 5,000,000.
- One `EXAMPLE YEAR-END INCENTIVE` deposit on 2023-01-31 of 10,000,000 and one on 2024-01-31 of 30,000,000.
- 2026 salary rows.
- Monthly 100,000 interest.

Set `now` to 2026-12-18 and pass settings with `incentivePattern: 'YEAR-END'`. Assert:
- `korea.earnedMonthlyKrw === (60_000_000 + 30_000_000) / 12`
- `korea.partial === false`
- `financial.monthlyKrw === 100_000`
- With the pattern `''`, `korea.ruleSet === false` and the total uses the 2023-01-31 deposit instead.

- [ ] **Step 3: Run and confirm the failures**

Run: `pnpm exec tsx --test tests/housing-income.test.ts tests/housing-income-adapter.test.ts`. Expected: FAIL.

- [ ] **Step 4: Implement both files**

The adapter must not widen `CashInflowRange` and must not change `getCashInflow`.

- [ ] **Step 5: Run and confirm the pass**

Run: `pnpm exec tsx --test tests/housing-income.test.ts tests/housing-income-adapter.test.ts`. Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add lib/housing/income.ts lib/adapters/housing-income.ts tests/housing-income.test.ts tests/housing-income-adapter.test.ts
git commit -m "feat(housing): earned income by attribution year and financial income"
```

---

### Task 5: Affordable rent and the spending reference

**Files:**
- Create: `lib/housing/affordable.ts`
- Test: `tests/housing-affordable.test.ts`

**Interfaces:**
- Consumes:
  - `analyzeSpending`, `type SpendingViewRow` and `type SpendingFxRate` from `lib/domain/spending-view.ts`.
  - `withCanonicalCategories` from `lib/spending-categories.ts`.
- Produces:
  - `affordableRent(args: { incomeMonthlyKrw: number; ratioPct: number; expectedSpendKrw: number | null }): { ceilingKrw: number; surplusKrw: number | null; fits: boolean | null; leftAfterCeilingKrw: number | null; saferCeilingKrw: number }`:
    - `ceiling = round(income × ratio/100)`.
    - `surplus = income − spend`.
    - `fits = surplus ≥ ceiling`.
    - `saferCeiling = min(ceiling, max(surplus, 0))` when the spend is known, else `ceiling`.
  - `actualMonthlySpending(rows: SpendingViewRow[], rates: ReadonlyMap<string, SpendingFxRate>, today: string): { averageKrw: number; months: number } | null`:
    - Canonicalize categories and drop rows whose category is `housing`.
    - Run `analyzeSpending(rows, { today, period: 12, rates })`.
    - Average `combined.months[].amount` over months before today's month where `amount !== null`.
    - Return `null` when fewer than 6 such months exist.

- [ ] **Step 1: Write the failing tests**

```ts
test('the ceiling is a share of income, and the spending check names the safer ceiling', () => {
  assert.deepEqual(affordableRent({ incomeMonthlyKrw: 10_000_000, ratioPct: 25, expectedSpendKrw: 8_000_000 }),
    { ceilingKrw: 2_500_000, surplusKrw: 2_000_000, fits: false, leftAfterCeilingKrw: -500_000, saferCeilingKrw: 2_000_000 })
})
test('with no expected spending the check is not available', () => {
  const r = affordableRent({ incomeMonthlyKrw: 10_000_000, ratioPct: 25, expectedSpendKrw: null })
  assert.equal(r.surplusKrw, null); assert.equal(r.fits, null); assert.equal(r.saferCeilingKrw, 2_500_000)
})
test('the actual average leaves out housing and needs six completed months', () => {
  // Invented KRW rows: 6 completed months at 3,000,000 non-housing plus 1,000,000 under 주거비 each,
  // and a partial current month → { averageKrw: 3_000_000, months: 6 }. With 5 months → null.
})
```

- [ ] **Step 2: Run and confirm the failure**

Run: `pnpm exec tsx --test tests/housing-affordable.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement `lib/housing/affordable.ts`**

- [ ] **Step 4: Run and confirm the pass**

Run: `pnpm exec tsx --test tests/housing-affordable.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib/housing/affordable.ts tests/housing-affordable.test.ts
git commit -m "feat(housing): rent ceiling and spending reference"
```

---

### Task 6: Jeonse vs monthly-rent comparison

**Files:**
- Create: `lib/housing/compare.ts`
- Test: `tests/housing-compare.test.ts`

**Interfaces:**
- Consumes:
  - `loanBenefitTax` (Task 1), `CompareParams` (Task 3).
  - `type CashRaiseResult` from `lib/cash-raise/plan.ts`.
- Produces:
  - `type Funding = { targetKrw: number; cashKrw: number; soldKrw: number; saleTaxKrw: number | null; unfundedKrw: number; incomplete: boolean }`.
  - `fundingFrom(result: CashRaiseResult | null, targetKrw: number, keepBackKrw: number): Funding`:
    - A `null` result or a target ≤ 0 gives all zeros.
    - `cashKrw = min(target, max(result.countedCashKrw − keepBack, 0))`.
    - The best plan is the one in `result.plans` with `kind === result.best`.
    - `soldKrw = min(Σ best.years[].proceedsKrw, result.needKrw)`.
    - `saleTaxKrw = best.incomplete ? null : best.taxKrw`.
    - `unfundedKrw = best.unmetKrw`.
    - `incomplete = best.incomplete`.
  - `type CostLine = { key: 'loanInterest' | 'loanTax' | 'cashForgone' | 'soldForgone' | 'saleTax' | 'insurance' | 'lossAllowance' | 'rent'; monthlyKrw: number | null }`.
  - `compareHousing(p: CompareParams, jeonse: Funding, wolse: Funding)` returns:

    ```ts
    {
      jeonse: { lines: CostLine[]; monthlyKrw: number; partial: boolean }
      wolse: { lines: CostLine[]; monthlyKrw: number; partial: boolean }
      breakEvenRentKrw: number
      breakEvenReturnPct: number | null
      direction: 'rent_cheaper_above' | 'rent_cheaper_below' | 'no_flip'
      sensitivity: { returnPct: number; gapKrw: number }[]
      legalRentKrw: number | null
    }
    ```

  Monthly formulas (spec § Tab 2), with `e` = `returnPct` entered after tax:
  - jeonse: `L·rL/12`, plus `loanTax/12` when the tax is on, plus `cashJ·c·(1−0.154)/12`, `soldJ·e/12`, `saleTaxJ/(T·12)`, `D·ins/12` and `D·loss/12`.
  - wolse: `R`, plus `cashW·c·(1−0.154)/12`, `soldW·e/12` and `saleTaxW/(T·12)`.
  - Loan tax: `loanBenefitTax` for a full year (`daysUsed = daysInYear = 365`). When the tax is on and `taxableBaseKrw === null`, the line is `null` and jeonse is `partial`. A line that is `null` counts as 0 in the total, and the total is marked `partial`.
  - Partial also applies when funding `unfundedKrw > 0` or `incomplete`.
  - `gap(e) = jeonse(e) − wolse(e)`.
  - `breakEvenRentKrw = R + gap(e)`.
  - Break-even return: `gap` is linear in `e`, with slope `(soldJ − soldW)/12`. When the slope is 0, the result is `null` and `'no_flip'`. Otherwise `e* = e − gap(e)/slope`, and `direction = slope > 0 ? 'rent_cheaper_above' : 'rent_cheaper_below'`.
  - `sensitivity` is `gap` at `e − 2`, `e` and `e + 2`.
  - `legalRentKrw = (D − d) × conversionRatePct/100 / 12`, or `null` when the rate is 0.

- [ ] **Step 1: Write the failing tests** (invented figures)

```ts
const P = { ...baseParams, depositKrw: 500_000_000, wolseDepositKrw: 50_000_000, rentKrw: 1_500_000,
  loanKrw: 250_000_000, loanRatePct: 2.0, loanTax: true, officialRatePct: 4.6, taxableBaseKrw: 180_000_000,
  returnPct: 6, cashRatePct: 3, years: 2, insuranceRatePct: 0, lossAllowancePct: 0 }
const J = { targetKrw: 200_000_000, cashKrw: 100_000_000, soldKrw: 100_000_000, saleTaxKrw: 2_400_000, unfundedKrw: 0, incomplete: false }
const W = { targetKrw: 50_000_000, cashKrw: 50_000_000, soldKrw: 0, saleTaxKrw: 0, unfundedKrw: 0, incomplete: false }

test('each option is the sum of its monthly lines', () => {
  const r = compareHousing(P, J, W)
  // 375,000 + 323,950 + 211,500 + 500,000 + 100,000
  assert.equal(r.jeonse.monthlyKrw, 375_000 + 323_950 + 211_500 + 500_000 + 100_000)
  assert.equal(r.wolse.monthlyKrw, 1_500_000 + 105_750)
})
test('break-even rent and return agree with each other', () => {
  const r = compareHousing(P, J, W)
  assert.equal(r.direction, 'rent_cheaper_above')
  assert.equal(Math.round(compareHousing({ ...P, returnPct: r.breakEvenReturnPct! }, J, W).sensitivity[1].gapKrw), 0)
  assert.equal(compareHousing({ ...P, rentKrw: r.breakEvenRentKrw }, J, W).sensitivity[1].gapKrw, 0)
})
test('equal sales mean the answer does not depend on the return', () => {
  assert.equal(compareHousing(P, { ...J, soldKrw: 0 }, W).direction, 'no_flip')
  assert.equal(compareHousing(P, { ...J, soldKrw: 0 }, W).breakEvenReturnPct, null)
})
test('a missing taxable base leaves the loan tax uncomputed and the cost partial', () => {
  const r = compareHousing({ ...P, taxableBaseKrw: null }, J, W)
  assert.equal(r.jeonse.lines.find((l) => l.key === 'loanTax')!.monthlyKrw, null)
  assert.equal(r.jeonse.partial, true)
})
test('short funding marks the cost partial', () => {
  assert.equal(compareHousing(P, { ...J, unfundedKrw: 30_000_000 }, W).jeonse.partial, true)
})
test('fundingFrom takes cash first, then the best plan, and reports what is unmet', () => {
  // A hand-built CashRaiseResult (countedCashKrw 120M, keepBack 20M, target 200M, needKrw 100M,
  // best plan proceeds 100M, tax 2.4M, unmet 0) → { cashKrw: 100M, soldKrw: 100M, saleTaxKrw: 2_400_000 }
  // Target 0 → all zeros, and no plan is read.
})
```

- [ ] **Step 2: Run and confirm the failure**

Run: `pnpm exec tsx --test tests/housing-compare.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement `lib/housing/compare.ts`**

- [ ] **Step 4: Run and confirm the pass**

Run: `pnpm exec tsx --test tests/housing-compare.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib/housing/compare.ts tests/housing-compare.test.ts
git commit -m "feat(housing): jeonse vs monthly rent monthly cost and break-evens"
```

---

### Task 7: Navigation, route names, copy and the Affordable rent page

**Files:**
- Modify:
  - `lib/ui-copy/pages/sidebar.ts`, in both languages:
    - In the Cash Flow section after the Cash Flow item, add an item `{ href: '/housing', label: 'Housing' | '주거', tabs: [{ href: '/housing', label: 'Affordable rent' | '적정 월세' }, { href: '/housing/compare', label: 'Jeonse vs monthly rent' | '전세 vs 월세' }] }`.
    - In the pinned Settings item's tabs, add `{ href: '/housing/settings', label: 'Housing' | '주거' }`.
  - `lib/page-names.ts`: add `/housing`, `/housing/compare` and `/housing/settings` to `ROUTE_HREFS`.
  - `scripts/ui-routes.mjs`: add `/housing` to `UI_ROUTES`. Tasks 8 and 9 add the other two together with their pages.
  - `lib/ui-copy/pages/index.ts`: register `housing` and `housingSettings`.
- Create:
  - `lib/ui-copy/pages/housing.ts`: copy for both tabs.
  - `lib/ui-copy/pages/housingSettings.ts`: an empty-but-valid shell, filled in Task 9.
  - `app/housing/page.tsx`
- Test: the existing `tests/page-names.test.ts`, `tests/sidebar-nav.test.ts`, `tests/ui-routes.test.ts` and `tests/copy-registry.test.ts` must pass. Add `tests/housing-page.test.ts` for the copy's state wording.

**Interfaces:**
- Consumes:
  - `parseAffordableParams`, `affordableHref` (Task 3)
  - `getHousingIncome` (Task 4)
  - `affordableRent`, `actualMonthlySpending` (Task 5)
  - `getHousingSettingsState` (Task 2)
  - `loadSpendingPilot`, `readSpendingFxRates`, `portfolioToday`
- Produces: the `housing` copy keys that Task 8 reuses for the shared header (`page.title`, `page.subtitle`, `tabs`).

- [ ] **Step 1: Add the nav entries, route names and UI routes, then run the registries**

Run: `pnpm exec tsx --test tests/page-names.test.ts tests/sidebar-nav.test.ts tests/ui-routes.test.ts tests/copy-registry.test.ts`.
Expected: FAIL only on missing `page.tsx` for the three routes and missing copy.

- [ ] **Step 2: Write `lib/ui-copy/pages/housing.ts`**

It needs these strings, Korean-first, with English alongside:
- The take-home note beside the ratio: "Income here is take-home cash. Rent-to-income rules are usually quoted against gross pay."
- The basis toggle labels, and why 2023 is the default: the recent year carries the overseas allowance.
- The 2023 basis partial notice, with a month count.
- The notice for no incentive rule: "the year-end incentive may be counted in the wrong year; set the rule on Settings › Housing".
- The spending-check-not-available notice.
- The actual-average label: current spending, spent overseas, a reference only.
- The safer-ceiling sentence.
- Empty states for no inflow data.

Add `tests/housing-page.test.ts`, asserting that `getPageCopy('housing', l)` has every key in both languages and that the partial notice formats a count.

- [ ] **Step 3: Build `app/housing/page.tsx`**

Model it on `app/tax-planning/cash-raise/page.tsx`: `dynamic = 'force-dynamic'`, `routeMetadata('/housing')`, `PageHeader`, and `PageTabs page="/housing" current="/housing"`. The layout is:
- A GET form with `basis` (two links or a segmented control), `ratio` and `spend`.
- `KpiBand` for the monthly income: earned (chosen basis) plus financial, each with its source range.
- The rent ceiling.
- The spending check card. With no spend, it shows the not-available notice. It shows the actual average when `actualMonthlySpending` returns a value and the pilot is available.
- A small two-row table of both bases side by side.
- `FormError` for unreadable amounts.

- [ ] **Step 4: Run the registries, typecheck and guardrails**

Run: `pnpm exec tsx --test tests/page-names.test.ts tests/sidebar-nav.test.ts tests/ui-routes.test.ts tests/copy-registry.test.ts tests/housing-page.test.ts && pnpm typecheck && pnpm ui:guardrails`.
Expected: all pass. The `/housing/compare` and `/housing/settings` sidebar entries are named through `ROUTE_HREFS`. Their pages arrive in Tasks 8 and 9, so between tasks a sidebar link may 404 locally.

- [ ] **Step 5: Commit**

```bash
git add lib/ui-copy/pages/sidebar.ts lib/page-names.ts scripts/ui-routes.mjs lib/ui-copy/pages/index.ts lib/ui-copy/pages/housing.ts lib/ui-copy/pages/housingSettings.ts app/housing/page.tsx tests/housing-page.test.ts
git commit -m "feat(housing): Housing menu item and the affordable rent tab"
```

---

### Task 8: Jeonse vs monthly-rent page

**Files:**
- Create: `app/housing/compare/page.tsx`
- Modify:
  - `lib/ui-copy/pages/housing.ts`: the compare strings.
  - `scripts/ui-routes.mjs`: add `/housing/compare` to `UI_ROUTES`.
- Test: extend `tests/housing-page.test.ts` with the compare copy keys.

**Interfaces:**
- Consumes:
  - `parseCompareParams`, `compareHref` (Task 3)
  - `fundingFrom`, `compareHousing` (Task 6)
  - `getCashRaiseInput`, `buildCashRaisePlans`, `ExclusionListError`, `cashRaiseHref`, `parseCashRaiseParams`
  - `getTaxPolicyState`, `getHousingIncome` + `affordableRent` (for the ceiling reference line)

- [ ] **Step 1: Add the compare copy and its key test, then run it**

Run: `pnpm exec tsx --test tests/housing-page.test.ts`. Expected: FAIL first, then PASS once the strings are added.

The copy covers:
- Every cost line name.
- The break-even sentence. With `rent_cheaper_above`, it reads "Above X% after tax, monthly rent costs less."
- The `'no_flip'` sentence: "The answer does not depend on the return: both options sell the same amount."
- The partial notices: unfunded amount, tax not computed, base not entered.
- The note that `e` is entered after tax as one blended rate.
- The out-of-scope note: US brokerage and held-back holdings are not sold by the planner.

- [ ] **Step 2: Build `app/housing/compare/page.tsx`**

Inputs: one GET form for every `CompareParams` field, defaults filled from settings.

Run the planner only when its target is above 0:
- For jeonse, call `buildCashRaisePlans` with target `D − L`.
- For monthly rent, call it again with target `d`.
- Either way, pass `neededBy`, `keepBackKrw`, empty exclusion and sell-first sets, `includeIsa: false`, and the tax policy, as the cash-raise page does.
- An `ExclusionListError` is shown as that page shows it.

Output:
- The two monthly costs side by side, each broken into its lines, with a "partial" badge where marked.
- The break-even rent, with the legal-rate rent and the affordable ceiling beside it.
- The break-even return sentence.
- A three-column sensitivity strip.
- A `Disclosure` with the jeonse cash-raise plan summary and a `TextLink` to `cashRaiseHref` with the same target and date.

- [ ] **Step 3: Typecheck, guardrails, registries**

Run: `pnpm typecheck && pnpm ui:guardrails && pnpm exec tsx --test tests/ui-routes.test.ts tests/page-names.test.ts`. Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add app/housing/compare/page.tsx lib/ui-copy/pages/housing.ts scripts/ui-routes.mjs tests/housing-page.test.ts
git commit -m "feat(housing): jeonse vs monthly rent tab"
```

---

### Task 9: Housing settings page

**Files:**
- Create:
  - `app/housing/settings/page.tsx`
  - `app/housing/settings/actions.ts`
- Modify:
  - `lib/ui-copy/pages/housingSettings.ts`
  - `scripts/ui-routes.mjs`: add `/housing/settings` to `UI_ROUTES`.
- Test: extend `tests/housing-settings.test.ts`. The form field names equal the `HousingSettings` keys, and `housingSettingsFromFormData` reads every one.

**Interfaces:**
- Consumes: everything in Task 2.

- [ ] **Step 1: Write the failing form test**

Build a `FormData` with every key set to its invented value. `housingSettingsFromFormData` returns those values with no errors.

- [ ] **Step 2: Run and confirm the failure, then implement the page, the actions and the copy**

Copy `app/net-worth/settings/page.tsx` and `actions.ts`:
- `PageTabs page="/tax-settings" current="/housing/settings"`.
- Fields are grouped: Loan; Taxes (official rate, taxable base); Returns and costs; Affordability (ratio, expected spending); 2023 basis (incentive pattern and month).

The taxable-base hint reads: "the taxable-base line of the earned-income withholding receipt for the year you mean to use".

The incentive-pattern hint explains the rule:
- A bonus deposit whose description contains this text, paid in this month, counts toward the year before.
- Leave it empty to count by deposit date.

The actions revalidate `/housing/settings`, `/housing` and `/housing/compare`.

- [ ] **Step 3: Run and confirm the pass, then typecheck and guardrails**

Run: `pnpm exec tsx --test tests/housing-settings.test.ts tests/ui-routes.test.ts && pnpm typecheck && pnpm ui:guardrails`. Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add app/housing/settings lib/ui-copy/pages/housingSettings.ts scripts/ui-routes.mjs tests/housing-settings.test.ts
git commit -m "feat(housing): Housing tab on the Settings page"
```

---

### Task 10: Reference return beside the return input

**Files:**
- Modify:
  - `app/housing/compare/page.tsx`
  - `lib/ui-copy/pages/housing.ts`
- Possibly create: `lib/housing/reference-return.ts`, plus a test.

- [ ] **Step 1: Find a flow-adjusted source**

`attribute()` in `lib/market-attribution.ts` returns `MarketTotals` with `marketEffect` and `startValue`. `lib/range-breakdown-view.ts:72` and `lib/period-change.ts:117` already call it with stored snapshots. Use the same inputs as one of those callers over two ranges: the last 12 months, and the longest available.

- [ ] **Step 2: Decide**

When the inputs can be read without new queries:
- Add `referenceReturn(totals: MarketTotals): number | null` (`marketEffect / startValue`, and `null` when `startValue ≤ 0`), with a unit test.
- Show both figures beside `e` with the note "past market effect, before tax, for reference".

When producing them needs new database work or counts deposits as return, omit the reference entirely, as the spec allows. Say so in the commit message.

- [ ] **Step 3: Typecheck and test**

Run: `pnpm typecheck && pnpm test`. Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add -A app/housing lib/housing lib/ui-copy/pages/housing.ts tests
git commit -m "feat(housing): past market return as a reference beside the return input"
```

---

### Task 11: Whole-branch verification

- [ ] **Step 1: Full checks**

Run: `pnpm typecheck && pnpm lint && pnpm test && pnpm ui:guardrails`. Expected: all pass, with no new warnings.

- [ ] **Step 2: Scan for personal values**

Run: `git diff main --stat && git diff main | command grep -nE "[0-9]{3},[0-9]{3},[0-9]{3}" | command grep -v "tests/"`.
Expected: no real amounts outside invented test fixtures. Also confirm that no employer name or pay-item term appears anywhere in the diff.

- [ ] **Step 3: See it working**

Use the `run` skill (or `pnpm dev`) against the local database. Open:
- `/housing`: both bases.
- `/housing/compare?D=…&R=…`: invented inputs.
- `/housing/settings`: save, then reset.

Confirm each state reads correctly:
- No spending entered.
- No taxable base with the tax on.
- A target the planner cannot meet.

- [ ] **Step 4: Finish the branch**

Invoke `superpowers:finishing-a-development-branch`.
