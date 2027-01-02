import { notFound } from 'next/navigation'
import { PageHeader } from '@/components/PageHeader'
import { PageTabs } from '@/components/PageTabs'
import { CardsView } from '@/components/cards/CardsView'
import { Callout, EmptyState, FormError } from '@/components/ui'
import { portfolioToday } from '@/lib/adapters/portfolio-db'
import { loadSpendingPilot } from '@/lib/adapters/spending-view'
import { buildCardUse, type CardStatus } from '@/lib/domain/card-use'
import { getLanguage } from '@/lib/i18n-server'
import { routeMetadata } from '@/lib/page-names'
import { CARD_CHECK_COMMAND, readCardFile, readStatusFile } from '@/lib/spending/card-files'
import { readCardInputs } from '@/lib/spending/card-inputs'
import { getPageCopy } from '@/lib/ui-copy'

export const dynamic = 'force-dynamic'
export const generateMetadata = routeMetadata('/spending/cards')

type Params = { saved?: string; error?: string; code?: string }

const EMPTY_STATUS: CardStatus = { version: 1, marks: [], assignments: {} }

export default async function SpendingCardsPage({ searchParams }: { searchParams: Promise<Params> }) {
  if (loadSpendingPilot().status === 'disabled') notFound()
  const language = await getLanguage()
  const spendingCopy = getPageCopy('spending', language)
  const copy = getPageCopy('spendingCards', language)
  const params = await searchParams
  const header = (
    <>
      <PageHeader
        route="/spending/cards" language={language}
        title={spendingCopy.title}
        subtitle={spendingCopy.subtitle}
        status={params.saved ? { severity: 'ok', label: copy.saved } : undefined}
        autoRefresh={false}
      />
      <PageTabs page="/spending" current="/spending/cards" language={language} />
      <p className="mb-4 text-role-ui text-ink-2">{spendingCopy.viewDescriptions.cards}</p>
    </>
  )

  const cards = readCardFile()
  if (cards.status === 'missing') return <>{header}<EmptyState hint={copy.noFileHint}>{copy.noFile}</EmptyState></>
  if (cards.status === 'invalid') return <>{header}<Callout tone="danger" role="alert">{copy.invalidFile} <code className="font-mono">{CARD_CHECK_COMMAND}</code></Callout></>

  const status = readStatusFile()
  const inputs = readCardInputs()
  const today = portfolioToday()
  const value = status.status === 'ok' ? status.value : EMPTY_STATUS
  const use = buildCardUse({ file: cards.file, status: value, snapshot: inputs.snapshot, queued: inputs.queued, received: inputs.received, today })
  const message = params.code && Object.prototype.hasOwnProperty.call(copy.errors, params.code)
    ? copy.errors[params.code as keyof typeof copy.errors] : undefined

  return (
    <>
      {header}
      {params.error && message ? <FormError title={copy.errorsTitle} messages={[message]} /> : null}
      <div className="space-y-4">
        {inputs.snapshot ? null : <Callout tone="danger" role="alert">{copy.unavailable}</Callout>}
        {status.status === 'invalid' ? <Callout tone="warning" role="status">{copy.invalidStatus}</Callout> : null}
        <CardsView language={language} model={{ use, status: value, today, fingerprint: status.status === 'ok' ? status.fingerprint : null,
          queueUnread: inputs.queueUnread }} />
      </div>
    </>
  )
}
