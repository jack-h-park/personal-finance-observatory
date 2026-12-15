/**
 * Korea's securities transaction tax on a sale of a listed stock, from 1 January 2026: 0.05% (KOSPI) plus
 * 0.15% rural development tax, or 0.20% (KOSDAQ), so 0.20% either way. The tax settings can change it.
 * Nothing is charged on a sale of a US-listed security in Korea.
 */
export const DEFAULT_KR_TRANSACTION_TAX_PCT = 0.2
/** A typical online brokerage commission on a Korea-listed sale; it differs by broker, so it is a setting. */
export const DEFAULT_KR_COMMISSION_PCT = 0.015
/** Brokers differ and many charge nothing on a US sale; a currency conversion spread is not counted. */
export const DEFAULT_US_COMMISSION_PCT = 0
