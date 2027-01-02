import { TextLink } from '@/components/ui'
import { localeFor } from '@/lib/format'
import type { Language } from '@/lib/i18n'

/** "Dec 24" / "12월 24일" from a date-only value, read as UTC so it cannot move a day. */
const monthDay = (date: string, language: Language) =>
  new Intl.DateTimeFormat(localeFor(language), { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`))

/**
 * The description cell of the transaction list. Below `md` the date and category
 * columns are hidden, so both are written under the description.
 */
export function SpendingTransactionTitle({ title, date, category, language, href }: {
  title: string
  date: string
  category: string
  language: Language
  href?: string
}) {
  return (
    <span className="block break-words">
      {href ? <TextLink href={href}>{title}</TextLink> : title}
      <span className="mt-0.5 block text-caption text-ink-3 md:hidden">{`${monthDay(date, language)} · ${category}`}</span>
    </span>
  )
}
