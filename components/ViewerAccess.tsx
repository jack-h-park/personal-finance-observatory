'use client'

import { createContext, useContext } from 'react'
import type { ReactNode } from 'react'
import { usePageLanguage } from '@/components/LanguageProvider'
import { getUiCopy } from '@/lib/ui-copy'
import { mayChange, type TrustedChange, type Viewer } from '@/lib/viewer-role'
import { CompactNotice } from './CompactNotice'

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
export function ViewerNotice({ dismissed }: { dismissed?: boolean }) {
  const { closeNotice, viewerNotice: copy } = getUiCopy(usePageLanguage()).common
  const viewer = useContext(ViewerContext)
  if (viewer === 'owner') return null
  const { title, description } = copy[viewer]
  return <CompactNotice id={`viewer-${viewer}`} title={title} description={description} closeLabel={closeNotice} dismissed={dismissed} />
}
