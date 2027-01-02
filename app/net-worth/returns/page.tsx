import { InvestmentReturns } from '@/components/InvestmentReturns'
import { PageHeader } from '@/components/PageHeader'
import { PageTabs } from '@/components/PageTabs'
import { Card, EmptyState } from '@/components/ui'
import { dbAvailable, getInvestmentReturnInput, portfolioToday } from '@/lib/adapters/portfolio-db'
import { createMoneyFormatter } from '@/lib/currency'
import { getCurrencyPreferences } from '@/lib/currency-server'
import { fmtDate } from '@/lib/format'
import { getLanguage } from '@/lib/i18n-server'
import { buildReturnsTable, type Period } from '@/lib/investment-returns'
import { routeMetadata } from '@/lib/page-names'
import { getPensionConfirmations } from '@/lib/pension-confirmations'
import { getPageCopy } from '@/lib/ui-copy'

export const dynamic = 'force-dynamic'
export const generateMetadata = routeMetadata('/net-worth/returns')

const PERIODS: readonly Period[] = ['ytd', '1y', '3y', 'all']

export default async function ReturnsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams
  const period = PERIODS.find((key) => key === params.period) ?? 'all'
  const language = await getLanguage()
  const copy = getPageCopy('investmentReturns', language)
  const netWorthCopy = getPageCopy('netWorth', language)
  const preferences = await getCurrencyPreferences()
  const money = createMoneyFormatter(preferences)
  const today = portfolioToday()
  const found = dbAvailable() ? getInvestmentReturnInput(period, today, getPensionConfirmations(), preferences.usdKrwRate) : null

  return (
    <>
      <PageHeader
        route="/net-worth/returns" language={language}
        title={netWorthCopy.title}
        emphasis={netWorthCopy.emphasis}
        subtitle={copy.subtitle(fmtDate(found?.input.asOf, language))}
      />
      <PageTabs page="/net-worth" current="/net-worth/returns" language={language} />

      {found ? (
        <InvestmentReturns
          table={buildReturnsTable(found.input, period, today)}
          period={period}
          earliest={found.earliest}
          language={language}
          money={(krw) => money(krw, 'KRW')}
        />
      ) : (
        <Card spacing="below">
          <EmptyState>{copy.empty}</EmptyState>
        </Card>
      )}
    </>
  )
}
