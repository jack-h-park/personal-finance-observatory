/**
 * Colour contrast arithmetic over the app's theme tokens.
 *
 * Reads custom properties out of CSS text, resolves the colour syntax the app
 * uses (hex, rgb()/rgba(), var() chains, color-mix in srgb, Tailwind's
 * `themeColor` alpha), composites layers the way a browser paints them, and
 * measures WCAG 2.x contrast. Pure: no Node imports, so a page can reuse it.
 *
 * Anything it does not understand throws, naming the token it was resolving,
 * so a new syntax in a token file fails a check loudly instead of passing.
 */

/** A colour with 0–255 channels and a 0–1 alpha. */
export type Rgba = { r: number; g: number; b: number; a: number }

export type ThemeVars = Record<string, string>

const OPAQUE_EPSILON = 1e-6
const MAX_VAR_DEPTH = 20

const TRANSPARENT: Rgba = { r: 0, g: 0, b: 0, a: 0 }

function clamp(value: number, low: number, high: number) {
  return Math.min(high, Math.max(low, value))
}

function parseAlpha(text: string): number {
  const value = text.endsWith('%') ? Number(text.slice(0, -1)) / 100 : Number(text)
  if (!Number.isFinite(value)) throw new Error(`unsupported colour alpha: ${text}`)
  return clamp(value, 0, 1)
}

function parseChannel(text: string): number {
  const value = Number(text)
  if (!Number.isFinite(value)) throw new Error(`unsupported colour channel: ${text}`)
  return clamp(value, 0, 255)
}

/**
 * Parse one literal colour: `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()`/`rgba()`
 * in comma or space syntax, or `transparent`. Anything else throws.
 */
export function parseColor(text: string): Rgba {
  const value = text.trim().toLowerCase()
  if (value === 'transparent') return { ...TRANSPARENT }
  const hex = value.match(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/)
  if (hex) {
    let digits = hex[1]
    if (digits.length === 3) digits = digits.split('').map((d) => d + d).join('')
    const channel = (i: number) => parseInt(digits.slice(i, i + 2), 16)
    return { r: channel(0), g: channel(2), b: channel(4), a: digits.length === 8 ? channel(6) / 255 : 1 }
  }
  const fn = value.match(/^rgba?\(\s*([^()]*)\)$/)
  if (fn) {
    const inner = fn[1].trim()
    let parts: string[]
    let alpha: string | undefined
    if (inner.includes(',')) {
      parts = inner.split(',').map((p) => p.trim())
      if (parts.length === 4) alpha = parts.pop()
    } else {
      const [channels, slashAlpha] = inner.split('/').map((p) => p.trim())
      parts = channels.split(/\s+/)
      alpha = slashAlpha
    }
    if (parts.length === 3) {
      return {
        r: parseChannel(parts[0]),
        g: parseChannel(parts[1]),
        b: parseChannel(parts[2]),
        a: alpha === undefined ? 1 : parseAlpha(alpha),
      }
    }
  }
  throw new Error(`unsupported colour: ${text.trim()}`)
}

// --- Reading custom properties --------------------------------------------

type Block = { prelude: string; body: string }

function stripComments(css: string) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

/** The blocks at the top level of `css`, each with its prelude and its body text. */
function topLevelBlocks(css: string): Block[] {
  const blocks: Block[] = []
  let depth = 0
  let preludeStart = 0
  let bodyStart = 0
  let prelude = ''
  for (let i = 0; i < css.length; i++) {
    const ch = css[i]
    if (ch === '{') {
      if (depth === 0) {
        prelude = css.slice(preludeStart, i).trim()
        bodyStart = i + 1
      }
      depth++
    } else if (ch === '}') {
      depth--
      if (depth < 0) throw new Error('unbalanced braces in CSS')
      if (depth === 0) {
        blocks.push({ prelude, body: css.slice(bodyStart, i) })
        preludeStart = i + 1
      }
    } else if (ch === ';' && depth === 0) {
      // A statement at the top level (`@import …;`, `@tailwind base;`).
      preludeStart = i + 1
    }
  }
  if (depth !== 0) throw new Error('unbalanced braces in CSS')
  return blocks
}

function selectorList(prelude: string): string[] {
  return prelude.split(',').map((s) => s.replace(/\s+/g, '').replace(/'/g, '"'))
}

function customDeclarations(body: string): ThemeVars {
  const out: ThemeVars = {}
  for (const raw of body.split(';')) {
    const match = raw.match(/^\s*(--[\w-]+)\s*:([\s\S]*)$/)
    if (match) out[match[1]] = match[2].replace(/\s+/g, ' ').trim()
  }
  return out
}

/**
 * The raw custom-property declarations of one CSS file, by theme:
 * top-level `:root` blocks are `light`, blocks whose selector list includes
 * `:root[data-theme="dark"]` are `dark`, and `:root:not([data-theme="light"])`
 * blocks inside `@media (prefers-color-scheme: dark)` are `systemDark`.
 */
export function readCustomProperties(css: string): { light: ThemeVars; dark: ThemeVars; systemDark: ThemeVars } {
  const light: ThemeVars = {}
  const dark: ThemeVars = {}
  const systemDark: ThemeVars = {}
  for (const block of topLevelBlocks(stripComments(css))) {
    if (block.prelude.startsWith('@media')) {
      if (!/prefers-color-scheme\s*:\s*dark/.test(block.prelude)) continue
      for (const inner of topLevelBlocks(block.body)) {
        if (selectorList(inner.prelude).includes(':root:not([data-theme="light"])')) {
          Object.assign(systemDark, customDeclarations(inner.body))
        }
      }
      continue
    }
    const selectors = selectorList(block.prelude)
    if (selectors.includes(':root')) Object.assign(light, customDeclarations(block.body))
    if (selectors.includes(':root[data-theme="dark"]')) Object.assign(dark, customDeclarations(block.body))
  }
  return { light, dark, systemDark }
}

/**
 * Merge CSS files in load order (a later file wins). Each dark theme starts
 * from the merged light values and overlays its own declarations, because the
 * dark blocks only override.
 */
export function themeVariables(cssTextsInLoadOrder: string[]): { light: ThemeVars; dark: ThemeVars; systemDark: ThemeVars } {
  const light: ThemeVars = {}
  const dark: ThemeVars = {}
  const systemDark: ThemeVars = {}
  for (const css of cssTextsInLoadOrder) {
    const props = readCustomProperties(css)
    Object.assign(light, props.light)
    Object.assign(dark, props.dark)
    Object.assign(systemDark, props.systemDark)
  }
  return { light, dark: { ...light, ...dark }, systemDark: { ...light, ...systemDark } }
}

// --- Resolving expressions -------------------------------------------------

/** Split on `separator` where it sits outside every parenthesis. */
function splitTopLevel(text: string, separator: RegExp): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '(') depth++
    else if (ch === ')') depth--
    else if (depth === 0 && separator.test(ch)) {
      parts.push(text.slice(start, i))
      start = i + 1
    }
  }
  parts.push(text.slice(start))
  return parts.map((p) => p.trim()).filter((p) => p !== '')
}

/** A color-mix percentage: `NN%` or `calc(<n> * 100%)`; returns 0–100. */
function parsePercentage(text: string): number | null {
  const plain = text.match(/^(-?[\d.]+)%$/)
  if (plain) return Number(plain[1])
  const calc = text.match(/^calc\(\s*(-?[\d.]+)\s*\*\s*100%\s*\)$/)
  if (calc) return Number(calc[1]) * 100
  return null
}

function mixComponent(text: string): { colour: string; percent: number | null } {
  const tokens = splitTopLevel(text, /\s/)
  if (tokens.length >= 2) {
    const percent = parsePercentage(tokens[tokens.length - 1])
    if (percent !== null) return { colour: tokens.slice(0, -1).join(' '), percent }
  }
  return { colour: text, percent: null }
}

/** CSS color-mix in srgb: premultiplied, with the percentage normalisation rules. */
function colorMix(a: Rgba, pa: number | null, b: Rgba, pb: number | null): Rgba {
  let p1 = pa
  let p2 = pb
  if (p1 === null && p2 === null) [p1, p2] = [50, 50]
  else if (p1 === null) p1 = 100 - (p2 as number)
  else if (p2 === null) p2 = 100 - p1
  const sum = (p1 as number) + (p2 as number)
  if (!(sum > 0)) throw new Error('color-mix percentages sum to zero')
  const w1 = (p1 as number) / sum
  const w2 = (p2 as number) / sum
  const alphaScale = sum < 100 ? sum / 100 : 1
  const alpha = a.a * w1 + b.a * w2
  const channel = (k: 'r' | 'g' | 'b') => (alpha === 0 ? 0 : (a[k] * a.a * w1 + b[k] * b.a * w2) / alpha)
  return { r: channel('r'), g: channel('g'), b: channel('b'), a: alpha * alphaScale }
}

function resolveInner(expr: string, vars: ThemeVars, depth: number, path: string[]): Rgba {
  const text = expr.trim()
  const where = () => (path.length ? ` (resolving ${path.join(' -> ')})` : '')
  if (depth >= MAX_VAR_DEPTH) throw new Error(`var() cycle${where()}`)

  const varCall = text.match(/^var\(\s*(--[\w-]+)\s*(?:,([\s\S]*))?\)$/)
  if (varCall) {
    const [, name, fallback] = varCall
    const value = vars[name]
    if (value !== undefined) return resolveInner(value, vars, depth + 1, [...path, name])
    if (fallback !== undefined) return resolveInner(fallback, vars, depth + 1, path)
    throw new Error(`undefined token ${name}${where()}`)
  }

  const mix = text.match(/^color-mix\(([\s\S]*)\)$/)
  if (mix) {
    const args = splitTopLevel(mix[1], /,/)
    if (args.length !== 3 || args[0].replace(/\s+/g, ' ') !== 'in srgb') {
      throw new Error(`unsupported color-mix: ${text}${where()}`)
    }
    const first = mixComponent(args[1])
    const second = mixComponent(args[2])
    return colorMix(
      resolveInner(first.colour, vars, depth + 1, path),
      first.percent,
      resolveInner(second.colour, vars, depth + 1, path),
      second.percent
    )
  }

  try {
    return parseColor(text)
  } catch (error) {
    throw new Error(`${(error as Error).message}${where()}`)
  }
}

/**
 * Resolve a colour expression against one theme's variables: literals,
 * `var(--x)` and `var(--x, fallback)` chains, and `color-mix(in srgb, …)` with
 * `NN%` or `calc(<n> * 100%)` percentages. Anything else throws.
 */
export function resolveColor(expr: string, vars: ThemeVars, depth = 0): Rgba {
  return resolveInner(expr, vars, depth, [])
}

// --- Compositing -----------------------------------------------------------

/** Source-over: `top` painted on `bottom`. */
export function over(top: Rgba, bottom: Rgba): Rgba {
  const a = top.a + bottom.a * (1 - top.a)
  if (a === 0) return { ...TRANSPARENT }
  const channel = (k: 'r' | 'g' | 'b') => (top[k] * top.a + bottom[k] * bottom.a * (1 - top.a)) / a
  return { r: channel('r'), g: channel('g'), b: channel('b'), a }
}

/** Composite a bottom-to-top list; the first entry is the backdrop and must be opaque. */
export function flatten(layers: Rgba[]): Rgba {
  if (layers.length === 0 || !isOpaque(layers[0])) throw new Error('flatten needs an opaque backdrop first')
  return layers.slice(1).reduce((below, layer) => over(layer, below), layers[0])
}

/** What CSS `opacity: alpha` does to `element` painted on `backdrop`. */
export function fade(element: Rgba, alpha: number, backdrop: Rgba): Rgba {
  return over({ ...element, a: element.a * alpha }, backdrop)
}

export function isOpaque(colour: Rgba) {
  return Math.abs(colour.a - 1) < OPAQUE_EPSILON
}

// --- Contrast --------------------------------------------------------------

/** WCAG 2.x relative luminance, with the 0.03928 sRGB threshold axe uses. */
export function relativeLuminance(rgb: Rgba): number {
  const linear = (channel: number) => {
    const c = channel / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(rgb.r) + 0.7152 * linear(rgb.g) + 0.0722 * linear(rgb.b)
}

/** WCAG contrast ratio between two opaque colours (1–21). */
export function contrastRatio(a: Rgba, b: Rgba): number {
  if (!isOpaque(a) || !isOpaque(b)) throw new Error('contrastRatio needs opaque colours; composite first')
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

// --- Tailwind classes ------------------------------------------------------

/** The colour names `tailwind.config.ts` binds through `themeColor('--x')`. */
export function tailwindColorVars(configSource: string): Record<string, string> {
  const map: Record<string, string> = {}
  for (const match of configSource.matchAll(/['"]?([\w-]+)['"]?\s*:\s*themeColor\('(--[\w-]+)'\)/g)) {
    map[match[1]] = match[2]
  }
  if (Object.keys(map).length === 0) throw new Error('no themeColor() colours found in the Tailwind config')
  return map
}

/** A `bg-`, `text-`, `border-` or `ring-` colour class, with its `/NN` alpha. */
export function classColor(cls: string, map: Record<string, string>): { variable: string; alpha: number } {
  const match = cls.match(/^(?:bg|text|border|ring)-([\w-]+)(?:\/(\d+))?$/)
  if (!match) throw new Error(`not a colour class: ${cls}`)
  const variable = map[match[1]]
  if (!variable) throw new Error(`unknown colour name in ${cls}`)
  return { variable, alpha: match[2] === undefined ? 1 : Number(match[2]) / 100 }
}

/**
 * Resolve a Tailwind colour class or a CSS colour expression. A class goes
 * through the same color-mix Tailwind emits for it, so `bg-info/10` is
 * `--accent-info` at alpha 0.10.
 */
export function resolvePaint(paint: string, vars: ThemeVars, map: Record<string, string>): Rgba {
  if (/^(?:bg|text|border|ring)-/.test(paint)) {
    const { variable, alpha } = classColor(paint, map)
    return resolveColor(`color-mix(in srgb, var(${variable}) calc(${alpha} * 100%), transparent)`, vars)
  }
  return resolveColor(paint, vars)
}
