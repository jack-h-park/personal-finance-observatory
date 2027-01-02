import * as React from 'react'
import type { Language } from '@/lib/i18n'
import { getUiCopy } from '@/lib/ui-copy'
import { CompactNotice } from './CompactNotice'

/** Deployment copy only. The gateway, not this notice, enforces device access. */
export function PrivateAccessNotice({
  language,
  mode,
  notice,
  dismissed,
}: {
  language: Language
  mode: string
  notice?: string
  /** The viewer closed it in this browser. */
  dismissed?: boolean
}) {
  if (mode !== 'private' || notice !== 'owner-devices') return null

  const { closeNotice, privateAccess: { title, description } } = getUiCopy(language).common

  return <CompactNotice id="private-access" title={title} description={description} closeLabel={closeNotice} dismissed={dismissed} />
}
