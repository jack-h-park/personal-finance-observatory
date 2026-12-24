'use client'

import { useEffect, useState } from 'react'
import { StudioAppBar } from '@/components/studio-ui/studio-app-bar'
import { TextLink } from '@/components/controls'
import { useViewRefresh } from '@/components/view-navigation'
import type { Language } from '@/lib/i18n'
import { loadStudioDirectory, OWN_DIRECTORY, OWN_SERVICE_ID } from '@/lib/studio-directory'
import { getUiCopy } from '@/lib/ui-copy'

const LAUNCHER_URL = 'https://www.jackpark.me'

/**
 * The Studio app bar (nav kit 4). A client wrapper because the root layout is a
 * server component: it cannot pass the language handler, and the app list is read
 * in the browser (lib/studio-directory.ts). A language change refreshes the server
 * render; AutoRefresh and HelpPopover read the language off the document, so it
 * changes there too.
 */
export function StudioAppNavigation({ language: locale }: { language: Language }) {
  const refreshView = useViewRefresh()
  const copy = getUiCopy(locale).common.appList
  const [directory, setDirectory] = useState(OWN_DIRECTORY)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    void loadStudioDirectory(controller.signal).then(loaded => {
      if (controller.signal.aborted) return
      if (loaded) setDirectory(loaded)
      else setFailed(true)
    })
    return () => controller.abort()
  }, [])

  return (
    <StudioAppBar
      directory={directory}
      currentId={OWN_SERVICE_ID}
      locale={locale}
      language={locale}
      languages={['en', 'ko']}
      onLanguageChange={next => {
        document.documentElement.lang = next
        refreshView()
      }}
    >
      {failed && (
        <p role="status" className="px-3 py-2 text-ink-2">
          {copy.unavailable}{' '}
          <TextLink href={LAUNCHER_URL} variant="inline">{copy.openLauncher}</TextLink>
        </p>
      )}
    </StudioAppBar>
  )
}
