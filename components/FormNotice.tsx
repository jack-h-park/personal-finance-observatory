import { Fragment, createElement, type ReactNode } from 'react'

import { StatusLine } from '@/components/studio-ui/ui'
import type { Tone } from '@/lib/tone'

// The app's one door to the kit's StatusLine (G30 lists it as a wrapper): `NoticeLine`
// draws every notice, the form error below and a `Callout` with a status or
// alert role. Written with createElement, not JSX: tsx compiles JSX with the
// classic runtime, and several tests render these through card.tsx without a
// global React. Hook-free, so server pages render it directly.

/**
 * One notice: the kit's `StatusLine` in `tone`, with `children` as its text.
 * The kit sets the role from the tone, `alert` for danger and `status` for
 * the rest. `className` is placement only: utilities load after the kit and
 * would override any property it draws.
 */
// `children` is optional in the type only so callers can pass it as createElement's third argument.
export function NoticeLine({ tone, className, children }: { tone: Tone; className?: string; children?: ReactNode }) {
  // The kit's Notice type requires an id; StatusLine renders none (it is the key in StatusLines).
  return createElement(StatusLine, { id: 'notice', tone, text: children, className })
}

/**
 * The feedback a form page shows after a failed post: a danger notice above
 * the page's first card. A saved notice is the page header's
 * `status={{ severity: 'ok', label }}`.
 *
 * Its text is an optional title, then the messages, as a list when there is
 * more than one and not at all when there are none. Messages repeat in
 * practice only by accident, so they are keyed by position. `mb-4` is
 * placement, the only class passed to the kit.
 */
export function FormError({ title, messages }: { title?: ReactNode; messages: ReactNode[] }) {
  const body =
    messages.length > 1
      ? createElement(
          'ul',
          { className: 'list-disc space-y-1 pl-5' },
          messages.map((message, index) => createElement('li', { key: index }, message))
        )
      : messages.length === 1
        ? createElement('span', { className: 'block' }, messages[0])
        : null
  return createElement(
    NoticeLine,
    { tone: 'danger', className: 'mb-4' },
    createElement(Fragment, null, title ? createElement('span', { className: 'block font-medium' }, title) : null, body)
  )
}
