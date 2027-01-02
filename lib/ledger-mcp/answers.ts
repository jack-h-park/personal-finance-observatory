// The sentences an answer is made of. The model passes them on unchanged, so every figure,
// date and caveat has to be in them.
import type { Currency } from '../domain/spending-import'
import type { Language } from '../i18n'
import { isSpendingCategoryKey } from '../spending-categories'
import { getPageCopy } from '../ui-copy'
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

export const TEXT = {
  ko: {
    notReached: (range: Range, latest: string) => `${rangeText(range)} 자료는 아직 들어오지 않았습니다. 들어온 자료는 ${latest}까지입니다.`,
    beforeData: (range: Range, earliest: string) => `${rangeText(range)} 자료는 없습니다. 가계부는 ${earliest}부터입니다.`,
    future: '아직 오지 않은 기간이라 답할 수 없습니다.',
    nothing: (range: Range) => `${rangeText(range)}에 기록된 지출이 없습니다.`,
    total: (range: Range, krw: string) => `${rangeText(range)} 지출(구매·수수료에서 환불을 뺀 순액)은 ${krw}입니다.`,
    noWon: '원화 환산 불가',
    paid: (text: string) => `결제 통화별: ${text}.`,
    compare: (range: Range, krw: string) => `비교 구간 ${rangeText(range)}의 지출은 ${krw}입니다.`,
    noCompare: (range: Range) => `비교 구간 ${rangeText(range)}은 비교할 자료가 없습니다.`,
    partialCompare: (earliest: string) => `비교 구간은 ${earliest}부터의 자료만 있습니다.`,
    categories: (text: string) => `분류별(환불 전): ${text}.`,
    uncategorized: (count: number, krw: string) => `분류 안 된 구매 ${count}건 ${krw}.`,
    tax: (krw: string) => `세금은 지출과 별도로 ${krw}입니다.`,
    category: (range: Range, name: string, krw: string, count: number) =>
      `${rangeText(range)} "${name}" 분류의 구매·수수료(환불 전)는 ${krw}, ${count}건입니다.`,
    noCategory: (range: Range, name: string) => `${rangeText(range)}에 "${name}" 분류로 기록된 구매는 없습니다.`,
    parentNote: (parent: string) => `"${parent}"로만 분류된 건은 포함되지 않았습니다.`,
    merchant: (range: Range, word: string, krw: string, count: number, names: number) =>
      `${rangeText(range)} 가맹점 이름에 "${word}"가 들어간 구매·수수료(환불 전)는 ${krw}, ${count}건입니다(이름 ${names}개).`,
    noMerchant: (range: Range, word: string) =>
      `${rangeText(range)}에 "${word}"라는 이름이 붙은 거래가 없습니다. 지출이 없다는 뜻은 아닙니다.`,
    badWord: '찾을 이름은 2자 이상 60자 이하로 말해 주세요.',
    missingFx: (count: number) => `환율이 없는 ${count}건은 원화 합계에서 빠졌습니다.`,
    held: (count: number) => `확인이 필요해 보류된 ${count}건은 합계에 없습니다.`,
    reviewIncomplete: '일부 검토 기록을 읽지 못해 빠진 건이 더 있을 수 있습니다.',
    orphaned: (count: number) => `적용되지 않은 분류 수정이 ${count}건 있습니다.`,
    behind: (names: string) => `갱신이 늦은 곳: ${names}.`,
    startsLate: (earliest: string) => `자료는 ${earliest}부터라 그 전 날짜는 빠져 있습니다.`,
    partial: (through: string) => `모든 계정의 자료는 ${through}까지라 그 뒤는 일부만 반영됐을 수 있습니다.`,
    through: (through: string) => `자료는 ${through}까지 반영됐습니다.`,
    noBudgetFile: '예산 설정 파일을 읽지 못해 예산은 답할 수 없습니다.',
    noBudgetMonth: '예산은 이번 달을 포함한 최근 12개월만 답할 수 있습니다.',
    budgetMonth: (month: string) => `${month} 예산입니다.`,
    noLimit: (currency: string, spent: string) => `${currency}: 한도가 설정되지 않았습니다. 변동 지출 ${spent}.`,
    limit: (currency: string, limit: string, spent: string, left: string, status: string) =>
      `${currency}: 한도 ${limit}, 변동 지출 ${spent}, 남은 금액 ${left}, ${status}.`,
    fixed: (amount: string) => `고정비는 별도로 ${amount}.`,
    status: { within: '속도 이내', ahead: '날짜에 비해 빠름', over: '한도 초과', unset: '' },
    institution: (name: string, date: string, state: string) => `${name}: ${date}까지, ${state}`,
    state: { current: '정상', behind: '갱신 늦음', unknown: '판단 어려움', dormant: '사용이 멈춘 것으로 보임' },
    accounts: (text: string, rows: number) => `자료 현황 — ${text}. 거래 ${rows}건.`,
    heldAll: (count: number) => `보류 ${count}건.`,
    waiting: (count: number) => `승인 대기 ${count}건.`,
    noQueue: '승인 목록을 읽지 못했습니다.',
    cannot: '가계부 도구로는 답할 수 없는 질문입니다.',
    page: (url: string) => `여기서 확인하세요: ${url}`,
  },
  en: {
    notReached: (range: Range, latest: string) => `Data for ${rangeText(range)} has not arrived yet. It reaches ${latest}.`,
    beforeData: (range: Range, earliest: string) => `There is no data for ${rangeText(range)}. The ledger starts on ${earliest}.`,
    future: 'That period has not happened yet.',
    nothing: (range: Range) => `No spending is recorded for ${rangeText(range)}.`,
    total: (range: Range, krw: string) => `Spending for ${rangeText(range)} (purchases and fees less refunds) is ${krw}.`,
    noWon: 'not available in won',
    paid: (text: string) => `Paid: ${text}.`,
    compare: (range: Range, krw: string) => `Spending for ${rangeText(range)}, the period compared, was ${krw}.`,
    noCompare: (range: Range) => `There is nothing to compare with in ${rangeText(range)}.`,
    partialCompare: (earliest: string) => `The compared period only has data from ${earliest}.`,
    categories: (text: string) => `By category (before refunds): ${text}.`,
    uncategorized: (count: number, krw: string) => `Uncategorized purchases: ${count}, ${krw}.`,
    tax: (krw: string) => `Tax, outside spending: ${krw}.`,
    category: (range: Range, name: string, krw: string, count: number) =>
      `Purchases and fees under "${name}" for ${rangeText(range)}, before refunds: ${krw}, ${count} in all.`,
    noCategory: (range: Range, name: string) => `No purchase is recorded under "${name}" for ${rangeText(range)}.`,
    parentNote: (parent: string) => `Charges labelled only "${parent}" are not included.`,
    merchant: (range: Range, word: string, krw: string, count: number, names: number) =>
      `Purchases and fees whose merchant name contains "${word}" for ${rangeText(range)}, before refunds: ${krw}, ${count} in all (names matched: ${names}).`,
    noMerchant: (range: Range, word: string) =>
      `No transaction for ${rangeText(range)} carries the name "${word}". That is not the same as nothing spent.`,
    badWord: 'Give a name of 2 to 60 characters to look for.',
    missingFx: (count: number) => `${count} without an exchange rate are left out of the won total.`,
    held: (count: number) => `${count} held for review and not in the total.`,
    reviewIncomplete: 'Some review records could not be read, so more may be missing.',
    orphaned: (count: number) => `Category edits that were not applied: ${count}.`,
    behind: (names: string) => `Behind: ${names}.`,
    startsLate: (earliest: string) => `Data starts on ${earliest}; earlier days are missing.`,
    partial: (through: string) => `Every account reaches ${through}; days after that may be incomplete.`,
    through: (through: string) => `Data reaches ${through}.`,
    noBudgetFile: 'The budget settings file cannot be read, so the budget is not available.',
    noBudgetMonth: 'A budget is only available for this month and the eleven before it.',
    budgetMonth: (month: string) => `Budget for ${month}.`,
    noLimit: (currency: string, spent: string) => `${currency}: no limit is set. Variable spending ${spent}.`,
    limit: (currency: string, limit: string, spent: string, left: string, status: string) =>
      `${currency}: limit ${limit}, variable spending ${spent}, left ${left}, ${status}.`,
    fixed: (amount: string) => `Fixed costs, apart: ${amount}.`,
    status: { within: 'within pace', ahead: 'ahead of pace', over: 'over the limit', unset: '' },
    institution: (name: string, date: string, state: string) => `${name}: through ${date}, ${state}`,
    state: { current: 'current', behind: 'behind', unknown: 'not known', dormant: 'looks unused' },
    accounts: (text: string, rows: number) => `Data status — ${text}. Transactions: ${rows}.`,
    heldAll: (count: number) => `Held for review: ${count}.`,
    waiting: (count: number) => `${count} batches waiting for approval.`,
    noQueue: 'The approval list cannot be read.',
    cannot: 'The ledger tools cannot answer this.',
    page: (url: string) => `See ${url}`,
  },
} as const
