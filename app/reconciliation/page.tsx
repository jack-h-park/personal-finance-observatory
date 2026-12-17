import { redirect } from 'next/navigation'
import { redirectWithQuery } from '@/lib/table-filter'

/** Reconciliation is the Reconciliation tab of Action Center now; the query is kept. */
export default async function ReconciliationRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}): Promise<never> {
  redirect(redirectWithQuery('/data-ops/reconciliation', await searchParams))
}
