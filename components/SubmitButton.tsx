'use client'

import { useFormStatus } from 'react-dom'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui'
import { useMayChange } from '@/components/ViewerAccess'
import { usePageLanguage } from '@/components/LanguageProvider'
import { getUiCopy } from '@/lib/ui-copy'
import type { TrustedChange } from '@/lib/viewer-role'

/**
 * A submit button that says it is working.
 *
 * Every form in the dashboard posts to a server action, and none of them
 * reported anything between the click and the answer. Saving tax settings
 * rewrites a policy file and re-renders two routes; saving a plan builds a
 * plan set over five thousand lots. On a slow read that is a visibly dead
 * button, and the reasonable thing for a reader to do is click it again.
 *
 * useFormStatus reads the pending state of the nearest enclosing form, so this
 * has to be its own client component — a component that calls it must be
 * rendered *inside* the form rather than being the form.
 */
export function SubmitButton({
  children,
  pendingLabel,
  variant = 'outline',
  size = 'sm',
  className,
  change,
}: {
  children: ReactNode
  /** Overrides the shared "Saving…" wording where a form does something else. */
  pendingLabel?: string
  variant?: 'solid' | 'outline' | 'ghost'
  size?: 'sm' | 'md'
  className?: string
  /** Names a change a trusted viewer may make too. Without it the button is the owner's. */
  change?: TrustedChange
}) {
  const { pending } = useFormStatus()
  // Disabled, so Enter in a field does not submit the form either.
  const allowed = useMayChange(change)
  const copy = getUiCopy(usePageLanguage()).form

  return (
    <Button type="submit" variant={variant} size={size} loading={pending} disabled={!allowed} className={className}>
      {pending ? (pendingLabel ?? copy.saving) : children}
    </Button>
  )
}
