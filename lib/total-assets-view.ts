import type { TotalAssetsPoint } from '@/lib/net-worth'
import type { ClassKey } from '@/lib/total-assets-change'

import { FINANCE_ASSET_CLASSES } from '@/lib/domain/assets/overview'

export const ASSET_CLASS_KEYS: readonly ClassKey[] = FINANCE_ASSET_CLASSES

/**
 * The classes a `?classes=` value names, in stack order. Absent, empty or
 * naming no known class: every class, so the chart is never blank.
 */
export function resolveClasses(param: string | string[] | undefined, available = ASSET_CLASS_KEYS): ClassKey[] {
  const raw = Array.isArray(param) ? param[0] : param
  const named = new Set((raw ?? '').split(',').map((part) => part.trim()))
  const picked = available.filter((key) => named.has(key))
  return picked.length ? picked : [...available]
}

/**
 * The `?classes=` value after toggling one class, or null for "every class"
 * (no parameter). Turning off the last class is refused: the selection stays.
 */
export function toggleClass(selected: readonly ClassKey[], key: ClassKey, available = ASSET_CLASS_KEYS): string | null {
  const next = selected.includes(key) ? selected.filter((item) => item !== key) : available.filter((item) => item === key || selected.includes(item))
  if (!next.length) return selected.length === available.length ? null : selected.join(',')
  return next.length === available.length ? null : next.join(',')
}

/**
 * Points for the stacked chart restricted to `classes`: a hidden class is null
 * and adds nothing, and `total` is the sum of the shown classes. In `share`
 * mode each shown class is its percent of that sum, so the stack reaches 100;
 * a date where the shown classes sum to zero has no shares (every class null).
 */
export function viewPoints(points: readonly TotalAssetsPoint[], classes: readonly ClassKey[], share: boolean): TotalAssetsPoint[] {
  const shown = new Set(classes)
  return points.map((point) => {
    const total = ASSET_CLASS_KEYS.reduce((sum, key) => sum + (shown.has(key) ? (point[key] ?? 0) : 0), 0)
    const value = (key: ClassKey) => {
      if (!shown.has(key) || point[key] == null) return null
      if (!share) return point[key]
      return total === 0 ? null : (point[key]! / total) * 100
    }
    return {
      date: point.date,
      stocks: value('stocks'),
      crypto: value('crypto'),
      cash: value('cash'),
      pensions: value('pensions'),
      gold: value('gold'),
      ...(point.memberCapital === undefined ? {} : { memberCapital: value('memberCapital') }),
      total: share ? (total === 0 ? 0 : 100) : total,
    }
  })
}

/**
 * Which months the month-end table shows (`?history=`): the latest 12 by
 * default, one year (`2025`), or every month (`all`). An unknown value is the
 * default.
 */
export type HistoryWindow = { kind: 'recent' } | { kind: 'all' } | { kind: 'year'; year: string }

export function resolveHistoryWindow(param: string | string[] | undefined, years: readonly string[]): HistoryWindow {
  const raw = Array.isArray(param) ? param[0] : param
  if (raw === 'all') return { kind: 'all' }
  if (raw && years.includes(raw)) return { kind: 'year', year: raw }
  return { kind: 'recent' }
}

/**
 * Month-end rows for the window, newest first, each with its change from the
 * previous month's total. The change reads the full history, so the oldest
 * row shown still has one; the first month on record has none.
 */
export function historyRows<T extends { month: string; total: number }>(rows: readonly T[], window: HistoryWindow): (T & { change: number | null })[] {
  const withChange = rows.map((row, index) => ({ ...row, change: index ? row.total - rows[index - 1].total : null }))
  const picked =
    window.kind === 'all' ? withChange : window.kind === 'year' ? withChange.filter((row) => row.month.startsWith(window.year)) : withChange.slice(-12)
  return picked.reverse()
}
