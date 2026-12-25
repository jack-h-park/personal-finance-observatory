'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { housingSettingsFromFormData, resetHousingSettings, saveHousingSettings } from '@/lib/housing/settings'
import { assertMayChange } from '@/lib/viewer-role-server'

const PATH = '/housing/settings'

function refresh() {
  revalidatePath(PATH)
  revalidatePath('/housing')
  revalidatePath('/housing/compare')
}

export async function saveHousingSettingsAction(formData: FormData) {
  await assertMayChange()
  const { settings, errors } = housingSettingsFromFormData(formData)
  if (errors.length) {
    const query = new URLSearchParams({ error: '1' })
    for (const error of errors) query.append('code', error.field ? `${error.code}:${error.field}` : error.code)
    redirect(`${PATH}?${query.toString()}`)
  }
  try {
    saveHousingSettings(settings)
  } catch (error) {
    console.error('[housing-settings] write failed:', error)
    redirect(`${PATH}?error=1&code=write_failed`)
  }
  refresh()
  redirect(`${PATH}?saved=1`)
}

export async function resetHousingSettingsAction() {
  await assertMayChange()
  try {
    resetHousingSettings()
  } catch (error) {
    console.error('[housing-settings] reset failed:', error)
    redirect(`${PATH}?error=1&code=write_failed`)
  }
  refresh()
  redirect(`${PATH}?reset=1`)
}
