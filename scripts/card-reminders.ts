// card-reminders.ts — card credits, yearly opt-ins and awards that are about to lapse.
//
// Printed by the finance-ops Hermes cron (deploy/hermes/card-reminders-cron.sh): standard output
// is the message and no output means nothing is due today. It keeps no "already reminded" state:
// each item is sent on fixed days before its deadline.
//
// It only reads. Card names, benefit names, amounts and dates go into the message; merchants,
// account ids and descriptions do not.
//
// usage: tsx scripts/card-reminders.ts [--state <dir>] [--today YYYY-MM-DD]
//
// Exit 0 when it could check. Exit 1 when an input is missing or unreadable: silence must never
// mean "could not check". A host without a benefit file has nothing to check.

import { pathToFileURL } from 'node:url'
import type { CardFile } from '../lib/domain/card-benefits'
import type { buildCardUse } from '../lib/domain/card-use'

const PAGE_URL = 'https://finance.jackpark.me/spending/cards'
/** The days before the deadline on which each kind is sent. */
const CREDIT_DAYS = [10, 3, 1]
const AWARD_DAYS = [90, 30, 7]

export type Reminder = {
  kind: 'credit' | 'opt-in' | 'award-expiry'
  cardId: string
  benefitId: string
  due: string
  daysLeft: number
  leftMinor?: number
  unconfirmed?: boolean
}

const daysBetween = (from: string, to: string) => (Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86_400_000

export function dueReminders(use: ReturnType<typeof buildCardUse>, today: string): Reminder[] {
  const reminders: Reminder[] = []
  for (const todo of use.todos) {
    const ids = { cardId: todo.cardId, benefitId: todo.benefitId }
    if (todo.kind === 'credit') {
      const daysLeft = daysBetween(today, todo.due)
      if (CREDIT_DAYS.includes(daysLeft)) {
        reminders.push({ kind: 'credit', ...ids, due: todo.due, daysLeft, leftMinor: todo.leftMinor, unconfirmed: todo.state === 'not-confirmed' })
      }
    } else if (todo.kind === 'opt-in' && today.slice(5, 7) === '01') {
      // A yearly opt-in is asked for in January, whatever the length of the benefit's period.
      const due = `${today.slice(0, 4)}-01-31`
      const daysLeft = daysBetween(today, due)
      if (today.endsWith('-01-01') || CREDIT_DAYS.includes(daysLeft)) reminders.push({ kind: 'opt-in', ...ids, due, daysLeft })
    }
  }
  // Read from the benefits, not the to-do list, which starts at 90 days out.
  for (const { card, benefits } of use.cards) {
    for (const { benefit, expiresOn } of benefits) {
      if (!expiresOn) continue
      const daysLeft = daysBetween(today, expiresOn)
      if (AWARD_DAYS.includes(daysLeft)) reminders.push({ kind: 'award-expiry', cardId: card.id, benefitId: benefit.id, due: expiresOn, daysLeft })
    }
  }
  return reminders.sort((a, b) => a.due.localeCompare(b.due))
}

const koreanDay = (date: string) => `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일`
const money = (minor: number, currency: 'USD' | 'KRW') => currency === 'KRW'
  ? `${minor.toLocaleString('en-US')}원`
  : `$${(minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** The Telegram message; empty when there is nothing to say. */
export function reminderText(reminders: Reminder[], file: CardFile): string {
  const lines = reminders.flatMap(item => {
    const card = file.cards.find(entry => entry.id === item.cardId)
    const benefit = card?.benefits.find(entry => entry.id === item.benefitId)
    if (!card || !benefit) return []
    const name = `• ${card.name.ko} · ${benefit.name.ko}`
    if (item.kind === 'opt-in') return [`${name}: 올해 등록이 확인되지 않았습니다. ${koreanDay(item.due)}까지 등록해 주세요.`]
    const left = `${koreanDay(item.due)}까지 (${item.daysLeft}일 남음)`
    if (item.kind === 'award-expiry') return [`${name}: ${left} 사용하지 않으면 만료됩니다.`]
    const note = item.unconfirmed ? ' — 사용 여부 확인 안 됨' : ''
    return [`${name}: ${money(item.leftMinor ?? 0, card.currency)} 남음, ${left}${note}`]
  })
  return lines.length ? ['💳 곧 사라지는 카드 혜택', ...lines, PAGE_URL].join('\n') : ''
}

function arg(name: string) {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}

async function main() {
  const { loadLocalEnv } = await import('./env.mjs')
  loadLocalEnv()
  // Imported after the environment is loaded: config reads it once.
  const { resolveFinancePaths } = await import('./finance-paths.mjs')
  const { readCardFile, readStatusFile } = await import('../lib/spending/card-files')
  const { readCardInputs } = await import('../lib/spending/card-inputs')
  const { buildCardUse } = await import('../lib/domain/card-use')
  const { portfolioToday } = await import('../lib/adapters/portfolio-db')

  const benefits = readCardFile()
  if (benefits.status === 'missing') return
  if (benefits.status === 'invalid') throw new Error(`card-benefits.json: ${benefits.problems[0]}`)
  const status = readStatusFile()
  if (status.status === 'invalid') throw new Error('card-status.json is unreadable')
  const inputs = readCardInputs(arg('--state') ?? resolveFinancePaths().stateDir)
  if (inputs.problems.length) throw new Error(`${inputs.problems.join(', ')} is missing or unreadable`)

  const today = arg('--today') ?? portfolioToday()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new Error('--today must be YYYY-MM-DD')
  const use = buildCardUse({ file: benefits.file, status: status.value, ...inputs, today })
  const message = reminderText(dueReminders(use, today), benefits.file)
  if (message) process.stdout.write(message + '\n')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: Error) => {
    process.stdout.write(`⚠️ 카드 혜택을 확인하지 못했습니다 — ${error.message}\n`)
    process.exitCode = 1
  })
}
