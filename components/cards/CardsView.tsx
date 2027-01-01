import { saveCardMarkAction } from '@/app/spending/cards/actions'
import { ConfirmSubmitButton } from '@/components/ConfirmSubmitButton'
import { Disclosure } from '@/components/Disclosure'
import { SubmitButton } from '@/components/SubmitButton'
import { Checkbox, Input, LabeledControl, Select } from '@/components/form'
import { Columns } from '@/components/layout'
import { Badge, Callout, Card, EmptyState, Note, SectionHeading, TextLink } from '@/components/ui'
import type { CardDefinition } from '@/lib/domain/card-benefits'
import { addDays } from '@/lib/domain/card-benefits'
import type { BenefitUse, buildCardUse, CardStatus, Mark, PeriodUse, Todo } from '@/lib/domain/card-use'
import { fmtDate, fmtMoney, fmtMonth } from '@/lib/format'
import type { Language } from '@/lib/i18n'
import { CARD_STATE_TONE } from '@/lib/tone'
import { getPageCopy } from '@/lib/ui-copy'

export type CardsModel = {
  use: ReturnType<typeof buildCardUse>
  status: CardStatus
  today: string
  /** Of the status file; null when nothing may be saved over it. */
  fingerprint: string | null
  /** The review queue could not be read in full. */
  queueUnread?: boolean
}

/** Terms checked longer ago than this are shown with their date. */
const STALE_TERMS_DAYS = 180

function formatters(language: Language) {
  const money = (minor: number, currency: 'USD' | 'KRW') => fmtMoney(currency === 'USD' ? minor / 100 : minor, currency)
  const day = (date: string) => fmtDate(date, language)
  const period = (key: string) => /^\d{4}-\d{2}$/.test(key) ? fmtMonth(key, language, { year: true })
    : /^\d{4}$/.test(key) ? key : /^\d{4}-\d{2}-\d{2}$/.test(key) ? day(key) : ''
  return { money, day, period }
}

export function CardsView({ language, model }: { language: Language; model: CardsModel }) {
  const copy = getPageCopy('spendingCards', language)
  const format = formatters(language)
  const { use, status, today, fingerprint } = model

  const hidden = (fields: Record<string, string>) => (
    <>
      <input type="hidden" name="fingerprint" value={fingerprint ?? ''} />
      {Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
    </>
  )

  const button = (label: string, fields: Record<string, string>) => fingerprint === null ? null : (
    <form action={saveCardMarkAction} className="inline-block">
      {hidden(fields)}
      <SubmitButton>{label}</SubmitButton>
    </form>
  )

  const todoLine = (todo: Todo) => {
    const entry = use.cards.find(item => item.card.id === todo.cardId)!
    const { benefit } = entry.benefits.find(item => item.benefit.id === todo.benefitId)!
    const detail = todo.kind === 'opt-in' ? copy.optIn(today.slice(0, 4))
      : todo.kind === 'award-expiry' ? copy.expires
        : `${copy.left(format.money(todo.leftMinor ?? 0, entry.card.currency))}${todo.unconfirmed ? ` · ${copy.unconfirmedUse}` : ''}`
    return (
      <li key={`${todo.kind}:${todo.cardId}:${todo.benefitId}`} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-2 text-body">
        <span className="tabular-nums text-ink-2">{format.day(todo.due)}</span>
        <span className="min-w-0 break-words">{entry.card.name[language]} · {benefit.name[language]}</span>
        <span className="font-medium text-ink">{detail}</span>
      </li>
    )
  }

  const feeLine = (card: CardDefinition) => [
    card.fee.amountMinor ? copy.fee(format.money(card.fee.amountMinor, card.currency)) : copy.noFee,
    card.fee.nextOn && card.fee.amountMinor
      ? (card.fee.basis === 'estimate' ? copy.nextFeeAbout : copy.nextFee)(format.day(card.fee.nextOn)) : null,
  ].filter(Boolean).join(' · ')

  const creditStatus = (card: CardDefinition, item: BenefitUse) => {
    if (item.benefit.type !== 'credit') return null
    const max = format.money(item.benefit.amountMinor, card.currency)
    const noOpenDate = item.benefit.period === 'card-year' && !card.openedOn
    if (!item.current) {
      return <Note size="caption">{noOpenDate ? copy.reason['no-open-date'] : item.periods.length ? copy.ended : ''}</Note>
    }
    const current: PeriodUse = item.current
    return (
      <>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body">
          <span className="text-ink-2">{copy.periodLabel[item.benefit.period]}</span>
          <span className="tabular-nums">{copy.progress(format.money(current.detectedMinor + current.markedMinor, card.currency), max)}</span>
          <Badge tone={CARD_STATE_TONE[current.state]}>{copy.state[current.state]}</Badge>
        </div>
        {current.reason ? <Note size="caption" spacing="above-1">{copy.reason[current.reason]}</Note> : null}
        {item.through && (current.state === 'unused' || current.state === 'partly')
          ? <Note size="caption" spacing="above-1">{copy.through(format.day(item.through))}</Note> : null}
        {item.year && item.benefit.period === 'month'
          ? <Note size="caption" spacing="above-1">{copy.thisYear(format.money(item.year.usedMinor, card.currency), format.money(item.year.availableMinor, card.currency))}</Note>
          : null}
      </>
    )
  }

  /**
   * What the recent periods need from the owner: an unapproved credit or a late one to place, in
   * the last two; and a choice to undo, which may sit one period further back.
   */
  const periodNotes = (card: CardDefinition, item: BenefitUse) => item.periods.slice(-3).map((period, index, shown) => {
    const recent = index >= shown.length - 2
    const unapproved = recent && period.unapprovedMinor > 0
    const late = recent ? period.mayBelongTo : undefined
    if (!unapproved && !late && !period.assignedRowIds) return null
    const ids = { intent: 'assign', cardId: card.id, benefitId: item.benefit.id }
    return (
      <div key={period.key} className="space-y-1">
        {unapproved ? (
          <Note size="caption">
            {format.period(period.key)} · {copy.unapproved} <TextLink href="/spending/review" variant="inline">{copy.review}</TextLink>
          </Note>
        ) : null}
        {late?.rowIds.map(rowId => (
          <div key={rowId} className="flex flex-wrap items-center gap-2">
            <Note size="caption">{format.period(period.key)} · {copy.mayBelong(format.period(late.periodKey))}</Note>
            {button(copy.assignTo(format.period(late.periodKey)), { ...ids, rowId, periodKey: late.periodKey })}
            {button(copy.keepIn, { ...ids, rowId, periodKey: period.key })}
          </div>
        ))}
        {period.assignedRowIds?.map(rowId => (
          <div key={rowId} className="flex flex-wrap items-center gap-2">
            <Note size="caption">{format.period(period.key)} · {copy.chosen}</Note>
            {button(copy.undoAssign, { ...ids, rowId, periodKey: '' })}
          </div>
        ))}
      </div>
    )
  })

  const marksList = (card: CardDefinition, marks: Mark[]) => marks.length === 0 ? null : (
    <div className="mt-2">
      <p className="text-caption text-ink-2">{copy.marksTitle}</p>
      <ul className="divide-y divide-line-subtle">
        {marks.map(mark => (
          <li key={mark.id} className="flex flex-wrap items-center justify-between gap-2 py-1 text-body">
            <span className="min-w-0 break-words">
              {[format.day(mark.date), copy.kinds[mark.kind],
                mark.amountMinor === undefined ? null : format.money(mark.amountMinor, card.currency), mark.note]
                .filter(Boolean).join(' · ')}
            </span>
            {fingerprint === null ? null : (
              <form action={saveCardMarkAction} className="inline-block">
                {hidden({ intent: 'unmark', markId: mark.id })}
                <ConfirmSubmitButton question={copy.removeQuestion} tone="danger">{copy.remove}</ConfirmSubmitButton>
              </form>
            )}
          </li>
        ))}
      </ul>
    </div>
  )

  const recordForm = (card: CardDefinition, item: BenefitUse) => {
    if (fingerprint === null) return null
    const { benefit, current } = item
    const kinds: Mark['kind'][] = [
      ...(benefit.type === 'award' ? ['received' as const] : []),
      ...(benefit.type !== 'status' ? ['used' as const] : []),
      ...(benefit.enrolment || benefit.type === 'status' ? ['enrolled' as const] : []),
    ]
    const left = benefit.type === 'credit' && current
      ? Math.max(0, benefit.amountMinor - current.detectedMinor - current.markedMinor) : 0
    return (
      <Disclosure summary={copy.record} spacing="mt-2">
        <form action={saveCardMarkAction} className="mt-2 space-y-3">
          {hidden({ intent: 'mark', cardId: card.id, benefitId: benefit.id })}
          <Columns columns="sm-2" gap={3}>
            <LabeledControl label={copy.kind}>
              <Select name="kind" defaultValue={kinds[0]}>
                {kinds.map(kind => <option key={kind} value={kind}>{copy.kinds[kind]}</option>)}
              </Select>
            </LabeledControl>
            <LabeledControl label={copy.date}>
              <Input type="date" name="date" defaultValue={today} max={today} required />
            </LabeledControl>
            {benefit.type === 'credit' ? (
              <>
                <LabeledControl label={copy.period}>
                  <Select name="periodKey" defaultValue={current?.key ?? ''}>
                    {item.periods.map(period => <option key={period.key} value={period.key}>{format.period(period.key) || period.key}</option>)}
                  </Select>
                </LabeledControl>
                <LabeledControl label={copy.amount}>
                  <Input type="text" inputMode="decimal" name="amount"
                    defaultValue={left ? String(card.currency === 'USD' ? left / 100 : left) : ''} />
                </LabeledControl>
              </>
            ) : null}
            <LabeledControl label={copy.note}>
              <Input type="text" name="note" maxLength={200} />
            </LabeledControl>
          </Columns>
          {benefit.type === 'credit' && current && current.detectedMinor > 0 ? (
            <LabeledControl layout="checkbox" label={copy.sameAsDetected}>
              <Checkbox name="sameAsDetected" value="yes" />
            </LabeledControl>
          ) : null}
          <SubmitButton>{copy.save}</SubmitButton>
        </form>
      </Disclosure>
    )
  }

  return (
    <div className="space-y-4">
      {model.queueUnread ? <Callout tone="warning" role="status">{copy.queueUnread}</Callout> : null}
      <Card id="cards-todo" title={copy.todoTitle}>
        {use.todos.length
          ? <ul className="divide-y divide-line-subtle">{use.todos.map(todoLine)}</ul>
          : <EmptyState ok>{copy.allClear}</EmptyState>}
      </Card>

      {use.cards.map(({ card, benefits }) => (
        <Card key={card.id} id={`card-${card.id}`} title={card.name[language]}>
          <Note size="caption" spacing="below-3">
            {[feeLine(card), card.useFor?.[language]].filter(Boolean).join(' · ')}
          </Note>
          <div className="divide-y divide-line-subtle">
            {benefits.map(item => {
              const { benefit } = item
              const marks = status.marks.filter(mark => mark.cardId === card.id && mark.benefitId === benefit.id)
              return (
                <section key={benefit.id} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <SectionHeading level={3} size="sub">{benefit.name[language]}</SectionHeading>
                    {benefit.source.state === 'unconfirmed' ? <Badge tone="warning">{copy.unconfirmedTerm}</Badge> : null}
                    <TextLink href={benefit.source.url}>{copy.terms}</TextLink>
                  </div>
                  {benefit.source.checkedOn < addDays(today, -STALE_TERMS_DAYS)
                    ? <Note size="caption">{copy.checked(format.day(benefit.source.checkedOn))}</Note> : null}
                  {creditStatus(card, item)}
                  {item.arrives && !marks.some(mark => mark.kind === 'received' && mark.date >= card.fee.nextOn!)
                    ? <Note size="caption">{copy.arrives(format.day(item.arrives.from), format.day(item.arrives.to))}</Note> : null}
                  {item.receivedOn ? (
                    <Note size="caption">
                      {[copy.received(format.day(item.receivedOn)), item.expiresOn ? copy.expiresOn(format.day(item.expiresOn)) : null].filter(Boolean).join(' · ')}
                    </Note>
                  ) : null}
                  {item.enrolled === null ? null : (
                    <Note size="caption">
                      {benefit.enrolment === 'yearly' ? (item.enrolled ? copy.optedIn : copy.notOptedIn) : item.enrolled ? copy.enrolled : copy.notEnrolled}
                    </Note>
                  )}
                  {periodNotes(card, item)}
                  {marksList(card, marks)}
                  {recordForm(card, item)}
                </section>
              )
            })}
          </div>
        </Card>
      ))}
    </div>
  )
}
