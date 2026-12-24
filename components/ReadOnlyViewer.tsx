'use client'

import { createContext, useContext } from 'react'
import type { ReactNode } from 'react'
import { usePageLanguage } from '@/components/LanguageProvider'
import { getUiCopy } from '@/lib/ui-copy'
import { Callout } from './card'

const ReadOnlyContext = createContext(false)

/** Tells every save button below it whether this viewer may only read (lib/viewer-role.ts). */
export function ReadOnlyViewer({ readOnly, children }: { readOnly: boolean; children: ReactNode }) {
  return <ReadOnlyContext.Provider value={readOnly}>{children}</ReadOnlyContext.Provider>
}

export function useReadOnlyViewer() {
  return useContext(ReadOnlyContext)
}

/** Says why the save buttons are off. Shown on every page, because any page can hold a form. */
export function ReadOnlyNotice() {
  const { title, description } = getUiCopy(usePageLanguage()).common.readOnlyViewer
  if (!useReadOnlyViewer()) return null
  return (
    <Callout tone="neutral" emphasis="soft" as="aside" label={title} spacing="mb-5" size="body">
      <p className="font-medium text-ink">{title}</p>
      <p className="mt-1 leading-relaxed">{description}</p>
    </Callout>
  )
}
