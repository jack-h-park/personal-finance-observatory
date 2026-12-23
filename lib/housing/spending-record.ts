import fs from 'node:fs'
import { config } from '@/config'
import type { CashFlowMonth } from '@/lib/domain/cash-flow'

/**
 * What the owner knows about the 2023 basis year that the bank debits do not say. `cards` holds one
 * card's own statement totals by month of use, which replace that card's bills: a bill lumps a month
 * of use together and arrives after it. `oneOffs` is spending that will not come round again, left
 * out of the average. The file is private and owned by the host that serves the app; without it the
 * basis is Cash Flow's 2023 as it stands.
 */
export type SpendingRecord = {
  /** `billIncludes` finds the card's bills among the card debits, by description or counterparty. */
  cards: { billIncludes: string; months: Record<string, number> }[]
  oneOffs: OneOff[]
}
export type OneOff = { month: string; amountKrw: number; label: string }
/** A card bill paid from a bank account; `text` is its description and counterparty. */
export type CardBill = { month: string; text: string; amountKrw: number }

export const NO_SPENDING_RECORD: SpendingRecord = { cards: [], oneOffs: [] }

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''
const isAmount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/** Throws on any bad entry: half a record would give a figure nobody entered. */
export function parseSpendingRecord(raw: unknown): SpendingRecord {
  if (!isObject(raw)) throw new Error('not an object')
  const { cards = [], oneOffs = [] } = raw
  if (!Array.isArray(cards) || !Array.isArray(oneOffs)) throw new Error('cards and oneOffs must be lists')
  return {
    cards: cards.map((card, index) => {
      // A month's total can be negative when refunds outweigh purchases.
      if (!isObject(card) || !isText(card.billIncludes) || !isObject(card.months)
        || !Object.entries(card.months).every(([month, amount]) => MONTH.test(month) && isAmount(amount))) throw new Error(`cards[${index}]`)
      return { billIncludes: card.billIncludes, months: card.months as Record<string, number> }
    }),
    oneOffs: oneOffs.map((entry, index) => {
      if (!isObject(entry) || !isText(entry.month) || !MONTH.test(entry.month) || !isAmount(entry.amountKrw) || entry.amountKrw <= 0 || !isText(entry.label)) throw new Error(`oneOffs[${index}]`)
      return { month: entry.month, amountKrw: entry.amountKrw, label: entry.label }
    }),
  }
}

/** The saved record; none when there is no file, and none with `unreadable` when it cannot be used. */
export function getSpendingRecord(filePath = config.stockHousingSpendingPath): { record: SpendingRecord; unreadable: boolean } {
  if (!fs.existsSync(filePath)) return { record: NO_SPENDING_RECORD, unreadable: false }
  try {
    return { record: parseSpendingRecord(JSON.parse(fs.readFileSync(filePath, 'utf8'))), unreadable: false }
  } catch (error) {
    console.error('[housing-spending] record not used:', (error as Error).message)
    return { record: NO_SPENDING_RECORD, unreadable: true }
  }
}

/**
 * A year's Cash Flow months with the record applied to consumption. Card use replaces bills only when
 * every card in the record covers every month and has bills to replace: otherwise a month would lose
 * its spending, or count it twice. `cardDetail` says whether it did.
 */
export function applySpendingRecord(months: CashFlowMonth[], bills: CardBill[], record: SpendingRecord): {
  months: CashFlowMonth[]
  cardDetail: boolean
  oneOffs: OneOff[]
  oneOffKrw: number
} {
  if (!months.length || months.some((m) => m.expenses == null || m.expenseParts.consumption == null)) return { months, cardDetail: false, oneOffs: [], oneOffKrw: 0 }
  const change = new Map(months.map((m) => [m.month, 0]))
  const add = (month: string, amount: number) => change.set(month, change.get(month)! + amount)

  const cards = record.cards.map((card) => {
    const needle = card.billIncludes.trim().toLowerCase()
    return { use: card.months, bills: bills.filter((b) => change.has(b.month) && b.text.toLowerCase().includes(needle)) }
  })
  const cardDetail = cards.length > 0 && cards.every((card) => card.bills.length > 0 && months.every((m) => card.use[m.month] != null))
  if (cardDetail) {
    for (const card of cards) {
      for (const bill of card.bills) add(bill.month, -bill.amountKrw)
      for (const m of months) add(m.month, card.use[m.month])
    }
  }

  const oneOffs = record.oneOffs.filter((o) => change.has(o.month))
  for (const o of oneOffs) add(o.month, -o.amountKrw)

  return {
    months: months.map((m) => {
      const delta = change.get(m.month)!
      if (delta === 0) return m
      return {
        ...m,
        expenses: m.expenses! + delta,
        expenseParts: { ...m.expenseParts, consumption: m.expenseParts.consumption! + delta },
        leftOver: m.leftOver == null ? null : m.leftOver - delta,
      }
    }),
    cardDetail,
    oneOffs,
    oneOffKrw: oneOffs.reduce((sum, o) => sum + o.amountKrw, 0),
  }
}
