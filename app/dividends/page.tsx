import { redirect } from 'next/navigation'

/** Dividends repeated Income's yearly view; it is the Dividends & Interest tab of Cash Flow now. */
export default function DividendsRedirect(): never {
  redirect('/cash-flow/dividends-interest')
}
