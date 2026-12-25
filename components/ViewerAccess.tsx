'use client'

import { createContext, useContext } from 'react'
import type { ReactNode } from 'react'
import { usePageLanguage } from '@/components/LanguageProvider'
import { getUiCopy } from '@/lib/ui-copy'
import { mayChange, type TrustedChange, type Viewer } from '@/lib/viewer-role'
import { Callout } from './card'

const ViewerContext = createContext<Viewer>('owner')

/** Tells every save button below it who is looking (lib/viewer-role.ts). */
export function ViewerAccess({ viewer, children }: { viewer: Viewer; children: ReactNode }) {
  return <ViewerContext.Provider value={viewer}>{children}</ViewerContext.Provider>
}

/** Whether to offer a change. Leave `change` out for one that is the owner's. */
export function useMayChange(change?: TrustedChange) {
  return mayChange(useContext(ViewerContext), change)
}

/** Says why save buttons are off. Shown on every page, because any page can hold a form. */
export function ViewerNotice() {
  const copy = getUiCopy(usePageLanguage()).common.viewerNotice
  const viewer = useContext(ViewerContext)
  if (viewer === 'owner') return null
  const { title, description } = copy[viewer]
  return (
    <Callout tone="neutral" emphasis="soft" as="aside" label={title} spacing="mb-5" size="body">
      <p className="font-medium text-ink">{title}</p>
      <p className="mt-1 leading-relaxed">{description}</p>
    </Callout>
  )
}
