export const spendingOwnerReviewCopy = {
  en: {
    title: 'Spending review notes',
    hint: 'Record what you confirmed or which evidence is needed. Notes are retained for the next review.',
    none: 'No spending observations are held.',
    note: 'Review note',
    save: 'Save',
    row: 'Source row',
    outcome: 'Decision',
    outcomes: { personal_expense: 'Personal expense', fee: 'Fee', refund: 'Refund or credit', tax: 'Tax, outside spending', card_payment: 'Card payment',
      own_transfer: 'Own-account transfer', other: 'Other, outside spending', exclude: 'Exclude from spending', needs_evidence: 'Evidence needed' },
  },
  ko: {
    title: '지출 보류 판단',
    hint: '확인한 내용이나 필요한 증빙을 기록합니다. 저장한 내용은 다음 검토에 남습니다.',
    none: '현재 보류된 항목이 없습니다.',
    note: '검토 내용',
    save: '저장',
    row: '원본 행',
    outcome: '판단',
    outcomes: { personal_expense: '본인 지출', fee: '수수료', refund: '환불·크레딧', tax: '세금 (지출 제외)', card_payment: '카드 납부',
      own_transfer: '본인 계좌 이체', other: '기타 지출 제외 거래', exclude: '지출 제외', needs_evidence: '증빙 필요' },
  },
} as const
