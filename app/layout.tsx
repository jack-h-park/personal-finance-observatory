import type { Metadata, Viewport } from 'next'
import { cookies, headers } from 'next/headers'
import { Suspense, type ReactNode } from 'react'
import { geistSans, geistMono } from '@/lib/fonts'
import '@/styles/app.css'
import { LanguageProvider } from '@/components/LanguageProvider'
import { StudioAppNavigation } from '@/components/StudioAppNavigation'
import { Sidebar } from '@/components/Sidebar'
import { EntranceMotion } from '@/components/EntranceMotion'
import { ThemeColorSync } from '@/components/ThemeColorSync'
import { RouteLoading } from '@/components/RouteLoading'
import { DevCopyBadge } from '@/components/DevCopyBadge'
import { noticeCookie } from '@/lib/notice-cookie'
import { PrivateAccessNotice } from '@/components/PrivateAccessNotice'
import { ViewerAccess, ViewerNotice } from '@/components/ViewerAccess'
import { viewerFrom } from '@/lib/viewer-role'
import { config } from '@/config'
import { getLanguage, getThemeAttribute } from '@/lib/i18n-server'
import { getAssetView } from '@/lib/asset-view-server'
import { getCurrencyPreferences } from '@/lib/currency-server'
import { APP_NAME } from '@/lib/page-names'
import { themeColorFor } from '@/lib/theme-color'
import { getUiCopy, UI_COPY_BY_LANG } from '@/lib/ui-copy'
import { navGates } from '@/lib/nav-gates'

export const metadata: Metadata = {
  title: {
    default: APP_NAME,
    template: `%s · ${APP_NAME}`,
  },
  // Static metadata has no request, so it stays English by design.
  description: UI_COPY_BY_LANG.en.common.appDescription,
  applicationName: APP_NAME,
  // The app ships its own English and Korean; see `translate="no"` below.
  other: { google: 'notranslate' },
  // The app's own icon set (generated with the other private Studio surfaces'
  // icons from one construction: the JHP mark's tile with a per-app glyph).
  // Regenerate it at its source and recopy rather than editing these files.
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: 'any' },
      { url: '/favicon-32x32.png', type: 'image/png', sizes: '32x32' },
      { url: '/favicon-16x16.png', type: 'image/png', sizes: '16x16' },
    ],
    apple: '/apple-touch-icon.png',
  },
}

export async function generateViewport(): Promise<Viewport> {
  return { themeColor: themeColorFor(await getThemeAttribute()) }
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const language = await getLanguage()
  const theme = await getThemeAttribute()
  const currencyPreferences = await getCurrencyPreferences()
  const assetView = await getAssetView()
  const gates = navGates()
  const viewer = viewerFrom(await headers())
  const jar = await cookies()
  const closed = (id: string) => jar.get(noticeCookie(id))?.value === '1'
  const skipLabel = getUiCopy(language).common.skipToContent

  return (
    // data-jp scopes jp-theme.css. data-theme is the shared theme preference (guidelines
    // D15): light, dark, or absent to follow the OS. data-jhp-shell="workspace" lines the
    // Studio app bar up with the sidebar (D13; --jhp-sidebar-pad in globals.css).
    // translate="no": a browser translator rewrites React's text nodes, and the next
    // navigation then throws "removeChild ... not a child of this node". Korean is
    // in the app's own language setting.
    <html
      lang={language}
      translate="no"
      data-jp=""
      data-theme={theme}
      data-jhp-shell="workspace"
      className={`${geistSans.variable} ${geistMono.variable}`}
    >
      <body>
        <a href="#main-content" className="sr-only z-[100] rounded-sm bg-card px-4 py-3 text-ink focus:not-sr-only focus:fixed focus:left-4 focus:top-4">
          {skipLabel}
        </a>
        <EntranceMotion />
        <ThemeColorSync />
        <Suspense fallback={null}>
          <RouteLoading />
        </Suspense>
        <LanguageProvider language={language} currencyPreferences={currencyPreferences}>
          <StudioAppNavigation language={language} />
          <div className="finance-shell flex flex-col lg:flex-row">
            <Sidebar language={language} displayCurrency={currencyPreferences.displayCurrency} assetView={assetView}
              showAllAssets={gates.supplementary} showSpendingPilot={gates.localPilot} />
            {/*
              max-md:overflow-x-clip stops the page itself scrolling sideways on a
              narrow viewport. /tax-settings could be dragged 234px to the right onto blank
              space, because a table with a 48rem min-width still adds to the
              document's scroll width even though the card around it scrolls that
              table on its own. `clip` rather than `hidden`: hidden would make this
              a scroll container and break the sticky table headers inside it.
              Scoped below `md` because that is where the help popovers are
              position:fixed — above it they are absolute and would be cut off.
            */}
            <main id="main-content" tabIndex={-1} className="jp-stagger min-w-0 flex-1 px-4 py-5 max-md:overflow-x-clip lg:px-8 lg:py-6">
              <DevCopyBadge language={language} />
              <PrivateAccessNotice language={language} mode={config.finance.mode} notice={process.env.FINANCE_ACCESS_NOTICE}
                dismissed={closed('private-access')} />
              <ViewerAccess viewer={viewer}>
                <ViewerNotice dismissed={closed(`viewer-${viewer}`)} />
                {children}
              </ViewerAccess>
            </main>
          </div>
        </LanguageProvider>
      </body>
    </html>
  )
}
