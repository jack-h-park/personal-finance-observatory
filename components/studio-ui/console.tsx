// Canonical source: workspace-governance/docs/ux/kit/react/console.tsx
// Styled by docs/ux/kit/jhp-ui.css (D22): no Tailwind classes, so any React
// app that loads the kit stylesheets renders these the same way.
import type { ReactNode } from 'react'

const cx = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(' ')

export function PageHeader({
  title,
  subtitle,
  trail,
  actions,
  className,
}: {
  title: ReactNode
  subtitle?: ReactNode
  trail?: ReactNode
  actions?: ReactNode
  className?: string
}) {
  return (
    <header className={cx('jhp-page-header', className)}>
      <div className="jhp-page-header__main">
        {trail}
        <h1 className="jhp-page-header__title">{title}</h1>
        {subtitle && <p className="jhp-page-header__subtitle">{subtitle}</p>}
      </div>
      {actions && <div className="jhp-page-header__actions">{actions}</div>}
    </header>
  )
}

export function EmptyState({
  children,
  hint,
  ok = false,
}: {
  children: ReactNode
  hint?: ReactNode
  /** The message must explicitly describe the all-clear state. */
  ok?: boolean
}) {
  return (
    <div role="status" className="jhp-empty" data-ok={ok ? '' : undefined}>
      <div>
        {children}
        {ok && (
          <>
            {' '}
            <svg aria-hidden="true" data-icon="check" viewBox="0 0 16 16" className="jhp-empty__icon" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 8.5 6.5 12 13 4.5" />
            </svg>
          </>
        )}
      </div>
      {hint && <div className="jhp-empty__hint">{hint}</div>}
    </div>
  )
}

export const filterControlClassName = 'jhp-filter-control'

export function FilterBar({
  children,
  label,
  layout = 'stack',
  className,
}: {
  children: ReactNode
  label?: string
  layout?: 'stack' | 'inline'
  className?: string
}) {
  return (
    <div
      role={label ? 'group' : undefined}
      aria-label={label}
      className={cx('jhp-filter-bar', className)}
      data-layout={layout}
    >
      {children}
    </div>
  )
}
