// The ledger tools. Each returns one finished sentence in the language asked for; a figure that
// cannot be computed is `not_available`, never zero and never a nearby figure.
import { BUDGET_CURRENCIES, budgetMonth, budgetMonths } from '../domain/spending-budget'
import { assessSpendingCoverage } from '../domain/spending-coverage'
import type { SpendingViewRow } from '../domain/spending-view'
import type { Language } from '../i18n'
import { SPENDING_SUBCATEGORY_PARENT, type SpendingSubcategoryKey } from '../spending-categories'
import { APPROVAL_PAGE, categoryName, money, paidText, rangeText, SPENDING_PAGE, TEXT } from './answers'
import { hasDirectCharge, matchCategory, sumCategory, sumMerchant, sumRange, type LedgerData } from './figures'
import { institutionName } from './institutions'
import { comparisonRange, resolvePeriod, type Period, type Range } from './period'

export type Answer = { status: 'ok' | 'not_available'; answer: string; rows: SpendingViewRow[] }

const ok = (parts: (string | false | undefined)[], rows: SpendingViewRow[] = []): Answer =>
  ({ status: 'ok', answer: parts.filter(Boolean).join(' '), rows })
const unavailable = (answer: string): Answer => ({ status: 'not_available', answer, rows: [] })

function coverage(data: LedgerData) {
  return assessSpendingCoverage(data.snapshot, { today: data.today, received: data.received }).accounts.map(account => {
    const received = account.received?.through
    return { ...account, reach: received && received > account.through ? received : account.through }
  })
}

/** How far the data reaches. A dormant account, likely closed, does not hold the date back. */
export function reach(data: LedgerData, language: Language = 'en') {
  const accounts = coverage(data)
  const active = accounts.filter(account => account.status !== 'dormant')
  const dates = (active.length ? active : accounts).map(account => account.reach).sort()
  const behind = accounts.filter(account => account.status === 'behind')
    .map(account => institutionName(data.accountNames.get(account.accountId), language))
  return {
    through: dates[0] ?? '',
    latest: dates.at(-1) ?? '',
    earliest: accounts.map(account => account.first).sort()[0] ?? '',
    behind: [...new Set(behind)],
  }
}

function unreached(data: LedgerData, range: Range, language: Language): Answer | undefined {
  const { latest, earliest } = reach(data)
  if (!latest || range.first > latest) return unavailable(TEXT[language].notReached(rangeText(range), latest || '-'))
  if (range.last < earliest) return unavailable(TEXT[language].beforeData(rangeText(range), earliest))
}

/** What the reader has to know about a figure for this range, ending with how far the data reaches. */
function caveats(data: LedgerData, range: Range, language: Language, missingFx = 0) {
  const text = TEXT[language]
  const { through, earliest, behind } = reach(data, language)
  const held = data.snapshot.holds.filter(hold => hold.date === null || (hold.date >= range.first && hold.date <= range.last)).length
  const orphaned = data.snapshot.orphanedEdits?.length ?? 0
  return [
    missingFx > 0 && text.missingFx(missingFx),
    held > 0 && text.held(held),
    data.snapshot.reviewIncomplete && text.reviewIncomplete,
    orphaned > 0 && text.orphaned(orphaned),
    behind.length > 0 && text.behind(behind.join(', ')),
    range.first < earliest && text.startsLate(earliest),
    range.last > through ? text.partial(through) : text.through(through),
  ]
}

function summary(data: LedgerData, period: Period, language: Language): Answer {
  const blocked = unreached(data, period, language)
  if (blocked) return blocked
  const text = TEXT[language]
  const rows = data.snapshot.rows
  const sum = sumRange(rows, period, data.rates)
  if (!sum.rows.length) return ok([text.nothing(rangeText(period)), ...caveats(data, period, language)])
  const krw = (amount: number | null) => amount === null ? text.noWon : money(amount, 'KRW')
  const charged = sum.categories.reduce((total, item) => total + item.amountMinor, sum.uncategorized.amountMinor)
  const categories = sum.categories.map(item => `${categoryName(item.name, language)} ${money(item.amountMinor, 'KRW')}` +
    (charged > 0 ? ` (${Math.round(item.amountMinor / charged * 100)}%)` : '')).join(', ')

  const before = comparisonRange(period, data.today)
  const compared: (string | false)[] = []
  if (before) {
    const { earliest } = reach(data)
    const previous = sumRange(rows, before, data.rates)
    if (before.last < earliest || previous.krw === null) compared.push(text.noCompare(rangeText(before)))
    else {
      compared.push(text.compare(rangeText(before), krw(previous.krw)),
        before.first < earliest && text.partialCompare(earliest),
        previous.missingFx > 0 && text.missingFx(previous.missingFx))
    }
  }

  return ok([
    text.total(rangeText(period), krw(sum.krw)),
    !!paidText(sum.paid) && text.paid(paidText(sum.paid)),
    ...compared,
    !!categories && text.categories(categories),
    sum.uncategorized.count > 0 && text.uncategorized(sum.uncategorized.count, money(sum.uncategorized.amountMinor, 'KRW')),
    sum.taxKrw !== 0 && text.tax(money(sum.taxKrw, 'KRW')),
    ...caveats(data, period, language, sum.missingFx),
  ], sum.rows)
}

function find(data: LedgerData, period: Period, subject: string, language: Language): Answer {
  const text = TEXT[language]
  const word = subject.replace(/\s+/g, ' ').trim()
  if (word.length < 2 || word.length > 60) return unavailable(text.badWord)
  const blocked = unreached(data, period, language)
  if (blocked) return blocked
  const rows = data.snapshot.rows
  const key = matchCategory(word)
  const part = key ? sumCategory(rows, period, data.rates, key) : sumMerchant(rows, period, data.rates, word)
  const figure = () => part.count > part.missingFx ? money(part.krw, 'KRW') : text.noWon
  const paid = () => !!paidText(part.paid) && text.paid(paidText(part.paid))

  if (key) {
    const parent = SPENDING_SUBCATEGORY_PARENT[key as SpendingSubcategoryKey]
    const note = !!parent && hasDirectCharge(rows, period, parent) && text.parentNote(categoryName(parent, language))
    const name = categoryName(key, language)
    return ok([
      part.count ? text.category(rangeText(period), name, figure(), part.count) : text.noCategory(rangeText(period), name),
      paid(), note, ...caveats(data, period, language, part.missingFx),
    ], part.rows)
  }
  if (!part.count) return unavailable([text.noMerchant(rangeText(period), word), ...caveats(data, period, language)].filter(Boolean).join(' '))
  const names = (part as ReturnType<typeof sumMerchant>).names
  return ok([text.merchant(rangeText(period), word, figure(), part.count, names), paid(),
    ...caveats(data, period, language, part.missingFx)], part.rows)
}

function budget(data: LedgerData, asked: string, language: Language): Answer {
  const text = TEXT[language]
  const resolved = resolvePeriod(asked, data.today)
  if (data.budget.error) return unavailable(`${text.noBudgetFile} ${text.page(SPENDING_PAGE + '/budget')}`)
  const month = resolved?.first.slice(0, 7)
  if (!resolved || !month || !budgetMonths(data.today).includes(month)) return unavailable(text.noBudgetMonth)
  const blocked = unreached(data, resolved, language)
  if (blocked) return blocked
  const result = budgetMonth(data.snapshot.rows, data.budget.budget, { month, today: data.today })
  const lines = BUDGET_CURRENCIES.flatMap(currency => {
    const item = result.currencies[currency]
    const spent = money(item.variableMinor, currency)
    return [
      item.status === 'unset' ? text.noLimit(currency, spent)
        : text.limit(currency, money(item.limitMinor, currency), spent, money(item.remainingMinor, currency), text.status[item.status]),
      text.fixed(money(item.fixedMinor, currency)),
    ]
  })
  const rows = data.snapshot.rows.filter(row => row.activityDate.startsWith(month))
  return ok([text.budgetMonth(month), ...lines, ...caveats(data, resolved, language)], rows)
}

function status(data: LedgerData, language: Language): Answer {
  const text = TEXT[language]
  // Accounts of one institution read as one line: the earliest date, the worst state.
  const order = ['behind', 'unknown', 'current', 'dormant'] as const
  const byName = new Map<string, { date: string; state: (typeof order)[number] }>()
  for (const account of coverage(data)) {
    const name = institutionName(data.accountNames.get(account.accountId), language)
    const known = byName.get(name)
    if (!known) byName.set(name, { date: account.reach, state: account.status })
    else {
      if (account.reach < known.date) known.date = account.reach
      if (order.indexOf(account.status) < order.indexOf(known.state)) known.state = account.status
    }
  }
  if (!byName.size) return unavailable(`${text.cannot} ${text.page(SPENDING_PAGE)}`)
  const lines = [...byName].map(([name, item]) => text.institution(name, item.date, text.state[item.state])).join('; ')
  return ok([
    text.accounts(lines, data.snapshot.rows.length),
    text.heldAll(data.snapshot.holds.length),
    data.waiting === null ? text.noQueue : text.waiting(data.waiting),
    data.snapshot.reviewIncomplete && text.reviewIncomplete,
    text.page(APPROVAL_PAGE),
  ])
}

const language = { type: 'string', enum: ['ko', 'en'], description: 'The language of the question.' }
const period = {
  type: 'string',
  description: 'today, yesterday, this_week, last_week, this_month, last_month, YYYY-MM or YYYY-MM-DD. Never work out a date yourself.',
}
const schema = (properties: Record<string, object>) =>
  ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false })

export const TOOLS = [
  {
    name: 'spending_summary',
    description: 'How much was spent in a period: the total, by category, and against the month before.',
    inputSchema: schema({ period, language }),
  },
  {
    name: 'spending_find',
    description: 'The total for one category or one merchant the user names, in a period.',
    inputSchema: schema({ period, subject: { type: 'string', description: "The user's own word for the category or merchant." }, language }),
  },
  {
    name: 'budget_status',
    description: 'The monthly budget: limit, spent and left, per currency.',
    inputSchema: schema({ month: { type: 'string', description: 'this_month, last_month or YYYY-MM.' }, language }),
  },
  {
    name: 'ledger_status',
    description: 'How far the ledger data reaches, what is held and what waits for approval.',
    inputSchema: schema({ language }),
  },
  {
    name: 'cannot_answer',
    description: 'Use this for anything the other tools do not cover: a card, a payment method, delivery or another sub-item, ' +
      'an account balance, income, tax owed, a forecast, or a request to approve or change something.',
    inputSchema: schema({ asked: { type: 'string', description: 'What was asked.' }, language }),
  },
]

type Args = Record<string, string>

/** The arguments, exactly those of the tool's schema and all strings. */
function read(name: string, input: unknown): Args {
  const tool = TOOLS.find(item => item.name === name)
  if (!tool) throw new Error('unknown_tool')
  const keys = tool.inputSchema.required
  const args = input as Args
  if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).length !== keys.length ||
      keys.some(key => typeof args[key] !== 'string') || (args.language !== 'ko' && args.language !== 'en')) {
    throw new Error('invalid_arguments')
  }
  return args
}

const looksDated = (word: string) => /^\d{4}-\d{2}(-\d{2})?$/.test(word)

export function callTool(name: string, input: unknown, data: LedgerData): Answer {
  const args = read(name, input)
  const lang = args.language as Language
  if (name === 'cannot_answer') return unavailable(`${TEXT[lang].cannot} ${TEXT[lang].page(SPENDING_PAGE)}`)
  if (name === 'ledger_status') return status(data, lang)
  if (name === 'budget_status') {
    if (!/^(this_month|last_month|\d{4}-(0[1-9]|1[0-2]))$/.test(args.month)) throw new Error('invalid_arguments')
    return budget(data, args.month, lang)
  }
  const resolved = resolvePeriod(args.period, data.today)
  if (!resolved) {
    if (looksDated(args.period) && args.period > data.today.slice(0, args.period.length)) return unavailable(TEXT[lang].future)
    throw new Error('invalid_arguments')
  }
  return name === 'spending_summary' ? summary(data, resolved, lang) : find(data, resolved, args.subject, lang)
}
