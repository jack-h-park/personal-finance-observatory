'use client'

import * as React from 'react'
import { useState } from 'react'
import { Button, Callout, Disclosure } from '@/components/ui'
import { noticeCookie } from '@/lib/notice-cookie'

/**
 * A standing explanation that takes one line: the title, with the text behind it.
 * Closing it lasts a year in this browser. It explains; it enforces nothing.
 */
export function CompactNotice({ id, title, description, closeLabel, dismissed = false }: {
  id: string
  title: string
  description: string
  closeLabel: string
  dismissed?: boolean
}) {
  const [closed, setClosed] = useState(dismissed)
  if (closed) return null
  const close = () => {
    document.cookie = `${noticeCookie(id)}=1; path=/; max-age=31536000; samesite=lax`
    setClosed(true)
  }
  return (
    <Callout tone="neutral" emphasis="soft" as="aside" label={title} spacing="mb-3" size="body">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1 py-1">
          <Disclosure summary={title} weight="medium">
            <p className="mt-1 leading-relaxed">{description}</p>
          </Disclosure>
        </div>
        <Button onClick={close} aria-label={closeLabel}>×</Button>
      </div>
    </Callout>
  )
}
