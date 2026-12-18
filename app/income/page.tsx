import { redirect } from 'next/navigation'
import { redirectWithQuery } from '@/lib/table-filter'

/** Income is the Dividends & Interest tab of Cash Flow now; the query is kept. */
export default async function IncomeRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}): Promise<never> {
  redirect(redirectWithQuery('/cash-flow/dividends-interest', await searchParams))
}
