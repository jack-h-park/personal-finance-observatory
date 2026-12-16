import * as React from 'react'
import type { Language } from '@/lib/i18n'
import { getUiCopy } from '@/lib/ui-copy'
import { Callout } from './card'

/** Deployment copy only. The gateway, not this notice, enforces device access. */
export function PrivateAccessNotice({
  language,
  mode,
  notice,
}: {
  language: Language
  mode: string
  notice?: string
}) {
  if (mode !== 'private' || notice !== 'owner-devices') return null

  const { title, description } = getUiCopy(language).common.privateAccess

  return (
    <Callout tone="neutral" emphasis="soft" as="aside" label={title} spacing="mb-5" size="body">
      <p className="font-medium text-ink">{title}</p>
      <p className="mt-1 leading-relaxed">{description}</p>
    </Callout>
  )
}
