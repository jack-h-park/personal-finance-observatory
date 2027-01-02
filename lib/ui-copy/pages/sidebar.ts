import { navSections } from '@/lib/nav'
import { defineCopy } from '@/lib/ui-copy/define'
import { spending, spendingTitles } from '@/lib/ui-copy/pages/spending'
import { childTax } from '@/lib/ui-copy/pages/childTax'
import { taxExtra } from '@/lib/ui-copy/pages/taxExtra'
import { taxHistory } from '@/lib/ui-copy/pages/taxHistory'

export const sidebar = defineCopy({
  en: {
    openMenu: 'Open menu',
    closeMenu: 'Close menu',
    navLabel: 'Main navigation',
    readOnly: 'Local financial records',
    source: 'Generated from local sources',
    currency: 'Currency',
    currencies: { KRW: 'KRW', USD: 'USD' },
    assets: 'Assets',
    assetViews: { stocks: 'Stocks', all: 'All assets' },
    // Supplementary data (deposits, pensions, gold) is gated per item and per
    // tab: Total Assets hides when the database holds none, and so does its
    // Pension tab; the Assets section keeps its other items.
    sections: navSections([
      {
        label: 'Overview',
        items: [
          { href: '/', label: 'Financial Overview' },
          { href: '/daily-briefing', label: "Today's Briefing" },
        ],
      },
      {
        label: 'Assets',
        items: [
          { href: '/holdings', label: 'Holdings' },
          {
            href: '/net-worth',
            label: 'Total Assets',
            supplementary: true,
            tabs: [
              { href: '/net-worth', label: 'Trend' },
              { href: '/net-worth/pension', label: 'Pension', supplementary: true },
              { href: '/net-worth/sources', label: 'Sources', supplementary: true },
              { href: '/net-worth/returns', label: 'Returns', supplementary: true },
            ],
          },
          { href: '/review', label: 'Portfolio Review' },
          { href: '/rebalance', label: 'Rebalancing' },
        ],
      },
      {
        label: 'Cash Flow',
        items: [
          {
            href: '/cash-flow',
            label: 'Cash Flow',
            tabs: [
              { href: '/cash-flow', label: 'Summary' },
              { href: '/cash-flow/inflow', label: 'Inflow' },
              { href: '/cash-flow/dividends-interest', label: 'Dividends & Interest' },
            ],
          },
          {
            href: '/spending',
            label: spendingTitles.en,
            localPilot: true,
            tabs: [
              { href: '/spending', label: spending.en.views.summary },
              { href: '/spending/budget', label: spending.en.views.budget },
              { href: '/spending/cards', label: spending.en.views.cards },
              { href: '/spending/transactions', label: spending.en.views.transactions },
              { href: '/spending/review', label: spending.en.views.review },
            ],
          },
          {
            href: '/housing',
            label: 'Housing',
            tabs: [
              { href: '/housing', label: 'Affordable rent' },
              { href: '/housing/compare', label: 'Jeonse vs monthly rent' },
            ],
          },
          { href: '/transactions', label: 'Investment Transactions' },
          { href: '/fx', label: 'FX Exchange & Gain' },
          { href: '/crypto-premium', label: 'Korea Premium' },
        ],
      },
      {
        label: 'Taxes',
        items: [
          {
            href: '/taxes',
            label: 'Tax Records',
            tabs: [
              { href: '/taxes', label: taxHistory.en.yearView },
              { href: '/taxes/history', label: taxHistory.en.cashView },
              { href: '/taxes/children', label: childTax.en.tab, supplementary: true },
              { href: '/taxes/extra', label: taxExtra.en.tab },
            ],
          },
          { href: '/tax-years', label: 'Tax by Year' },
          {
            href: '/tax-planning',
            label: 'Tax Planning',
            tabs: [
              { href: '/tax-planning', label: 'Sell plan' },
              { href: '/tax-planning/cash-raise', label: 'Cash raise' },
              { href: '/tax-planning/reserve', label: '2027 estimate' },
              { href: '/tax-planning/annual', label: 'Annual hypothetical estimate' },
            ],
          },
          {
            href: '/lots',
            label: 'Tax Lots',
            tabs: [
              { href: '/lots', label: 'Holding' },
              { href: '/realized', label: 'Realized' },
            ],
          },
          { href: '/fbar', label: 'FBAR / Form 8938' },
        ],
      },
      {
        label: 'Data',
        items: [
          {
            href: '/data-ops',
            label: 'Action Center',
            tabs: [
              { href: '/data-ops', label: 'To do' },
              { href: '/data-ops/reconciliation', label: 'Reconciliation' },
              { href: '/data-ops/coverage', label: 'Coverage' },
              { href: '/data-ops/mappings', label: 'Mappings' },
            ],
          },
          {
            href: '/accounts',
            label: 'Accounts & Sources',
            tabs: [
              { href: '/accounts', label: 'Accounts & Coverage' },
              { href: '/accounts/connections', label: 'Connections' },
              { href: '/accounts/sources', label: 'Source & Retention' },
              { href: '/accounts/spending-intake', label: 'Spending intake', localPilot: true },
            ],
          },
          { href: '/health', label: 'System Health' },
        ],
      },
      {
        label: 'Settings',
        pinned: true,
        items: [
          {
            href: '/tax-settings',
            label: 'Settings',
            tabs: [
              { href: '/tax-settings', label: 'Tax' },
              { href: '/rebalance/settings', label: 'Rebalancing' },
              { href: '/net-worth/settings', label: 'Total Assets' },
              { href: '/housing/settings', label: 'Housing' },
            ],
          },
        ],
      },
    ]),
  },
  ko: {
    openMenu: '메뉴 열기',
    closeMenu: '메뉴 닫기',
    navLabel: '주요 메뉴',
    readOnly: '로컬 재무 기록',
    source: '로컬 원본에서 생성됨',
    currency: '화폐',
    currencies: { KRW: '원화', USD: '달러' },
    assets: '자산',
    assetViews: { stocks: '주식', all: '전체 자산' },
    sections: navSections([
      {
        label: '개요',
        items: [
          { href: '/', label: '재무 개요' },
          { href: '/daily-briefing', label: '오늘의 브리핑' },
        ],
      },
      {
        label: '자산',
        items: [
          { href: '/holdings', label: '보유종목' },
          {
            href: '/net-worth',
            label: '총자산',
            supplementary: true,
            tabs: [
              { href: '/net-worth', label: '추이' },
              { href: '/net-worth/pension', label: '연금', supplementary: true },
              { href: '/net-worth/sources', label: '자산 출처', supplementary: true },
              { href: '/net-worth/returns', label: '수익', supplementary: true },
            ],
          },
          { href: '/review', label: '포트폴리오 검토' },
          { href: '/rebalance', label: '리밸런싱' },
        ],
      },
      {
        label: '현금 흐름',
        items: [
          {
            href: '/cash-flow',
            label: '현금 흐름',
            tabs: [
              { href: '/cash-flow', label: '요약' },
              { href: '/cash-flow/inflow', label: '유입' },
              { href: '/cash-flow/dividends-interest', label: '배당·이자' },
            ],
          },
          {
            href: '/spending',
            label: spendingTitles.ko,
            localPilot: true,
            tabs: [
              { href: '/spending', label: spending.ko.views.summary },
              { href: '/spending/budget', label: spending.ko.views.budget },
              { href: '/spending/cards', label: spending.ko.views.cards },
              { href: '/spending/transactions', label: spending.ko.views.transactions },
              { href: '/spending/review', label: spending.ko.views.review },
            ],
          },
          {
            href: '/housing',
            label: '주거',
            tabs: [
              { href: '/housing', label: '적정 월세' },
              { href: '/housing/compare', label: '전세·월세 비교' },
            ],
          },
          { href: '/transactions', label: '투자 거래 내역' },
          { href: '/fx', label: '환전 · 환차익' },
          { href: '/crypto-premium', label: '코리아 프리미엄' },
        ],
      },
      {
        label: '세금',
        items: [
          {
            href: '/taxes',
            label: '세금 기록',
            tabs: [
              { href: '/taxes', label: taxHistory.ko.yearView },
              { href: '/taxes/history', label: taxHistory.ko.cashView },
              { href: '/taxes/children', label: childTax.ko.tab, supplementary: true },
              { href: '/taxes/extra', label: taxExtra.ko.tab },
            ],
          },
          { href: '/tax-years', label: '연도별 세금' },
          {
            href: '/tax-planning',
            label: '세금 계획',
            tabs: [
              { href: '/tax-planning', label: '매도 계획' },
              { href: '/tax-planning/cash-raise', label: '현금 마련' },
              { href: '/tax-planning/reserve', label: '2027년 추산' },
              { href: '/tax-planning/annual', label: '연간 가상 추산' },
            ],
          },
          {
            href: '/lots',
            label: '세금 단위',
            tabs: [
              { href: '/lots', label: '보유 중' },
              { href: '/realized', label: '실현' },
            ],
          },
          { href: '/fbar', label: '해외 계좌 신고 (FBAR)' },
        ],
      },
      {
        label: '데이터',
        items: [
          {
            href: '/data-ops',
            label: '조치 센터',
            tabs: [
              { href: '/data-ops', label: '할 일' },
              { href: '/data-ops/reconciliation', label: '정합성' },
              { href: '/data-ops/coverage', label: '자료 범위' },
              { href: '/data-ops/mappings', label: '매핑' },
            ],
          },
          {
            href: '/accounts',
            label: '계좌 · 원본',
            tabs: [
              { href: '/accounts', label: '계좌 · 데이터 범위' },
              { href: '/accounts/connections', label: '연동' },
              { href: '/accounts/sources', label: '원본 · 보존' },
              { href: '/accounts/spending-intake', label: '가계부 수집', localPilot: true },
            ],
          },
          { href: '/health', label: '시스템 상태' },
        ],
      },
      {
        label: '설정',
        pinned: true,
        items: [
          {
            href: '/tax-settings',
            label: '설정',
            tabs: [
              { href: '/tax-settings', label: '세금' },
              { href: '/rebalance/settings', label: '리밸런싱' },
              { href: '/net-worth/settings', label: '총자산' },
              { href: '/housing/settings', label: '주거' },
            ],
          },
        ],
      },
    ]),
  },
})
