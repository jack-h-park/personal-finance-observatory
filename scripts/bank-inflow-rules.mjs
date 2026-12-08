// The shape a bankInflowRules entry in manual-mappings.json must have. The ingest
// validates rules against these lists, and the cash inflow page's suggested rule
// is tested against them, so the two cannot drift apart.

export const BANK_INFLOW_CATEGORIES = ['salary', 'bonus', 'expense', 'dividend', 'interest', 'other', 'transfer', 'reimbursement', 'household']
// Text keys; a rule needs at least one with a non-blank value.
export const BANK_INFLOW_MATCH_KEYS = ['institution', 'accountIncludes', 'descriptionIncludes', 'counterpartyIncludes', 'currency']
// Bounds narrow a rule to a period or an amount range; they never stand alone.
export const BANK_INFLOW_BOUND_KEYS = ['dateFrom', 'dateTo', 'amountMin', 'amountMax']

// Outflows share the match keys and bounds above. The first six count as spending; card_payment
// (a bill settled from a card account), purchase, transfer and household do not.
export const BANK_OUTFLOW_CATEGORIES = ['tax', 'rent', 'insurance', 'loan', 'living', 'card_bill', 'card_payment', 'purchase', 'transfer', 'household']
export const BANK_OUTFLOW_COUNTED = ['tax', 'rent', 'insurance', 'loan', 'living', 'card_bill']
