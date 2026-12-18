import { EstimateSegments } from '@/components/EstimateSegments'
import { PageHeader } from '@/components/PageHeader'
import { PageTabs } from '@/components/PageTabs'
import { SectionHeading } from '@/components/ui'
import { InvestmentTaxReserve } from '@/components/InvestmentTaxReserve'
import { getLanguage } from '@/lib/i18n-server'
import { routeMetadata, routeSection } from '@/lib/page-names'
import { taxPlanning } from '@/lib/ui-copy/pages/taxPlanning'
import { investmentTaxReserve } from '@/lib/ui-copy/pages/investmentTaxReserve'

export const generateMetadata = routeMetadata('/tax-planning/reserve')

export default async function TaxReservePage() {
  const language = await getLanguage()
  const copy = investmentTaxReserve[language]
  return <>
    <PageHeader
      eyebrow={routeSection('/tax-planning/reserve', language)}
      title={taxPlanning[language].page.title}
      emphasis={taxPlanning[language].page.emphasis}
      subtitle={copy.subtitle}
      autoRefresh={false}
    />
    <PageTabs page="/tax-planning" current="/tax-planning/reserve" language={language} />
    <EstimateSegments current="us" language={language} />
    <SectionHeading spacing="mb-2">{copy.title}</SectionHeading>
    <InvestmentTaxReserve language={language} enableWorksheet />
  </>
}
