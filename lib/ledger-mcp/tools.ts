// The ledger tools. Each returns one finished sentence in the language asked for; a figure that
// cannot be computed is `not_available`, never zero and never a nearby figure.
import { BUDGET_CURRENCIES, budgetMonth, budgetMonths } from '../domain/spending-budget'
import { assessSpendingCoverage } from '../domain/spending-coverage'
import { countsAsSpending, type Currency } from '../domain/spending-import'
import type { SpendingViewRow } from '../domain/spending-view'
import type { Language } from '../i18n'
import { SPENDING_SUBCATEGORY_PARENT, type SpendingAnyCategoryKey, type SpendingSubcategoryKey } from '../spending-categories'
import { APPROVAL_PAGE, categoryName, money, paidText, rangeText, SPENDING_PAGE, TEXT } from './answers'
import {
  hasDirectCharge, hasUncountedName, labelledCategory, matchCategory, sumCategory, sumMerchant, sumRange, type LedgerData,
} from './figures'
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
  // The latest date each currency's accounts reach: a won figure is not there because dollars are.
  const currencies = new Map<Currency, string>()
  for (const account of active) {
    for (const currency of account.currencies) {
      if (account.reach > (currencies.get(currency) ?? '')) currencies.set(currency, account.reach)
    }
  }
  const firsts = accounts.map(account => account.first).sort()
  return {
    through: dates[0] ?? '',
    latest: dates.at(-1) ?? '',
    earliest: firsts[0] ?? '',
    /** From this day on every account has data. */
    allFrom: firsts.at(-1) ?? '',
    currencies,
    behind: [...new Set(behind)],
  }
}

/** The currencies whose data has not arrived at all for this range. */
const lagging = (data: LedgerData, range: Range) =>
  [...reach(data).currencies].filter(([, latest]) => latest < range.first).sort()

const heldIn = (data: LedgerData, range: Range) =>
  data.snapshot.holds.filter(hold => hold.date === null || (hold.date >= range.first && hold.date <= range.last)).length

function unreached(data: LedgerData, range: Range, language: Language): Answer | undefined {
  const { latest, earliest } = reach(data)
  if (!latest || range.first > latest) return unavailable(TEXT[language].notReached(rangeText(range), latest || '-'))
  if (range.last < earliest) return unavailable(TEXT[language].beforeData(rangeText(range), earliest))
}

/** What the reader has to know about a figure for this range, ending with how far the data reaches. */
function caveats(data: LedgerData, range: Range, language: Language, missingFx = 0, withLag = true) {
  const text = TEXT[language]
  const { through, earliest, allFrom, behind } = reach(data, language)
  const held = heldIn(data, range)
  const orphaned = data.snapshot.orphanedEdits?.length ?? 0
  return [
    ...(withLag ? lagging(data, range).map(([currency, latest]) => text.noCurrency(currency, rangeText(range), latest)) : []),
    missingFx > 0 && text.missingFx(missingFx),
    held > 0 && text.held(held),
    data.snapshot.reviewIncomplete && text.reviewIncomplete,
    orphaned > 0 && text.orphaned(orphaned),
    behind.length > 0 && text.behind(behind.join(', ')),
    range.first < earliest ? text.startsLate(earliest) : range.first < allFrom && text.someStartLate(allFrom),
    range.last > through ? text.partial(through) : text.through(through),
  ]
}

function summary(data: LedgerData, period: Period, language: Language): Answer {
  const blocked = unreached(data, period, language)
  if (blocked) return blocked
  const text = TEXT[language]
  const rows = data.snapshot.rows
  const sum = sumRange(rows, period, data.rates)
  const taxes = !!paidText(sum.tax) && text.tax(paidText(sum.tax))
  if (!sum.rows.some(row => countsAsSpending(row.kind))) {
    return ok([text.nothing(rangeText(period)), taxes, ...caveats(data, period, language)], sum.rows)
  }
  const krw = (amount: number | null) => amount === null ? text.noWon : money(amount, 'KRW')
  const charged = sum.categories.reduce((total, item) => total + item.amountMinor, sum.uncategorized.amountMinor)
  const categories = sum.categories.map(item => `${categoryName(item.name, language)} ${money(item.amountMinor, 'KRW')}` +
    (charged > 0 ? ` (${Math.round(item.amountMinor / charged * 100)}%)` : '')).join(', ')

  return ok([
    text.total(rangeText(period), krw(sum.krw)),
    !!paidText(sum.paid) && text.paid(paidText(sum.paid)),
    ...compared(data, period, language),
    !!categories && text.categories(categories),
    sum.uncategorized.count > 0 && text.uncategorized(sum.uncategorized.count, money(sum.uncategorized.amountMinor, 'KRW')),
    taxes,
    ...caveats(data, period, language, sum.missingFx),
  ], sum.rows)
}

/** The month before a month, with what is missing from it. */
function compared(data: LedgerData, period: Period, language: Language): (string | false)[] {
  const before = comparisonRange(period, data.today)
  if (!before) return []
  const text = TEXT[language]
  const { earliest, allFrom } = reach(data)
  const previous = sumRange(data.snapshot.rows, before, data.rates)
  const held = heldIn(data, before)
  const heldNote = held > 0 && text.compareHeld(held)
  if (before.last < earliest) return [text.noCompare(rangeText(before)), heldNote]
  if (!previous.rows.some(row => countsAsSpending(row.kind))) {
    return [text.noneCompared(rangeText(before)), before.first < earliest && text.partialCompare(earliest), heldNote]
  }
  return [
    text.compare(rangeText(before), previous.krw === null ? text.noWon : money(previous.krw, 'KRW')),
    before.first < earliest ? text.partialCompare(earliest) : before.first < allFrom && text.compareStartsLate(allFrom),
    previous.missingFx > 0 && text.compareMissingFx(previous.missingFx),
    heldNote,
  ]
}

function find(data: LedgerData, period: Period, subject: string, language: Language): Answer {
  const text = TEXT[language]
  const word = subject.normalize('NFKC').replace(/\s+/g, ' ').trim()
  // Digits alone, or a run of four, reads as a card or account number: not something to sum or repeat.
  if (word && (!/\p{L}/u.test(word) || /\d{4}/.test(word))) return cannot(language)
  if (word.length < 2 || word.length > 60) return unavailable(text.badWord)
  const blocked = unreached(data, period, language)
  if (blocked) return blocked
  const rows = data.snapshot.rows
  const range = rangeText(period)
  const key = matchCategory(word) ?? labelledCategory(rows, word)
  const part = key ? sumCategory(rows, period, data.rates, key) : sumMerchant(rows, period, data.rates, word)
  const figure = () => part.count > part.missingFx ? money(part.krw, 'KRW') : text.noWon
  const paid = () => !!paidText(part.paid) && text.paid(paidText(part.paid))

  if (key) {
    const parent = SPENDING_SUBCATEGORY_PARENT[key as SpendingSubcategoryKey] as SpendingAnyCategoryKey | undefined
    const note = !!parent && hasDirectCharge(rows, period, parent) && text.parentNote(categoryName(parent, language))
    const name = categoryName(key, language)
    const { uncategorized } = sumRange(rows, period, data.rates)
    return ok([
      part.count ? text.category(range, name, figure(), part.count) : text.noCategory(range, name),
      paid(), note,
      uncategorized.count > 0 && text.uncategorized(uncategorized.count, money(uncategorized.amountMinor, 'KRW')),
      ...caveats(data, period, language, part.missingFx),
    ], part.rows)
  }
  if (!part.count) {
    return unavailable([text.noMerchant(range, word), hasUncountedName(rows, period, word) && text.uncounted,
      ...caveats(data, period, language)].filter(Boolean).join(' '))
  }
  const names = (part as ReturnType<typeof sumMerchant>).names
  return ok([text.merchant(range, word, figure(), part.count, names), paid(),
    ...caveats(data, period, language, part.missingFx)], part.rows)
}

const cannot = (language: Language) => unavailable(`${TEXT[language].cannot} ${TEXT[language].page(SPENDING_PAGE)}`)

function budget(data: LedgerData, asked: string, language: Language): Answer {
  const text = TEXT[language]
  const resolved = resolvePeriod(periodWord(asked), data.today)
  if (data.budget.error) return unavailable(`${text.noBudgetFile} ${text.page(SPENDING_PAGE + '/budget')}`)
  const month = resolved?.first.slice(0, 7)
  if (!resolved || !month || !budgetMonths(data.today).includes(month)) return unavailable(text.noBudgetMonth)
  const blocked = unreached(data, resolved, language)
  if (blocked) return blocked
  const result = budgetMonth(data.snapshot.rows, data.budget.budget, { month, today: data.today })
  const late = new Map(lagging(data, resolved))
  const lines = BUDGET_CURRENCIES.flatMap(currency => {
    const reached = late.get(currency)
    if (reached) return [text.noCurrencyBudget(currency, reached)]
    const item = result.currencies[currency]
    const spent = money(item.variableMinor, currency)
    return [
      item.status === 'unset' ? text.noLimit(currency, spent)
        : text.limit(currency, money(item.limitMinor, currency), spent, money(item.remainingMinor, currency), text.status[item.status]),
      text.fixed(money(item.fixedMinor, currency)),
    ]
  })
  const rows = data.snapshot.rows.filter(row => row.activityDate.startsWith(month))
  return ok([text.budgetMonth(month), ...lines, ...caveats(data, resolved, language, 0, false)], rows)
}

function status(data: LedgerData, language: Language): Answer {
  const text = TEXT[language]
  // Accounts of one institution read as one line: the earliest date, the worst state.
  const order = ['behind', 'unknown', 'current', 'dormant'] as const
  const byName = new Map<string, { date: string; state: (typeof order)[number] }>()
  const named = coverage(data).map(account => ({ ...account, name: institutionName(data.accountNames.get(account.accountId), language) }))
  const open = new Set(named.filter(account => account.status !== 'dormant').map(account => account.name))
  for (const account of named) {
    const { name } = account
    if (account.status === 'dormant' && open.has(name)) continue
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
    data.waiting === null ? text.noQueue : text.waiting(data.waiting.count),
    !!data.waiting?.partial && text.unread,
    data.snapshot.reviewIncomplete && text.reviewIncomplete,
    text.page(APPROVAL_PAGE),
  ])
}

const language = { type: 'string', enum: ['ko', 'en'], description: 'The language of the question.' }
const period = {
  type: 'string',
  description: 'today, yesterday, this_week, last_week, this_month, last_month, YYYY-MM or YYYY-MM-DD. ' +
    'When the user names a day without a year, send MM-DD (12월 29일 is 12-29). Never add a year or work out a date yourself.',
}
const schema = (properties: Record<string, object>) =>
  ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false })

const VERBATIM = 'Reply with the returned sentence exactly, with nothing before or after it.'

export const TOOLS = [
  {
    name: 'spending_summary',
    description: 'How much was spent in a period: the total, by category, and against the month before. ' + VERBATIM,
    inputSchema: schema({ period, language }),
  },
  {
    name: 'spending_find',
    description: 'How much was spent on one category (food, groceries, transport) or at one merchant the user names, in a period. ' + VERBATIM,
    inputSchema: schema({ period, subject: { type: 'string', description: "The user's own word for the category or merchant." }, language }),
  },
  {
    name: 'budget_status',
    description: 'The monthly budget only: limit, spent and left, per currency. Not income and not a forecast. ' + VERBATIM,
    inputSchema: schema({ month: { type: 'string', description: 'this_month, last_month or YYYY-MM.' }, language }),
  },
  {
    name: 'ledger_status',
    description: 'How far the ledger data reaches, what is held and what waits for approval. ' + VERBATIM,
    inputSchema: schema({ language }),
  },
  {
    name: 'cannot_answer',
    description: 'Use this for anything the other tools do not cover: a card, a payment method, delivery or another sub-item, ' +
      'an account balance, income, tax owed, a forecast, a subscription check, a whole year, several months or a custom range, ' +
      'or a request to approve or change something.',
    inputSchema: schema({ asked: { type: 'string', description: 'What was asked.' }, language }),
  },
]

type Args = Record<string, string>

/** The arguments, exactly those of the tool's schema and all strings. */
function read(name: string, input: unknown): Args {
  const tool = TOOLS.find(item => item.name === name)
  if (!tool) throw new Error('unknown_tool')
  const keys = tool.inputSchema.required
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== keys.length ||
      keys.some(key => typeof (input as Args)[key] !== 'string')) {
    throw new Error('invalid_arguments')
  }
  const args = { ...(input as Args) }
  args.language = args.language.trim().toLowerCase()
  if (args.language !== 'ko' && args.language !== 'en') throw new Error('invalid_arguments')
  return args
}

/** A period word as a small model writes it: `This Month`, `this-month`, `2026-3`. */
function periodWord(raw: string) {
  const word = raw.trim().toLowerCase()
  const dated = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/.exec(word)
  if (!dated) return word.replace(/[\s-]+/g, '_')
  const [, year, month, day] = dated
  return [year, month.padStart(2, '0'), ...(day ? [day.padStart(2, '0')] : [])].join('-')
}

/** `MM-DD` as the latest such day that has happened. */
function yearFor(word: string, today: string) {
  const short = /^(\d{1,2})[-_](\d{1,2})$/.exec(word)
  if (!short) return word
  const tail = `${short[1].padStart(2, '0')}-${short[2].padStart(2, '0')}`
  const year = Number(today.slice(0, 4))
  return `${tail > today.slice(5) ? year - 1 : year}-${tail}`
}

/** A real month or day that has not begun. */
function isFuture(word: string, today: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])(-\d{2})?$/.test(word)) return false
  const date = word.length === 7 ? `${word}-01` : word
  const at = Date.parse(`${date}T00:00:00Z`)
  return Number.isFinite(at) && new Date(at).toISOString().slice(0, 10) === date && date > today
}

export function callTool(name: string, input: unknown, data: LedgerData): Answer {
  const args = read(name, input)
  const lang = args.language as Language
  if (name === 'cannot_answer') return cannot(lang)
  if (name === 'ledger_status') return status(data, lang)
  if (name === 'budget_status') return budget(data, args.month, lang)
  const word = yearFor(periodWord(args.period), data.today)
  const resolved = resolvePeriod(word, data.today)
  if (!resolved) return unavailable(isFuture(word, data.today) ? TEXT[lang].future : TEXT[lang].badPeriod)
  // The model sometimes looks up a day with no name at all: that is the period summary.
  return name === 'spending_summary' || !args.subject.trim() ? summary(data, resolved, lang) : find(data, resolved, args.subject, lang)
}
