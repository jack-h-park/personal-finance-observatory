/**
 * A block's distance from its neighbour, shared by `CardRow` and `Card`.
 * Most blocks sit below the header and push the following block away; a few
 * close a page and pull away from what came before instead. Internal: pages
 * pass `spacing="below" | "above" | "none"`, never these classes.
 *
 * Its own module because card.tsx cannot import layout.tsx, which imports the
 * barrel that re-exports card.tsx.
 */
export const BLOCK_SPACING = { below: 'mb-5', above: 'mt-5', none: '' } as const
