import type { ReactNode } from 'react'

import { Callout } from './card'

// One shape for the feedback a form page shows after a failed post: a danger
// alert above the page's first card. A saved notice is the page header's
// `status={{ severity: 'ok', label }}`. Hook-free, so server pages render it directly.

/**
 * The error alert: an optional title, then the messages, as a list when there
 * is more than one and not at all when there are none. Messages repeat in practice only by accident, so they are
 * keyed by position.
 */
export function FormError({ title, messages }: { title?: ReactNode; messages: ReactNode[] }) {
  return (
    <Callout tone="danger" emphasis="strong" role="alert" spacing="mb-4">
      {title ? <div className="font-medium">{title}</div> : null}
      {messages.length > 1 ? (
        <ul className="list-disc space-y-1 pl-5">
          {messages.map((message, index) => (
            <li key={index}>{message}</li>
          ))}
        </ul>
      ) : messages.length === 1 ? (
        <div>{messages[0]}</div>
      ) : null}
    </Callout>
  )
}
