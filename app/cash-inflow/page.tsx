import { redirect } from 'next/navigation'
import { redirectWithQuery } from '@/lib/table-filter'

/** Cash Inflow is the Inflow tab of Cash Flow now; the query is kept. */
export default async function CashInflowRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}): Promise<never> {
  redirect(redirectWithQuery('/cash-flow/inflow', await searchParams))
}
