'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { policyFromFormData, saveTaxPolicy } from '@/lib/tax-policy'
import { assertMayChange } from '@/lib/viewer-role-server'

export async function saveTaxSettings(formData: FormData) {
  await assertMayChange()
  const policy = policyFromFormData(formData)
  saveTaxPolicy(policy)
  revalidatePath('/tax-settings')
  revalidatePath('/tax-planning')
  revalidatePath('/net-worth/pension')
  redirect('/tax-settings?saved=1')
}
