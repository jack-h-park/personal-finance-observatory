'use server'

import { randomUUID } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { portfolioToday } from '@/lib/adapters/portfolio-db'
import { readCardFile, readStatusFile, saveStatusFile } from '@/lib/spending/card-files'
import { applyCardForm } from '@/lib/spending/card-form'
import { assertMayChange } from '@/lib/viewer-role-server'

const PATH = '/spending/cards'

export async function saveCardMarkAction(formData: FormData) {
  await assertMayChange()
  const fail = (code: string): never => redirect(`${PATH}?error=1&code=${code}`)
  const cards = readCardFile()
  const status = readStatusFile()
  if (cards.status !== 'ok' || status.status !== 'ok') return fail('file_invalid')

  const next = applyCardForm(status.value, name => {
    const value = formData.get(name)
    return typeof value === 'string' ? value : null
  }, { file: cards.file, today: portfolioToday(), newId: randomUUID })
  if (!next) return fail('invalid_entry')

  let saved: ReturnType<typeof saveStatusFile>
  try {
    const fingerprint = formData.get('fingerprint')
    saved = saveStatusFile(next, typeof fingerprint === 'string' ? fingerprint : '', undefined)
  } catch (error) {
    console.error('[spending-cards] write failed:', error)
    return fail('write_failed')
  }
  if (saved !== 'saved') return fail(saved === 'conflict' ? 'conflict' : 'invalid_entry')
  revalidatePath(PATH)
  redirect(`${PATH}?saved=1`)
}
