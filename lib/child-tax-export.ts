/**
 * The files a preparer gets for one child and one year. English, like the
 * maintainer's own worksheet (lib/tax-export.ts). An account is named by a letter
 * and never by its stored label, and a child by a number in the file name.
 */
import type { ChildTaxCheck, ChildTaxYear, FilingVerdict } from './child-tax'
import { csvCell } from './realized-lots'

export const CHILD_TAX_FILES = ['income', 'funds', 'blocks', 'accounts', 'notes'] as const
export type ChildTaxFile = (typeof CHILD_TAX_FILES)[number]

/** A text cell that a spreadsheet would read as a formula gets a leading apostrophe. */
const text = (value: string) => (/^[=+\-@]/.test(value) ? `'${value}` : value)
const usd = (value: number | null) => (value == null ? '' : value.toFixed(2))
const krw = (value: number | null) => (value == null ? '' : value.toFixed(0))

function csv(header: string[], rows: (string | number | null)[][]) {
  return `${[header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`
}

const VERDICT_TEXT: Record<FilingVerdict, string> = {
  over: 'above the threshold',
  under: 'not above the threshold',
  so_far: 'not above the threshold so far; the data does not reach 31 December',
  unknown: 'cannot be decided: a figure is missing',
}
const CHECK_TEXT: Record<ChildTaxCheck['key'], string> = {
  income: 'Income tax return, unearned income',
  kiddie: 'Form 8615, unearned income',
  pfic: 'Form 8621, year-end PFIC value',
  fbar: 'FBAR, sum of account maximums',
}

function notes(child: ChildTaxYear): string {
  const checks = child.checks.map((check) => {
    const why = check.reason === 'excess' ? ' (needed because of an excess distribution)' : check.reason === 'sale' ? ' (needed because fund shares were sold or left the account)' : ''
    const result = check.reason ? `needed${why}` : VERDICT_TEXT[check.verdict]
    return `- ${CHECK_TEXT[check.key]}: USD ${usd(check.valueUsd) || 'unknown'}, threshold USD ${check.thresholdUsd ?? 'not on file'}: ${result}`
  })
  return [
    `Child's US tax worksheet, ${child.year}`,
    `Account data through: ${child.dataThrough ?? 'unknown'}${child.complete ? '' : ' (the year is not complete)'}`,
    child.rate ? `Year-end rate: ${child.rate.krwPerUsd} KRW per USD, ${child.rate.date}${child.rate.treasury ? ' (U.S. Treasury)' : ' (market rate, provisional: no Treasury year-end rate on file)'}` : 'Year-end rate: none on file',
    '',
    'Checks',
    ...checks,
    '',
    'What the figures assume',
    '- The child is a US person, can be claimed as a dependent, and has no earned income.',
    '- Only accounts held in this app are counted. Any other account or income changes every check.',
    '- Every fund is treated as a section 1291 fund. If a QEF or mark-to-market election was made, the line 15 figures do not apply.',
    '- Every Korean-listed fund is treated as a PFIC. Confirm the status of each one.',
    '',
    'How they are made',
    '- Income: won amounts at the USD/KRW rate of the payment date. Foreign tax withheld is not listed.',
    '- Income includes the whole of any excess distribution, so it can overstate gross income. An excess distribution is taxed under section 1291 even when income is below the filing threshold.',
    '- Blocks: Form 8621 lines 15a to 15e(1), one row per purchase date, computed in KRW because every distribution was paid in KRW. A distribution is spread over the shares held before its payment date.',
    '- Line 15c: the year of purchase counts as one full prior year, as the Form 8621 instructions word it. Shares bought late in a year therefore have a low average, which makes an excess distribution the next year more likely. Confirm this reading.',
    '- Funds: shares held at year end times the last close of the year, at the year-end rate.',
    '- Accounts: the highest daily value of the account, cash included, at the year-end rate. The full account number is not in this file.',
    '',
    'Not included: the tax itself (section 1291 tax and interest, Form 8615), state returns, Form 8938, Korean tax, and prior-year filings.',
    '',
  ].join('\n')
}

export function childTaxFile(child: ChildTaxYear, file: ChildTaxFile): string {
  const accounts = [...new Set([...child.accounts, ...child.income, ...child.funds].map((row) => row.account))].sort()
  const alias = (account: string) => `Account ${String.fromCharCode(65 + accounts.indexOf(account))}`
  switch (file) {
    case 'income':
      return csv(
        ['date', 'kind', 'ticker', 'description', 'amount_krw', 'krw_per_usd', 'amount_usd', 'account_alias'],
        child.income.map((row) => [row.date, row.kind, text(row.ticker), text(row.name), krw(row.amountKrw), row.krwPerUsd, usd(row.amountUsd), alias(row.account)])
      )
    case 'funds':
      return csv(
        ['ticker', 'description', 'shares_year_end', 'value_krw', 'value_usd', 'price_date', 'distributions_krw', 'excess_distribution_krw', 'sold_in_year', 'account_alias'],
        child.funds.map((row) => [
          text(row.ticker), text(row.name), row.quantity, krw(row.valueKrw),
          usd(row.valueKrw == null || !child.rate ? null : row.valueKrw / child.rate.krwPerUsd),
          row.priceDate, krw(row.distributionsKrw), krw(row.excessKrw), row.soldInYear ? 'true' : 'false', alias(row.account),
        ])
      )
    case 'blocks':
      return csv(
        ['ticker', 'description', 'date_acquired', 'shares', 'line_15a_krw', 'line_15a_usd', 'line_15b_krw', 'prior_years', 'line_15c_krw', 'line_15d_krw', 'line_15e1_excess_krw', 'line_15e2_excess_usd', 'account_alias'],
        child.blocks.map((row) => [
          text(row.ticker), text(row.name), row.acquired, row.quantity, krw(row.line15aKrw), usd(row.line15aUsd), krw(row.line15bKrw), row.priorYears,
          krw(row.line15cKrw), krw(row.line15dKrw), krw(row.excessKrw), usd(row.excessUsd), alias(row.account),
        ])
      )
    case 'accounts':
      return csv(
        ['account_alias', 'date_of_maximum', 'maximum_krw', 'maximum_usd', 'basis'],
        child.accounts.map((row) => [alias(row.account), row.date, krw(row.maxKrw), usd(row.maxUsd), row.coverage])
      )
    case 'notes':
      return notes(child)
  }
}
