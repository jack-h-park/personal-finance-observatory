import type { ReactNode } from 'react'

import { StatusLine } from '@/components/studio-ui/ui'

// One shape for the feedback a form page shows after a failed post: the kit's
// danger status line above the page's first card. A saved notice is the page
// header's `status={{ severity: 'ok', label }}`. Hook-free, so server pages
// render it directly.

/**
 * The error alert: the kit's `StatusLine` in the danger tone, which the kit
 * announces as `role="alert"`. Its text is an optional title, then the
 * messages, as a list when there is more than one and not at all when there
 * are none. Messages repeat in practice only by accident, so they are keyed by
 * position. `mb-4` is placement, the only class passed to the kit (S5 ruling R6).
 */
export function FormError({ title, messages }: { title?: ReactNode; messages: ReactNode[] }) {
  return (
    <StatusLine
      // The kit's Notice type requires an id; StatusLine renders none (it is the key in StatusLines).
      id="form-error"
      tone="danger"
      className="mb-4"
      text={
        <>
          {title ? <span className="block font-medium">{title}</span> : null}
          {messages.length > 1 ? (
            <ul className="list-disc space-y-1 pl-5">
              {messages.map((message, index) => (
                <li key={index}>{message}</li>
              ))}
            </ul>
          ) : messages.length === 1 ? (
            <span className="block">{messages[0]}</span>
          ) : null}
        </>
      }
    />
  )
}
