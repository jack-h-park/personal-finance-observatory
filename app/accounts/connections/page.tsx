import { LinkSegmentedControl } from '@/components/LinkChips'
import { PageHeader } from '@/components/PageHeader'
import { PageTabs } from '@/components/PageTabs'
import { clsx } from 'clsx'
import { Disclosure, EmptyState, Note, Table, Td, TextLink, Th, Tr } from '@/components/ui'
import { config } from '@/config'
import { readAccountConnectionScope, type ConnectionSource, type ConnectionStatus } from '@/lib/adapters/account-connection-scope'
import { fmtDate } from '@/lib/format'
import { getLanguage } from '@/lib/i18n-server'
import { routeLabel, routeMetadata } from '@/lib/page-names'
import { getPageCopy } from '@/lib/ui-copy'

const HREF = '/accounts/connections'
const COLUMNS = {
  us: ['snaptrade', 'simplefin', 'files'],
  kr: ['other', 'files'],
} as const satisfies Record<string, readonly ConnectionSource[]>

const STATUS_MARK: Record<ConnectionStatus, string> = {
  shadow: '✓',
  pilot: '✓',
  existing: '✓',
  limited: '◐',
  discovered: '◐',
  unreturned: '×',
  unknown: '',
  keep: '',
  required: '!',
}

// Status text colour per cell. Blue for a source that returns the account,
// the warning tone where a file is required, secondary ink otherwise.
const STATUS_TEXT: Record<ConnectionStatus, string> = {
  shadow: 'text-info-text',
  pilot: 'text-info-text',
  existing: 'text-info-text',
  limited: 'text-ink-2',
  discovered: 'text-ink-2',
  unreturned: 'text-ink-2',
  unknown: 'text-ink-2',
  keep: 'text-ink-2',
  required: 'text-warning',
}

// The cell's tint: 7% of the status colour over the card.
const STATUS_FILL: Record<ConnectionStatus, string> = {
  shadow: 'bg-info/[0.07]',
  pilot: 'bg-info/[0.07]',
  existing: 'bg-info/[0.07]',
  limited: '',
  discovered: '',
  unreturned: '',
  unknown: '',
  keep: '',
  required: 'bg-warning/[0.07]',
}

export const generateMetadata = routeMetadata('/accounts/connections')

export default async function DataConnectionsPage({ searchParams }: {
  searchParams: Promise<{ country?: string | string[] }>
}) {
  const language = await getLanguage()
  const { country } = await searchParams
  const market = country === 'kr' ? 'kr' : 'us'
  const copy = getPageCopy('dataConnections', language)
  const accountsCopy = getPageCopy('accounts', language)
  const scope = readAccountConnectionScope(config.finance.stateDir)
  const accounts = scope?.accounts.filter((account) => account.market === market) ?? []
  const columns = COLUMNS[market]

  return (
    <>
      <PageHeader
        route="/accounts/connections" language={language}
        title={accountsCopy.title}
        emphasis={accountsCopy.emphasis}
        subtitle={copy.subtitle}
        autoRefresh={false}
      />
      <PageTabs page="/accounts" current="/accounts/connections" language={language} />
      <div className="mb-5">
        <LinkSegmentedControl label={copy.marketNav} current={market} items={[
          { key: 'us', href: HREF, label: copy.markets.us },
          { key: 'kr', href: `${HREF}?country=kr`, label: copy.markets.kr },
        ]} />
      </div>

      <div className="overflow-hidden rounded-md border border-line bg-card">
        {accounts.length ? (
          <Table className="table-fixed break-keep [overflow-wrap:anywhere]">
            <caption className="sr-only">{copy.comparison[market]}</caption>
            <thead className="bg-sunken">
              <tr className="text-left">
                <Th scope="col" density="grid" className="w-[26%] text-role-meta sm:w-1/4 sm:text-role-ui">{copy.account}</Th>
                {columns.map((source) => (
                  <Th scope="col" density="grid" key={source} className="border-s border-line-subtle text-role-meta sm:text-role-ui">{copy.sources[source]}</Th>
                ))}
              </tr>
            </thead>
            <tbody>
              {accounts.map((account) => (
                <Tr key={account.key} hover={false} className="border-t border-line-subtle">
                  <Th scope="row" density="grid" className="text-role-meta sm:text-body">
                    {account.label[language]}
                    {market === 'us' && account.sources.other && (
                      <span className="block text-role-meta font-normal text-ink-2">
                        {copy.other} · {account.sources.other.detail?.[language] ?? copy.status[account.sources.other.status]}
                      </span>
                    )}
                  </Th>
                  {columns.map((source) => {
                    const entry = account.sources[source]
                    const status = entry?.status ?? 'unknown'
                    const mark = STATUS_MARK[status]
                    return (
                      <Td key={source} density="grid" className={clsx('border-s border-line-subtle', STATUS_FILL[status])}>
                        <span data-coverage={status} className={clsx('inline font-medium text-role-meta sm:inline-flex sm:items-baseline sm:gap-1 sm:text-body sm:leading-normal', STATUS_TEXT[status])}>
                          {mark && <span aria-hidden="true" className="hidden flex-none sm:inline">{mark}</span>}
                          <span>{copy.status[status]}</span>
                        </span>
                        {entry?.detail && <span className="block text-role-meta font-normal text-ink-2">{entry.detail[language]}</span>}
                      </Td>
                    )
                  })}
                </Tr>
              ))}
            </tbody>
          </Table>
        ) : <EmptyState>{copy.empty}</EmptyState>}
        <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 border-t border-line-subtle px-2 py-2 sm:px-4">
          <Note size="caption">{copy.notes[market]}</Note>
          {scope && accounts.length > 0 && <Note size="caption">{copy.reviewed(fmtDate(scope.reviewedOn, language))}</Note>}
        </div>
      </div>

      <Disclosure spacing="mt-3" weight="medium" summary={copy.detail}>
        <p className="mt-2 max-w-[72ch] text-ink-2">{copy.boundary}</p>
      </Disclosure>

      <nav aria-label={copy.related} className="mt-4 flex flex-wrap gap-x-4 gap-y-2">
        {(['/accounts', '/health', '/accounts/sources'] as const).map((href) => (
          <TextLink key={href} href={href}>{routeLabel(href, language)}</TextLink>
        ))}
      </nav>
    </>
  )
}
