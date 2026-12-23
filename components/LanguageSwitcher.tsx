'use client'

import type { ReactNode } from 'react'
import { SegmentedControl } from '@/components/ui'
import { Button } from '@/components/controls'
import { useViewRefresh } from '@/components/view-navigation'
import {
  DISPLAY_CURRENCIES,
  DISPLAY_CURRENCY_COOKIE,
  type DisplayCurrency,
} from '@/lib/currency'
import { ASSET_VIEWS, ASSET_VIEW_COOKIE, type AssetView } from '@/lib/asset-view'

const COOKIE_MAX_AGE = 60 * 60 * 24 * 365

function persist(name: string, value: string) {
  document.cookie = `${name}=${value}; path=/; max-age=${COOKIE_MAX_AGE}; samesite=lax`
}

export function CurrencySwitcher({
  displayCurrency,
  label,
  labels,
}: {
  displayCurrency: DisplayCurrency
  label: string
  labels: Record<DisplayCurrency, string>
}) {
  const refreshView = useViewRefresh()

  return (
    <SegmentedControl
      label={label}
      value={displayCurrency}
      options={DISPLAY_CURRENCIES.map((option) => ({ value: option, label: labels[option] }))}
      onChange={(next) => {
        persist(DISPLAY_CURRENCY_COOKIE, next)
        refreshView()
      }}
    />
  )
}

export function AssetViewSwitcher({ assetView, label, labels }: { assetView: AssetView; label: string; labels: Record<AssetView, string> }) {
  const refreshView = useViewRefresh()

  return (
    <SegmentedControl
      label={label}
      value={assetView}
      options={ASSET_VIEWS.map((option) => ({ value: option, label: labels[option] }))}
      onChange={(next) => {
        persist(ASSET_VIEW_COOKIE, next)
        refreshView()
      }}
    />
  )
}

// A link-styled button that switches the asset view the same way the header
// switch does: same cookie, then a server refresh.
export function AssetViewLink({ to, children }: { to: AssetView; children: ReactNode }) {
  const refreshView = useViewRefresh()

  return (
    <Button
      variant="link"
      onClick={() => {
        persist(ASSET_VIEW_COOKIE, to)
        refreshView()
      }}
    >
      {children}
    </Button>
  )
}
