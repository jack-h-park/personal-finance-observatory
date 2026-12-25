'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { parseBudgetForm, saveBudgetSettings } from '@/lib/spending/budget-settings'
import { assertMayChange } from '@/lib/viewer-role-server'

const PATH = '/spending/budget'

export async function saveSpendingBudgetAction(formData: FormData) {
  await assertMayChange('spending-budget')
  const month = formData.get('month')
  const back = (query: URLSearchParams) => {
    if (typeof month === 'string' && /^\d{4}-\d{2}$/.test(month)) query.set('month', month)
    return `${PATH}?${query.toString()}#budget-settings`
  }
  const { budget, errors } = parseBudgetForm(name => {
    const value = formData.get(name)
    return typeof value === 'string' ? value : null
  })
  if (errors.length) {
    const query = new URLSearchParams({ error: '1' })
    for (const error of errors) query.append('code', `${error.code}:${error.field}`)
    redirect(back(query))
  }
  try {
    saveBudgetSettings(budget)
  } catch (error) {
    console.error('[spending-budget] write failed:', error)
    redirect(back(new URLSearchParams({ error: '1', code: 'write_failed' })))
  }
  revalidatePath(PATH)
  redirect(back(new URLSearchParams({ saved: '1' })))
}
