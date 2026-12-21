import type { ReactNode } from 'react'

/** One labelled amount in a parts card, as Cash Flow's parts cards show it. */
export function PartLine({ label, value, hint, strong = false }: { label: ReactNode; value: ReactNode; hint?: ReactNode; strong?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 py-2${strong ? ' border-t border-line-subtle' : ''}`}>
      <dt className="min-w-0">
        <span className={strong ? 'font-medium text-ink' : 'text-ink-2'}>{label}</span>
        {hint ? <span className="mt-0.5 block text-caption text-ink-3">{hint}</span> : null}
      </dt>
      <dd className={`shrink-0 tabular-nums ${strong ? 'font-medium text-ink' : 'text-ink'}`}>{value}</dd>
    </div>
  )
}
