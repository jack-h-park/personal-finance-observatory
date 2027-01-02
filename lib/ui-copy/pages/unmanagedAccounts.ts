import { defineCopy } from '@/lib/ui-copy/define'
import type { Filing, UnmanagedKind } from '@/lib/domain/assets/unmanaged-accounts'

export const unmanagedAccounts = defineCopy({
  en: {
    title: 'Accounts outside this app',
    notice: 'This app collects no balances or records for these accounts. Check them yourself when you file.',
    fbarNotice: 'This app collects no balances for these accounts, so they are not included in the totals below.',
    filings: {
      kr_foreign_accounts: 'May be needed in the Korean foreign financial account report',
      fbar_8938: 'May be needed in the FBAR and Form 8938',
    } satisfies Record<Filing, string>,
    kinds: { cash: 'Cash', brokerage: 'Brokerage', crypto: 'Crypto', pension: 'Pension', other: 'Other' } satisfies Record<UnmanagedKind, string>,
    countries: { US: 'United States', KR: 'Korea' },
    closed: (date: string) => `Closed ${date}`,
    invalid: (count: number) => `${count} ${count === 1 ? 'entry' : 'entries'} could not be read from the account map.`,
    unreadable: 'The account map could not be read, so accounts outside this app may be missing here.',
  },
  ko: {
    title: '관리 범위 밖 계좌',
    notice: '이 앱은 아래 계좌의 잔고와 거래를 수집하지 않습니다. 신고할 때 직접 확인하세요.',
    fbarNotice: '이 앱은 아래 계좌의 잔고를 수집하지 않으므로, 아래 합계에 포함되지 않습니다.',
    filings: {
      kr_foreign_accounts: '한국 해외금융계좌 신고 대상일 수 있음',
      fbar_8938: 'FBAR·Form 8938 신고 대상일 수 있음',
    } satisfies Record<Filing, string>,
    kinds: { cash: '예금', brokerage: '증권', crypto: '가상자산', pension: '연금', other: '기타' } satisfies Record<UnmanagedKind, string>,
    countries: { US: '미국', KR: '한국' },
    closed: (date: string) => `${date} 해지`,
    invalid: (count: number) => `계좌 목록에서 ${count}개 항목을 읽지 못했습니다.`,
    unreadable: '계좌 목록을 읽지 못해, 관리 범위 밖 계좌가 빠져 있을 수 있습니다.',
  },
})
