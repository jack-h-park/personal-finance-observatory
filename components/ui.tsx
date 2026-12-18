// The primitives live in four modules; this file re-exports them so every
// page keeps importing from '@/components/ui'.
//   card.tsx      Card, MetricHeroCard, HeroFigure, EmptyState, HeroAside, Panel, Callout
//   metric.tsx    MetricField, Signed, Label, LabeledValue, MetaRow, MetaItem, Note, SectionHeading
//   table.tsx     Table, Thead, Th, Tbody, Tr, Td, EmptyCell
//   controls.tsx  Button, IconButton, SegmentedControl, TextLink, Badge
// plus FormError, the form error alert in FormNotice.tsx,
// Disclosure, the shared <details>, in Disclosure.tsx, and Swatch and
// LegendItem, the legend colour dot, in Swatch.tsx. The form controls in
// form.tsx are imported from their own file: form.tsx imports Label from here.
export { Callout, Card, EmptyState, HeroAside, HeroFigure, MetricHeroCard, Panel } from './card'
export { Badge, Button, IconButton, SegmentedControl, TextLink } from './controls'
export { Disclosure } from '@/components/Disclosure'
export type { DisclosureVariant } from '@/components/Disclosure'
export { FormError } from '@/components/FormNotice'
export { HelpPopover } from '@/components/HelpPopover'
export { Label, LabeledValue, MetaItem, MetaRow, MetricField, Note, SectionHeading, Signed } from './metric'
export { EmptyCell, Table, Tbody, Td, Th, Thead, Tr } from './table'
export type { TableDensity } from './table'
export { LegendItem, Swatch } from '@/components/Swatch'

// Tone is owned by lib/tone.ts. Re-exported here because the pages and
// components that import it from this module keep compiling unchanged.
export type { Tone } from '@/lib/tone'

// marketTone now lives in lib/tone.ts with the rest of the meaning→tone rules.
// Re-exported here because eleven files import it from this module.
export { marketTone } from '@/lib/tone'
