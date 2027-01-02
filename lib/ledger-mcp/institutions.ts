// The name an answer may use for an account. Account labels carry digits and nicknames, so a
// reply names only an institution from this list that the label contains.
import type { Language } from '../i18n'

const INSTITUTIONS: readonly { match: readonly string[]; en: string; ko: string }[] = [
  { match: ['chase'], en: 'Chase', ko: 'Chase' },
  { match: ['bank of america', 'bofa'], en: 'Bank of America', ko: 'Bank of America' },
  { match: ['american express', 'amex'], en: 'American Express', ko: 'American Express' },
  { match: ['capital one'], en: 'Capital One', ko: 'Capital One' },
  { match: ['citi'], en: 'Citi', ko: 'Citi' },
  { match: ['discover'], en: 'Discover', ko: 'Discover' },
  { match: ['apple'], en: 'Apple', ko: 'Apple' },
  { match: ['wells fargo'], en: 'Wells Fargo', ko: 'Wells Fargo' },
  { match: ['robinhood'], en: 'Robinhood', ko: 'Robinhood' },
  { match: ['fidelity'], en: 'Fidelity', ko: 'Fidelity' },
  { match: ['sofi'], en: 'SoFi', ko: 'SoFi' },
  { match: ['삼성', 'samsung'], en: 'Samsung Card', ko: '삼성카드' },
  { match: ['현대', 'hyundai'], en: 'Hyundai Card', ko: '현대카드' },
  { match: ['신한', 'shinhan'], en: 'Shinhan', ko: '신한' },
  { match: ['국민', 'kookmin', 'kb '], en: 'KB Kookmin', ko: 'KB국민' },
  { match: ['우리', 'woori'], en: 'Woori', ko: '우리' },
  { match: ['하나', 'hana'], en: 'Hana', ko: '하나' },
  { match: ['토스', 'toss'], en: 'Toss', ko: '토스' },
]

export function institutionName(label: string | undefined, language: Language): string {
  const text = (label ?? '').normalize('NFKC').toLowerCase()
  const found = INSTITUTIONS.find(item => item.match.some(word => text.includes(word)))
  return found ? found[language] : language === 'ko' ? '기타 계정' : 'other account'
}
