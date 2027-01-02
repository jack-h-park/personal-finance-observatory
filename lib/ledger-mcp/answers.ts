// Figures and dates as an answer writes them. The sentences are in lib/ui-copy/pages/ledgerMcp.ts;
// the model passes them on unchanged, so every figure, date and caveat has to be in them.
import type { Currency } from '../domain/spending-import'
import type { Language } from '../i18n'
import { isSpendingCategoryKey } from '../spending-categories'
import { getPageCopy } from '../ui-copy'
import { ledgerMcpCopy } from '../ui-copy/pages/ledgerMcp'
import type { Range } from './period'

export const SPENDING_PAGE = 'https://finance.jackpark.me/spending'
export const APPROVAL_PAGE = 'https://finance.jackpark.me/data-ops#spending-batches'

const won = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'KRW' })
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

export const money = (minor: number, currency: Currency) =>
  currency === 'KRW' ? won.format(minor) : dollars.format(minor / 100)

export const paidText = (paid: Record<Currency, number | null>) =>
  (['USD', 'KRW'] as const).flatMap(currency => paid[currency] === null ? [] : [money(paid[currency]!, currency)]).join(', ')

export const categoryName = (key: string, language: Language) =>
  isSpendingCategoryKey(key) ? getPageCopy('spending', language).categoryNames[key] : key

export const rangeText = (range: Range) => range.first === range.last ? range.first : `${range.first}~${range.last}`

export const TEXT = ledgerMcpCopy
