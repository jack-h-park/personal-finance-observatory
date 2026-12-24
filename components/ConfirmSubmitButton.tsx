'use client'

import { useEffect, useRef } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import { useFormStatus } from 'react-dom'
import { ConfirmButton } from '@/components/studio-ui/ui'
import { useReadOnlyViewer } from '@/components/ReadOnlyViewer'
import { usePageLanguage } from '@/components/LanguageProvider'
import { getUiCopy } from '@/lib/ui-copy'

/**
 * Whether a form's submitter is this wrapper's armed confirm button: the only
 * submit-type button inside the wrapper (the resting button and Cancel are
 * `type="button"`).
 */
export function isArmedConfirm(wrapper: Pick<Node, 'contains'> | null, submitter: unknown): boolean {
  if (!wrapper || submitter == null) return false
  return wrapper.contains(submitter as Node) && (submitter as { type?: unknown }).type === 'submit'
}

/**
 * Cancels every submission of `form` whose submitter `allows` rejects, before
 * any later listener sees it. It must be added before the kit's own submit
 * listener (which the kit adds only on arming), so a cancelled submission never
 * reaches the kit's latch or React's form action.
 */
export function guardForm(form: EventTarget, allows: (submitter: unknown) => boolean): () => void {
  const guard = (event: Event) => {
    if (allows((event as SubmitEvent).submitter)) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  form.addEventListener('submit', guard)
  return () => form.removeEventListener('submit', guard)
}

/**
 * Whether a click on the confirm button is the browser's implicit submission
 * (Enter in a text field fires a synthetic click, `detail` 0, at the form's
 * default button) rather than a press: a pointer click has `detail` > 0, and
 * keyboard activation of the button itself happens with the button focused.
 */
export function isImplicitClick(detail: number, button: unknown, activeElement: unknown): boolean {
  return detail === 0 && activeElement !== button
}

/**
 * A submit button for an action that changes policy, which asks once, in
 * place, before it submits: the kit's `ConfirmButton` in submit mode.
 *
 * Approving targets or a plan, closing and rejecting a proposal each rewrite
 * what the portfolio is supposed to look like, and each sat one stray click
 * away. The first press arms it and shows `question` beside Confirm and
 * Cancel; Confirm submits the form, and Cancel or Escape returns to rest. There
 * is no timer (guidelines §5). The kit ignores a confirm press within 400 ms of
 * arming, a multi-click and a repeated key, and from the form's submit event
 * until `pending` rises and falls it ignores presses, so one gesture cannot
 * submit twice.
 *
 * Implicit submission (Enter in a text field) must never confirm, and the kit
 * does not stop it by itself, so this wrapper keeps two guards:
 * - A submit listener on the form, added on mount, cancels every submission
 *   whose submitter is not the armed confirm button: a submitter-less one (a
 *   form whose only other control is one text field submits on Enter with no
 *   submitter) or one from any other button. A form holding this button
 *   therefore submits only through it.
 * - While armed, the confirm button is the form's default button, so Enter in
 *   a text field fires a synthetic click at it, which would pass the first
 *   guard. A capture-phase click handler cancels that click's default action;
 *   the group stays armed.
 *
 * Both guards run before the kit sees the event, so a cancelled submission
 * never sets the kit's submit latch, and a real confirm submits exactly once.
 */
export function ConfirmSubmitButton({
  children,
  question,
  tone = 'info',
  pendingLabel,
  size = 'sm',
}: {
  children: ReactNode
  /** What confirming does, as a question; it names the armed group. */
  question: string
  /** danger for an action that ends a proposal (close, reject); info otherwise. */
  tone?: 'danger' | 'info'
  /** Overrides the shared "Saving…" wording where a form does something else. */
  pendingLabel?: string
  size?: 'sm' | 'md'
}) {
  const { pending } = useFormStatus()
  const readOnly = useReadOnlyViewer()
  const copy = getUiCopy(usePageLanguage()).form
  const ref = useRef<HTMLSpanElement>(null)

  // Added on mount, before the kit adds its own listener on arming.
  useEffect(() => {
    const wrapper = ref.current
    const form = wrapper?.closest('form')
    if (!form) return
    return guardForm(form, (submitter) => isArmedConfirm(wrapper, submitter))
  }, [])

  function onClickCapture(event: MouseEvent<HTMLSpanElement>) {
    const button = (event.target as Element).closest('button[type="submit"]')
    if (button && isImplicitClick(event.detail, button, document.activeElement)) event.preventDefault()
  }

  return (
    <span ref={ref} className="inline-flex max-w-full" onClickCapture={onClickCapture}>
      <ConfirmButton
        submit
        pending={pending}
        disabled={readOnly}
        pendingLabel={pendingLabel ?? copy.saving}
        question={question}
        confirmLabel={copy.confirm}
        cancelLabel={copy.cancel}
        tone={tone}
        size={size}
      >
        {children}
      </ConfirmButton>
    </span>
  )
}
