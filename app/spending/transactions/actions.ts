'use server'

import { revalidatePath } from 'next/cache'
import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { loadSpendingPilot, spendingOwnerStorePath } from '@/lib/adapters/spending-view'
import { DRAFT_COOKIE, encodeDraft, formRevision } from '@/lib/spending/allocation-form'
import { submitAllocation, submitAllocationUndo } from '@/lib/spending/allocation-write'
import { viewerFrom } from '@/lib/viewer-role'
import { assertMayChange } from '@/lib/viewer-role-server'

async function submission(formData: FormData) {
  const pilot = loadSpendingPilot()
  return {
    rows: pilot.status === 'available' ? pilot.snapshot.rows : [],
    store: spendingOwnerStorePath(),
    get: (name: string) => {
      const value = formData.get(name)
      return typeof value === 'string' ? value : null
    },
    // Only the owner and a trusted account get past the check above this call.
    actor: viewerFrom(await headers()) === 'owner' ? ('owner' as const) : ('spouse' as const),
  }
}

export async function saveAllocationAction(formData: FormData) {
  await assertMayChange('spending-category')
  const input = await submission(formData)
  const destination = submitAllocation(input)
  const jar = await cookies()
  // A refused save would otherwise empty the lines the person just filled in.
  if (destination.includes('error=')) {
    jar.set(DRAFT_COOKIE, encodeDraft(input.get('id') ?? '', formRevision(input.get('revision')), input.get), { path: '/spending', maxAge: 600, httpOnly: true, sameSite: 'strict' })
  } else {
    jar.delete({ name: DRAFT_COOKIE, path: '/spending' })
  }
  revalidatePath('/spending', 'layout')
  redirect(destination)
}

export async function undoAllocationAction(formData: FormData) {
  await assertMayChange('spending-category')
  const destination = submitAllocationUndo(await submission(formData))
  revalidatePath('/spending', 'layout')
  redirect(destination)
}
