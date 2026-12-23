'use client'

import { useSearchParams } from 'next/navigation'
import type { MouseEvent, ReactNode } from 'react'
import { Disclosure } from '@/components/Disclosure'
import { CardRow } from '@/components/layout'
import { Badge, Panel } from '@/components/ui'

export type PlanView = {
  kind: string
  /** The page with this plan chosen: followed as a link without JavaScript, and put in the address bar with it. */
  href: string
  /** The card's name line (the plan and its badges), without the "shown below" badge, which follows the choice here. */
  heading: ReactNode
  /** The card's figures under the name line. */
  figures: ReactNode
  /** The verdict for this plan, above the cards. */
  lead: ReactNode
  /** The sales and the sections under them, whose links keep this plan chosen. */
  detail: ReactNode
}

/**
 * The plan cards, switching in place. Every plan is already computed and rendered by the server, so
 * choosing one only shows its parts: no new page, no second run of the planner, and the reader stays
 * where they were on the page. The address bar follows the choice, so a reload, a shared link and
 * the back button land on the same plan.
 */
export function PlanSwitch({ plans, initial, selectedLabel, foldTitle, between }: {
  /** Four plans sit two by two; up to three sit in one row. */
  plans: PlanView[]
  /** The plan the server chose for the address it was asked for. */
  initial: string
  selectedLabel: string
  /** The fold the cards and the comparison sit in: the answer above them comes first. */
  foldTitle: string
  /** What sits between the cards and the sales: notes and the comparison, the same for every plan. */
  between: ReactNode
}) {
  const asked = useSearchParams().get('plan')
  const current = plans.some((plan) => plan.kind === asked) ? asked! : initial

  const choose = (plan: PlanView) => (event: MouseEvent<HTMLElement>) => {
    // A new tab or window is still the link's own job.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    if (plan.kind !== current) window.history.pushState(null, '', plan.href)
  }

  // Only the plan on show carries the section ids, so each id is on the page once.
  return (
    <>
      {plans.map((plan) => (
        <div key={plan.kind} id={plan.kind === current ? 'cash-raise-lead' : undefined} hidden={plan.kind !== current}>
          {plan.lead}
        </div>
      ))}
      <Disclosure variant="card" spacing="mb-5" size="body" tone="ink" summary={foldTitle}>
        <div className="border-t border-line-subtle p-4">
          {/* Choosing a plan loads nothing, so there is nothing to show as loading. */}
          <div data-jhp-loading="off">
            <CardRow columns={plans.length === 4 ? 2 : 3} spacing="none" className="mb-3">
              {plans.map((plan) => (
                <Panel key={plan.kind} as="a" pad="sm" href={plan.href} current={plan.kind === current} onClick={choose(plan)}>
                  <span className="flex flex-wrap items-center gap-1">
                    {plan.heading}
                    {plan.kind === current && <Badge tone="info">{selectedLabel}</Badge>}
                  </span>
                  {plan.figures}
                </Panel>
              ))}
            </CardRow>
          </div>
          {between}
        </div>
      </Disclosure>
      {plans.map((plan) => (
        <div key={plan.kind} id={plan.kind === current ? 'cash-raise-plan-detail' : undefined} hidden={plan.kind !== current}>
          {plan.detail}
        </div>
      ))}
    </>
  )
}
