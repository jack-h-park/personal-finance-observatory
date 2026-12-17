import { redirect } from 'next/navigation'
import { redirectWithQuery } from '@/lib/table-filter'

/** Pension is the Pension tab of Total Assets now; the query is kept. */
export default async function PensionRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}): Promise<never> {
  redirect(redirectWithQuery('/net-worth/pension', await searchParams))
}
