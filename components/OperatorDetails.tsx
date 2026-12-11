import type { ReactNode } from 'react'
import { Disclosure } from '@/components/Disclosure'
import type { Language } from '@/lib/i18n'
import { getUiCopy } from '@/lib/ui-copy'

/**
 * Paths, hashes, stderr and commands: detail for whoever runs the pipeline,
 * closed by default so it does not compete with the figures a reader came for.
 */
export function OperatorDetails({ children, language }: { children: ReactNode; language: Language }) {
  const { common } = getUiCopy(language)
  return (
    <Disclosure variant="boxed" text="label-3" tone="ink-2" summary={common.operatorDetails}>
      <div className="mt-3 space-y-3">{children}</div>
    </Disclosure>
  )
}
