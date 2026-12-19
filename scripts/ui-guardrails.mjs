/**
 * Catch the mistake this codebase keeps making: two Tailwind utilities that set
 * the same property, on the same element.
 *
 *   node scripts/ui-guardrails.mjs
 *
 * Tailwind does not resolve that by the order you wrote them. Both classes land
 * in the stylesheet and the one emitted later wins, which has nothing to do
 * with the one you meant. It is silent — types, lint and the build all pass —
 * and it has cost this refactor real work: DataTable asked for `text-[12px]`
 * and rendered 13px on all thirty-five tables, PlanMetric asked for a 10px
 * label and rendered 11px, and the form kit produced two more of the same on
 * its first attempt. Every one was found by comparing screenshots, which only
 * works if someone happens to look.
 *
 * Static, so it needs no server and can gate a pull request.
 *
 * It reads only literal className strings. A className assembled by clsx from
 * variables is out of reach here — that is what the screenshot net is for.
 *
 * Those two checks allow no findings at all. The counted checks further down
 * (CHECKS) cover mistakes the tree already contains: their per-file counts are
 * recorded in scripts/ui-guardrails.baseline.json, and a run fails only when a
 * file has more hits than its recorded count.
 *
 *   node scripts/ui-guardrails.mjs --update-baseline
 *
 * rewrites that file from the current tree.
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOTS = ['app', 'components', 'lib']

/** The project's type scale (tailwind.config.ts), plus Tailwind's own steps. */
const FONT_SIZES = [
  'micro', 'label', 'caption', 'body', 'body-lg', 'title', 'metric', 'hero', 'display',
  'xs', 'sm', 'base', 'lg', 'xl', '2xl', '3xl', '4xl', '5xl', '6xl', '7xl', '8xl', '9xl',
]

/**
 * Each group is one CSS property that two classes could fight over. The regex
 * must match a whole class, so a colour like `text-ink-3` is not mistaken for a
 * font size and `px-2` is not mistaken for `p-2`.
 */
const GROUPS = [
  { name: 'font-size', re: new RegExp(`^(?:text-(?:${FONT_SIZES.join('|')})|text-\\[[^\\]]+px\\])$`) },
  { name: 'padding (all)', re: /^p-(?:\d+(?:\.\d+)?|px|\[[^\]]+\])$/ },
  { name: 'padding-x', re: /^px-(?:\d+(?:\.\d+)?|px|\[[^\]]+\])$/ },
  { name: 'padding-y', re: /^py-(?:\d+(?:\.\d+)?|px|\[[^\]]+\])$/ },
  { name: 'margin (all)', re: /^-?m-(?:\d+(?:\.\d+)?|px|auto|\[[^\]]+\])$/ },
  { name: 'margin-x', re: /^-?mx-(?:\d+(?:\.\d+)?|px|auto|\[[^\]]+\])$/ },
  { name: 'margin-y', re: /^-?my-(?:\d+(?:\.\d+)?|px|auto|\[[^\]]+\])$/ },
  { name: 'margin-top', re: /^-?mt-(?:\d+(?:\.\d+)?|px|auto|\[[^\]]+\])$/ },
  { name: 'margin-bottom', re: /^-?mb-(?:\d+(?:\.\d+)?|px|auto|\[[^\]]+\])$/ },
  { name: 'font-weight', re: /^font-(?:thin|extralight|light|normal|medium|semibold|bold|extrabold|black)$/ },
  { name: 'text-align', re: /^text-(?:left|center|right|justify)$/ },
  { name: 'display', re: /^(?:block|inline-block|inline|flex|inline-flex|grid|inline-grid|hidden)$/ },
]

/**
 * A class only conflicts with another at the same breakpoint and state:
 * `text-caption sm:text-body` is the point of responsive type, and
 * `text-ink-3 hover:text-ink` is a hover rule, not a duplicate.
 */
function variantOf(cls) {
  const at = cls.lastIndexOf(':')
  return at === -1 ? '' : cls.slice(0, at + 1)
}

function bareOf(cls) {
  const at = cls.lastIndexOf(':')
  return at === -1 ? cls : cls.slice(at + 1)
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (/\.tsx?$/.test(entry.name)) out.push(full)
  }
  return out
}

/**
 * The whole check, over one file's source. Exported so tests/ui-guardrails.test.ts
 * can assert it still catches a planted conflict — a guardrail that has quietly
 * stopped working reads exactly like a clean codebase, and this one did: the
 * first version returned zero findings on the whole app because its regex never
 * matched className="…" at all.
 */
export function findConflicts(source, file = '<source>') {
  const findings = []
  // Every single- or double-quoted literal, which covers className="…" and the
  // string arguments clsx is called with. Template literals are skipped: their
  // interpolations are not knowable here.
  for (const match of source.matchAll(/"([^"\n]*)"|'([^'\n]*)'/g)) {
    const value = match[1] ?? match[2]
    if (!value || !/\s/.test(value)) continue
    const classes = value.split(/\s+/).filter(Boolean)
    if (classes.length < 2) continue

    for (const group of GROUPS) {
      const hits = new Map()
      for (const cls of classes) {
        if (!group.re.test(bareOf(cls))) continue
        const key = variantOf(cls)
        if (!hits.has(key)) hits.set(key, [])
        hits.get(key).push(cls)
      }
      for (const [variant, list] of hits) {
        if (list.length < 2) continue
        const line = source.slice(0, match.index).split('\n').length
        findings.push({ file, line, group: group.name, variant: variant || '(no variant)', classes: list })
      }
    }
  }
  return findings
}

/**
 * An opacity modifier on an arbitrary colour held in a CSS variable, such as
 * `bg-[color:var(--accent-danger)]/10`. Tailwind 3 cannot split `var(...)` into
 * channels, so the class generates no CSS at all and the element silently
 * falls back to a transparent background and the default gray border. The
 * named tokens in tailwind.config.ts (`bg-danger/10`) apply the alpha with
 * color-mix and do work.
 */
export function findDeadOpacity(source, file = '<source>') {
  const findings = []
  for (const match of source.matchAll(/[\w:-]*\[color:var\(--[\w-]+\)\]\/(?:\d+|\[[^\]]+\])/g)) {
    const line = source.slice(0, match.index).split('\n').length
    findings.push({ file, line, cls: match[0] })
  }
  return findings
}

/**
 * Blank out comments so the counted checks below do not report prose in a
 * comment as a violation. Every character of a comment becomes a space and
 * every newline is kept, so line numbers still match the file.
 *
 * Rough by design. It tracks single-, double- and backtick-quoted strings so
 * `'https://…'` is not cut at the `//`, but:
 * - a single or double quote is assumed to close by the end of its line, so an
 *   apostrophe in JSX text (`<p>Don't</p>`) cannot swallow the rest of the file;
 * - `${…}` inside a template literal is treated as part of the string;
 * - a regex literal is read as code, so a quote or `//` inside one can confuse it;
 * - `//` in JSX text (a bare URL between tags) is taken for a comment.
 * The baseline absorbs what this gets wrong.
 */
export function stripComments(source) {
  let out = ''
  let state = 'code' // code | single | double | template | block | line
  for (let i = 0; i < source.length; i++) {
    const ch = source[i]
    const next = source[i + 1]
    if (ch === '\n') {
      out += ch
      if (state === 'line' || state === 'single' || state === 'double') state = 'code'
      continue
    }
    switch (state) {
      case 'code':
        if (ch === '/' && next === '/') {
          state = 'line'
          out += ' '
        } else if (ch === '/' && next === '*') {
          state = 'block'
          out += '  '
          i++
        } else {
          if (ch === "'") state = 'single'
          else if (ch === '"') state = 'double'
          else if (ch === '`') state = 'template'
          out += ch
        }
        break
      case 'line':
        out += ' '
        break
      case 'block':
        if (ch === '*' && next === '/') {
          state = 'code'
          out += '  '
          i++
        } else out += ' '
        break
      default:
        // Inside a string: keep everything, honour backslash escapes.
        out += ch
        if (ch === '\\' && next !== undefined && next !== '\n') {
          out += next
          i++
        } else if (
          (state === 'single' && ch === "'") ||
          (state === 'double' && ch === '"') ||
          (state === 'template' && ch === '`')
        ) {
          state = 'code'
        }
    }
  }
  return out
}

function hit(file, line, snippet) {
  return { file, line, snippet: snippet.trim().slice(0, 120) }
}

/** Run `fn(lineText, lineNumber)` over each line of the comment-stripped source. */
function eachLine(source, fn) {
  stripComments(source)
    .split('\n')
    .forEach((text, index) => fn(text, index + 1))
}

/** Single-, double- or backtick-quoted literals that open and close on one line. */
const STRING_LITERAL = /'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\\n]|\\.)*`/g

/**
 * Text between a closing `>` and an opening `<` on one line. The `>` must not
 * be the end of `=>` and the `<` must start a tag (`</…`, `<A…`, `<>`), which
 * keeps most comparisons and generics out.
 */
const JSX_TEXT = /(?<![=-])>([^<>]+)<(?=[/A-Za-z>])/g

/** Two or more Latin words of two or more letters each: prose, not a token. */
function hasLatinProse(text) {
  return (text.match(/\b[A-Za-z]{2,}\b/g) ?? []).length >= 2
}

/**
 * A tone map such as `info: 'border-info/30 bg-info/10 text-info'` shares a
 * key with the props G3 reads. Utility classes are lowercase tokens, and most
 * of them carry a `-`, `:`, `/` or `[`; prose is mostly plain words.
 */
function looksLikeClassList(value) {
  const tokens = value.split(/\s+/).filter(Boolean)
  if (!tokens.every((t) => /^[a-z0-9!:\-\/\[\]\.%#()_]+$/.test(t))) return false
  return tokens.filter((t) => /[-:/[]/.test(t)).length * 2 >= tokens.length
}

const HANGUL = /[가-힣]/

/**
 * G1. A component that picks its copy with `language === 'ko'` writes the same
 * sentence twice, inline, and nothing keeps the two in step or tells anyone
 * the English one was never updated. Copy belongs in a copy module keyed by
 * language. Silent because both branches type-check.
 */
export function findInlineLanguageBranch(source, file = '<source>') {
  const hits = []
  eachLine(source, (text, line) => {
    for (const match of text.matchAll(/\blanguage\s*(?:===?|!==?)\s*['"](?:ko|en)['"]/g)) {
      hits.push(hit(file, line, match[0]))
    }
  })
  return hits
}

/**
 * G2. Korean written straight into a component. An English-only review cannot
 * read it and the language toggle cannot switch it, so the English page
 * quietly shows Korean. Nothing else flags it: it is a valid string.
 */
export function findHangulLiteral(source, file = '<source>') {
  const hits = []
  eachLine(source, (text, line) => {
    const literalSpans = []
    for (const match of text.matchAll(STRING_LITERAL)) {
      literalSpans.push([match.index, match.index + match[0].length])
      if (HANGUL.test(match[0])) hits.push(hit(file, line, match[0]))
    }
    for (const match of text.matchAll(JSX_TEXT)) {
      const start = match.index
      const end = start + match[0].length
      // A run that overlaps a literal already read is the same text.
      if (literalSpans.some(([a, b]) => start < b && a < end)) continue
      if (HANGUL.test(match[1])) hits.push(hit(file, line, match[1]))
    }
  })
  return hits
}

/** Props and object keys whose string value is shown to the reader. */
const PROSE_KEYS = [
  'title', 'subtitle', 'placeholder', 'aria-label', 'hint', 'label', 'info',
  'description', 'emptyMessage', 'caption', 'detail', 'kind', 'name',
]

/**
 * `prop="…"`, `prop='…'`, `prop={'…'}`, `prop={"…"}` and `key: '…'`. The
 * lookbehind keeps `className` from matching `name` and `data-title` from
 * matching `title`.
 */
const PROSE_PROP = new RegExp(
  `(?<![\\w-])(?:${PROSE_KEYS.join('|')})\\s*(?:=\\s*(?:\\{\\s*)?|:\\s*)("[^"\\n]*"|'[^'\\n]*')`,
  'g',
)

/**
 * G3. English sentences typed into a component. They never reach the Korean
 * page, and a reviewer reading only the English UI cannot tell. Only
 * reader-facing places are read (JSX text, and the props listed above), so
 * class lists, paths and ids are left alone.
 *
 * JSX text is read two ways. A run between `>` and `<` on one line counts
 * once. A paragraph wrapped over several lines counts once per line: a line of
 * bare text (no `<`, `>`, `{`, `}`, `=`, `;` or quote once HTML entities are
 * removed, and not starting like a continued expression, `?`, `:`, `|`, `&`,
 * `.`) is a run when its block of bare lines sits below a line that opens a
 * tag (ends with `>` but not `=>`, or closes one inline with `</`) and above a
 * line that starts a tag or closes one (`<…`, or contains `</`). Comments are
 * already blanked by the strip, so a JSX block comment is never a run.
 */
const HTML_ENTITY = /&(?:\w+|#\d+);/g

function isBareTextLine(text) {
  const t = text.replace(HTML_ENTITY, ' ').trim()
  return t !== '' && !/[<>{}=;'"`]/.test(t) && !/^[?:|&.,)\]]/.test(t)
}

function opensJsxText(text) {
  const t = (text ?? '').trim()
  return (t.endsWith('>') && !t.endsWith('=>')) || t.includes('</')
}

function closesJsxText(text) {
  const t = (text ?? '').trim()
  return t.startsWith('<') || t.includes('</')
}

export function findEnglishProseLiteral(source, file = '<source>') {
  const hits = []
  const lines = stripComments(source).split('\n')
  lines.forEach((text, index) => {
    const line = index + 1
    for (const match of text.matchAll(JSX_TEXT)) {
      const body = match[1]
      // A brace means the run is inside or beside an expression, not plain text.
      if (/[{}]/.test(body)) continue
      // Code between a comparison's `>` and `<`, not text between tags. An
      // entity such as `&apos;` is text, so its `;` must not count as code.
      if (/&&|\|\||=>|===?|;/.test(body.replace(HTML_ENTITY, ' '))) continue
      if (hasLatinProse(body)) hits.push(hit(file, line, body))
    }
    for (const match of text.matchAll(PROSE_PROP)) {
      const value = match[1].slice(1, -1)
      if (/\s/.test(value) && hasLatinProse(value) && !looksLikeClassList(value)) {
        hits.push(hit(file, line, match[0]))
      }
    }
  })
  // Paragraphs wrapped over several lines.
  for (let i = 0; i < lines.length; i++) {
    if (!isBareTextLine(lines[i])) continue
    let j = i
    while (j + 1 < lines.length && isBareTextLine(lines[j + 1])) j++
    if (opensJsxText(lines[i - 1]) && closesJsxText(lines[j + 1])) {
      for (let k = i; k <= j; k++) {
        if (hasLatinProse(lines[k])) hits.push(hit(file, k + 1, lines[k]))
      }
    }
    i = j
  }
  return hits.sort((a, b) => a.line - b.line)
}

/**
 * Every literal on a line, including the quoted literals inside a template
 * literal's `${…}` interpolations. Matching STRING_LITERAL alone returns the
 * template as one string, so `` `${x == null ? '—' : fmt(x)}` `` would hide
 * its `'—'`. Interpolation bodies are read recursively. G2 does not need this:
 * the outer template already contains whatever Korean its parts hold.
 */
function literalsIn(text) {
  const out = []
  for (const match of text.matchAll(STRING_LITERAL)) {
    out.push(match[0])
    if (match[0][0] !== '`') continue
    const body = match[0].slice(1, -1)
    for (let i = body.indexOf('${'); i !== -1; i = body.indexOf('${', i + 1)) {
      const inner = callArguments(body, i + 1)
      if (inner === null) break
      out.push(...literalsIn(inner))
      i += inner.length + 2
    }
  }
  return out
}

/**
 * The head of a template literal that opens on this line and closes on a later
 * one (`` className={`grid gap-3 lg:grid-cols-[…] ${ ``): the text after the
 * last unmatched backtick, or null. literalsIn only sees literals that close on
 * their line, so a class list written this way was invisible to G4. Lines in the
 * middle of such a template are still not read.
 */
function openTemplateHead(text) {
  const rest = text.replace(STRING_LITERAL, (m) => ' '.repeat(m.length))
  const open = rest.lastIndexOf('`')
  return open === -1 ? null : '`' + text.slice(open + 1) + '`'
}

/** The one file whose job is to write grid columns, so pages need not. */
const GRID_OWNER = 'components/layout.tsx'

const GRID_ALLOW = 'guardrail:allow grid'

/**
 * G4. A page that writes its own `grid-cols-*` makes a layout the shared
 * primitives in components/layout.tsx do not know about, so the next change to
 * the column rhythm misses it and pages drift apart one breakpoint at a time.
 * Nothing flags it: it is a valid class. One hit per string literal holding
 * such a class (under any variant, `grid-cols-[…]` included), and one for the
 * head of a template literal that opens on the line and closes later. A deliberate one
 * is marked with the comment `guardrail:allow grid` on its line or the line
 * above; the marker is read from the raw source, since the strip blanks it.
 */
export function findHandWrittenGrid(source, file = '<source>') {
  if (file === GRID_OWNER) return []
  const hits = []
  const raw = source.split('\n')
  eachLine(source, (text, line) => {
    if (raw[line - 1]?.includes(GRID_ALLOW) || raw[line - 2]?.includes(GRID_ALLOW)) return
    const head = openTemplateHead(text)
    for (const literal of head === null ? literalsIn(text) : [...literalsIn(text), head]) {
      const classes = literal.slice(1, -1).split(/\s+/)
      if (classes.some((cls) => bareOf(cls).startsWith('grid-cols-'))) hits.push(hit(file, line, literal))
    }
  })
  return hits
}

/**
 * G5. A colour picked by a ternary between two tones
 * (`x > 0 ? 'text-success' : 'text-danger'`, `ok ? 'success' : 'warning'`,
 * `ok ? 'px-2 text-success' : 'px-2 text-warning'`) instead of `signTone` or a
 * severity table or named map in lib/tone.ts. A ternary decides zero, null and
 * the threshold its own way, so the same number can read green on one page and
 * grey on another; and either branch can be flipped without anything
 * objecting. R2 shipped exactly that: a status whose two tones were the wrong
 * way round, which type-checked and looked deliberate.
 *
 * So a ternary is a hit when both branches are string literals (quoted, or a
 * backtick with no interpolation) and each one is toned: either a bare tone
 * name, or a class string holding a `text-`, `bg-` or `border-` tone class as
 * a whole token (under any variant, with an opacity, e.g. `bg-success/70`).
 * Either order, over line breaks, and once per link of a chained ternary whose
 * two branches are both toned. A ternary with one untoned branch
 * (`'text-success' : 'text-ink-3'`), a bare tone passed to a function and a
 * map value are not hits. Reported at the line of the first branch.
 */
const TONE_NAME = '(?:neutral|info|success|warning|danger)'

/** A string literal on one line: quoted, or a backtick with no interpolation. */
const BRANCH_LITERAL = "(?:'(?:[^'\\\\\\n]|\\\\.)*'|\"(?:[^\"\\\\\\n]|\\\\.)*\"|`[^`$\\\\]*`)"

/** `? <literal> :`, the `?` being a ternary operator (not `?.` or `??`). */
const LITERAL_THEN = new RegExp(`(?<!\\?)\\?(?![.?])\\s*(${BRANCH_LITERAL})\\s*:\\s*`, 'g')

/**
 * The else branch: a literal, or `cond ? <literal>` opening the next link of a
 * chain. The condition stays on one line (the next `?` may start the line
 * after it, as prettier writes a chain), so a statement that merely ends in a
 * ternary is not joined to the next one.
 */
const LITERAL_ELSE = [
  new RegExp(BRANCH_LITERAL, 'y'),
  new RegExp(`(?:[^?:;,{}\\n]|\\?\\.|\\?\\?)+?\\s*(?<!\\?)\\?(?![.?])\\s*(${BRANCH_LITERAL})`, 'y'),
]

const BARE_TONE = new RegExp(`^${TONE_NAME}$`)
const TONE_CLASS = new RegExp(`^(?:[^\\s:]+:)*(?:text|bg|border)-${TONE_NAME}(?:/\\d+)?$`)

/** A bare tone name, or a class string with a tone class among its tokens. */
function isToned(literal) {
  const body = literal.slice(1, -1).trim()
  return BARE_TONE.test(body) || body.split(/\s+/).some((token) => TONE_CLASS.test(token))
}

export function findInlineSignTone(source, file = '<source>') {
  const code = stripComments(source)
  const hits = []
  for (const match of code.matchAll(LITERAL_THEN)) {
    if (!isToned(match[1])) continue
    const after = match.index + match[0].length
    let elseEnd = -1
    for (const re of LITERAL_ELSE) {
      re.lastIndex = after
      const m = re.exec(code)
      if (!m) continue
      if (isToned(m[1] ?? m[0])) elseEnd = after + m[0].length
      break
    }
    if (elseEnd === -1) continue
    const branch = match.index + match[0].indexOf(match[1])
    const line = code.slice(0, branch).split('\n').length
    const snippet = code.slice(match.index, elseEnd).replace(/\s+/g, ' ')
    hits.push(hit(file, line, snippet))
  }
  return hits
}

const NULL_LITERALS = new Set(['n/a', 'N/A', '—'])

/**
 * G6. A missing value written by hand as `'n/a'`, `'N/A'` or `'—'`. The
 * formatters in lib/format.ts already render a null one way; a hand-written
 * placeholder renders it another, in one language only, and to anything that
 * checks for null it is a real value. A valid string, so nothing objects.
 */
export function findNullLiteral(source, file = '<source>') {
  const hits = []
  eachLine(source, (text, line) => {
    for (const literal of literalsIn(text)) {
      if (NULL_LITERALS.has(literal.slice(1, -1))) hits.push(hit(file, line, literal))
    }
  })
  return hits
}

// G7 (metric-value-size) is gone: R2 deleted `valueClassName`, so the check had nothing left to find.

/**
 * G8. The `accent` prop marks the one figure a page wants read first. Two
 * misuses: binding it to a condition, which turns the bar into a status light
 * (a card that lists problems shows a count with `issues` instead), and a
 * second bare `accent` on one page, after which none of them stands out. So
 * report every `accent={...}`, and every bare `accent` after the first in the
 * file. Only the bare prop counts, not a class token such as `accent-danger`.
 * Read over the whole source rather than line by line, so a bare `accent`
 * alone on a line of a wrapped tag still has its newline to match.
 */
const ACCENT_PROP = /(?<=\s)accent(?=[\s=>}])/g

export function findAccentProp(source, file = '<source>') {
  const text = stripComments(source)
  const lines = text.split('\n')
  const hits = []
  let bare = 0
  for (const match of text.matchAll(ACCENT_PROP)) {
    const bound = /^\s*=/.test(text.slice(match.index + match[0].length))
    if (!bound && bare++ === 0) continue
    const line = text.slice(0, match.index).split('\n').length
    hits.push(hit(file, line, lines[line - 1]))
  }
  return hits
}

/**
 * Walk `text` from `start`, calling `visit(ch, index, depth)` for every
 * character outside a quoted string, with `depth` the bracket nesting after
 * that character. Quotes are skipped so a comma or bracket inside a string is
 * not read as structure. Stops when `visit` returns true; returns that index.
 */
function scanStructure(text, start, visit) {
  let depth = 0
  let quote = null
  for (let i = start; i < text.length; i++) {
    const ch = text[i]
    if (quote) {
      if (ch === '\\') i++
      else if (ch === quote) quote = null
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') quote = ch
    else if (ch === '(' || ch === '[' || ch === '{') depth++
    else if (ch === ')' || ch === ']' || ch === '}') depth--
    if (visit(ch, i, depth)) return i
  }
  return -1
}

/** The text between the `(` at `open` and its matching `)`, or null if it never closes. */
function callArguments(text, open) {
  const close = scanStructure(text, open, (ch, _, depth) => depth === 0)
  return close === -1 ? null : text.slice(open + 1, close)
}

/** A top-level comma followed by more than whitespace (a trailing comma is not a second argument). */
function hasSecondArgument(args) {
  return scanStructure(args, 0, (ch, i, depth) => ch === ',' && depth === 0 && args.slice(i + 1).trim() !== '') !== -1
}

/**
 * G9. `fmtDateTime` and `fmtDateShort` take the language as their second
 * argument and default it to English. A call with one argument prints an
 * English date on the Korean page, and since the argument is optional the type
 * checker has nothing to say. A call may wrap over lines, so the argument list
 * is read from the whole stripped source with a small parenthesis matcher.
 */
export function findDateFormatWithoutLanguage(source, file = '<source>') {
  const hits = []
  const text = stripComments(source)
  for (const match of text.matchAll(/\b(?:fmtDateTime|fmtDateShort)\(/g)) {
    const args = callArguments(text, match.index + match[0].length - 1)
    if (args === null || hasSecondArgument(args)) continue
    const line = text.slice(0, match.index).split('\n').length
    hits.push(hit(file, line, `${match[0]}${args})`.replace(/\s+/g, ' ')))
  }
  return hits
}

/**
 * G10. `toLocaleString()` and `toLocaleDateString()` format in whatever locale
 * the runtime has: the server's during render and the browser's after
 * hydration, so the same figure can change shape on load and differ between
 * readers. The formatters in lib/format.ts pin the locale to the page language.
 */
export function findBrowserLocaleNumber(source, file = '<source>') {
  const hits = []
  eachLine(source, (text, line) => {
    for (const _ of text.matchAll(/toLocale(?:Date)?String\(/g)) hits.push(hit(file, line, text))
  })
  return hits
}

/**
 * The `className` value of a tag, quotes included, when it is one literal:
 * `className="…"`, `className={'…'}` or `` className={`…`} ``. A className
 * built by clsx or from a variable is not read.
 */
const CLASS_NAME_LITERAL = /\bclassName=(?:\{\s*)?("[^"]*"|'[^']*'|`[^`]*`)/

/** CLASS_NAME_LITERAL anchored at the start of a `className=` attribute. */
const OWN_CLASS_NAME_LITERAL = /^className=(?:\{\s*)?("[^"]*"|'[^']*'|`[^`]*`)/

/**
 * Where the tag's own `name=` attribute starts: the first one outside braces,
 * brackets, parentheses and quotes, after whitespace. An attribute of that name
 * inside a JSX prop such as `info={<span className="…" />}` or a column's
 * `render` belongs to the nested element, not to the tag. -1 when there is none.
 */
export function ownPropIndex(tag, name) {
  let found = -1
  scanStructure(tag, 0, (ch, i, depth) => {
    if (depth !== 0 || ch !== name[0] || !/\s/.test(tag[i - 1] ?? '') || !tag.startsWith(`${name}=`, i)) return false
    found = i
    return true
  })
  return found
}

/**
 * The tag's own `className` literal (see ownPropIndex). Null when the tag has
 * no own className or its own className is not one literal (clsx, a variable).
 */
function ownClassName(tag) {
  const i = ownPropIndex(tag, 'className')
  return i < 0 ? null : tag.slice(i).match(OWN_CLASS_NAME_LITERAL)?.[1] ?? null
}

/**
 * Every opening tag `tagPattern` finds in the comment-stripped `text`, read from
 * its start to the first `>` that is outside braces and quotes and not the end
 * of `=>`, so a prop such as `title={<span>…</span>}` or `onClick={() => x}`
 * does not end the tag early. A tag may wrap over lines; `line` is the line of
 * its start. A tag that never closes is skipped. `tagPattern` must be global.
 * Yields `{ index, line, tag, className }`, `className` being the tag's own
 * className literal (see ownClassName) or null.
 */
export function* tagsOf(text, tagPattern) {
  for (const match of text.matchAll(tagPattern)) {
    const start = match.index + match[0].length
    const end = scanStructure(text, start, (ch, i, depth) => ch === '>' && depth === 0 && text[i - 1] !== '=')
    if (end === -1) continue
    const tag = text.slice(match.index, end + 1)
    yield {
      index: match.index,
      line: text.slice(0, match.index).split('\n').length,
      tag,
      className: ownClassName(tag),
    }
  }
}

/**
 * A whole class token in a class string: preceded by the start, whitespace or a
 * quote, optionally behind variant prefixes (`hover:`, `disabled:`,
 * `group-hover:`), and not followed by a word character or `-`, so
 * `bg-surface/60` and `sm:bg-surface` count and `bg-surface-raised` does not.
 * `token` is a regex source; the token itself is capture group 1.
 */
function classTokenPattern(token, flags = '') {
  return new RegExp(`(?:^|[\\s"'\`])((?:[\\w-]+:)*(?:${token}))(?![\\w-])`, flags)
}

function hasClassToken(value, token) {
  return value !== null && classTokenPattern(token).test(value)
}

/** One hit per class token found anywhere in the comment-stripped source. */
function findClassTokens(source, file, tokens) {
  return classTokenHits(stripComments(source), file, tokens).map((h) => h.hit)
}

/** findClassTokens over already comment-stripped text, keeping each hit's offset. */
function classTokenHits(text, file, tokens) {
  const hits = []
  for (const token of tokens) {
    for (const match of text.matchAll(classTokenPattern(token, 'g'))) {
      const at = match.index + match[0].length - match[1].length
      hits.push({ index: at, hit: hit(file, text.slice(0, at).split('\n').length, match[1]) })
    }
  }
  return hits.sort((a, b) => a.index - b.index)
}

/** The small type steps a footnote is set in. */
const FOOTNOTE_SIZE = 'text-(?:caption|label|micro)'

/**
 * G11. A footnote written by hand instead of with Note. Each one picks its own
 * size, spacing and colour step, so footnotes on two pages never look alike,
 * and a change to how notes read has no single place to land. Two shapes, each
 * read from the tag's start to its closing `>`, which may be lines later; the
 * hit is reported on the line where the tag starts:
 *
 * - a `<p` whose className literal holds `text-ink-3`;
 * - a `<div` or `<span` whose className literal holds `text-ink-3`, a small
 *   size (`text-caption`, `text-label` or `text-micro`) and `leading-relaxed`,
 *   and none of `flex`, `inline-flex` or `grid`: a layout container that
 *   happens to set muted small text is not a footnote.
 */
export function findBareFootnote(source, file = '<source>') {
  const hits = []
  const text = stripComments(source)
  for (const { index, line, tag, className } of tagsOf(text, /<(p|div|span)\s/g)) {
    if (!hasClassToken(className, 'text-ink-3')) continue
    if (!text.startsWith('<p', index)) {
      if (!hasClassToken(className, FOOTNOTE_SIZE) || !hasClassToken(className, 'leading-relaxed')) continue
      if (hasClassToken(className, 'flex|inline-flex|grid')) continue
    }
    hits.push(hit(file, line, tag.replace(/\s+/g, ' ')))
  }
  return hits
}

/**
 * The components that render a row of choices a group label would name, either
 * directly or as the body of a mapped list: `{items.map((x) => (<LinkChip …`.
 */
const CHIP_ROW_TAG = /^(?:\{[^<{}]*?=>\s*\(?\s*)?<(?:LinkChips?|LinkSegmentedControl|TrendRangeLinks)\b/

/**
 * G16: a group name written as a bare small grey span (or `Label`) right before
 * a row of chips. The span matched an unselected chip in size and colour, so
 * the reader could not tell the group's name from its options. `ChipGroup`
 * owns that label: its own size, weight and column, and the group's
 * `role="group"` name. See docs/ui-guide.md "Chip groups".
 */
export function findBareChipLabel(source, file = '<source>') {
  const hits = []
  const text = stripComments(source)
  for (const match of text.matchAll(/<(span|Label)\b[^>]*>[^<]*<\/\1>\s*/g)) {
    const after = text.slice(match.index + match[0].length)
    if (!CHIP_ROW_TAG.test(after)) continue
    const open = match[0].slice(0, match[0].indexOf('>') + 1)
    const cls = open.match(CLASS_NAME_LITERAL)
    // A Label is always the small grey recipe; a span only when its classes say so.
    if (match[1] === 'span' && !(cls && /text-(?:label|micro)(?![\w-])/.test(cls[1]) && /text-ink-3(?![\w-])/.test(cls[1]))) continue
    const line = text.slice(0, match.index).split('\n').length
    hits.push(hit(file, line, match[0].replace(/\s+/g, ' ')))
  }
  return hits
}

/**
 * The checks from here to G29 count places a page builds by hand what a shared
 * component already owns. Each is a baseline to drive down, not a ban on the
 * element: the owning component's own file is excluded, and so are the Studio
 * kit copies under components/studio-ui/, which are maintained upstream.
 */

/** One hit per opening tag `tagPattern` finds, with the tag as the snippet. */
function findTags(source, file, tagPattern, keep = () => true) {
  const hits = []
  for (const found of tagsOf(stripComments(source), tagPattern)) {
    if (keep(found)) hits.push(hit(file, found.line, found.tag.replace(/\s+/g, ' ')))
  }
  return hits
}

/**
 * G17. A raw `<button>`. Button, SubmitButton and the kit's IconButton carry
 * the focus ring, the 24px press area and the disabled look; a raw button
 * picks its own, so two buttons on one screen read differently.
 */
export function findRawButton(source, file = '<source>') {
  return findTags(source, file, /<button(?=[\s>/])/g)
}

/**
 * G18. A raw `<input>`, `<select>` or `<textarea>` instead of the form kit's
 * Input and Select and the coming Textarea, which share one border, height and
 * focus ring. A
 * hidden input carries a value, not a control, and is not counted. The snippet
 * starts with the element name so the three can be told apart in a count.
 */
export function findRawFormControl(source, file = '<source>') {
  const hits = []
  for (const { line, tag } of tagsOf(stripComments(source), /<(?:input|select|textarea)(?=[\s>/])/g)) {
    const name = tag.match(/^<(\w+)/)[1]
    if (name === 'input' && /\btype=["']hidden["']/.test(tag)) continue
    hits.push(hit(file, line, `${name}: ${tag.replace(/\s+/g, ' ')}`))
  }
  return hits
}

/**
 * G19. A raw `<table>` instead of Table/Th/Td or DataTable. Each hand-built
 * table picks its own header and cell padding, size and alignment.
 */
export function findRawTable(source, file = '<source>') {
  return findTags(source, file, /<table(?=[\s>/])/g)
}

/**
 * G20. A raw `<details>` instead of `Disclosure`. Each one styles its own
 * summary, and the 24px press area for the toggle is kept only by luck.
 */
export function findRawDetails(source, file = '<source>') {
  return findTags(source, file, /<details(?=[\s>/])/g)
}

/**
 * G21. A raw `<label>` instead of the form kit's labelled field. Each picks its
 * own size, weight and gap, and help or error text is not tied to the control.
 */
export function findRawLabel(source, file = '<source>') {
  return findTags(source, file, /<label(?=[\s>/])/g)
}

/**
 * G22. A fill painted with the page's own surface colour: a class token
 * `bg-surface` (under any variant, with any opacity such as `/60`) or
 * `var(--bg-surface)`. The body already paints `--bg-surface` (styles/globals.css),
 * so in a component it is always a fill on top of something, almost always a
 * card; and the dark kit v3 makes `--bg-surface` equal `--bg-card` (contrast
 * 1.00), so the fill vanishes. That is how row hovers, open rows, insets, bar
 * tracks, chart cursors, neutral badges and skeletons disappeared in dark mode.
 * One lexical rule, no guess at the component tree. Read over the whole
 * comment-stripped source: these tokens only appear inside string or template
 * literals, including a template that spans lines.
 */
export function findSurfaceFill(source, file = '<source>') {
  const text = stripComments(source)
  const hits = findClassTokens(source, file, ['bg-surface(?:/(?:\\d+|\\[[^\\]\\s]+\\]))?'])
  for (const match of text.matchAll(/var\(--bg-surface\)/g)) {
    hits.push(hit(file, text.slice(0, match.index).split('\n').length, match[0]))
  }
  return hits.sort((a, b) => a.line - b.line)
}

/**
 * G23. A state shown by fading: `opacity-N` or `opacity-[…]` under any variant
 * (`disabled:opacity-50`, `group-hover:opacity-85`), an ink colour with an
 * alpha (`text-ink/NN`, `text-ink-2/NN`, `text-ink-3/NN`), or an `opacity:`
 * key in a style object (`style={{ opacity: 0.5 }}`, `const s = { opacity: x }`).
 * A faded element drops below the contrast floor in one theme or the other,
 * and each picks its own amount. `opacity-0` and `opacity-100` show and hide;
 * they do not fade, and are not counted. The same holds for an inline value
 * that is a literal 0 or 1 (`'0'`, `'1'`, `'100%'` too); any other value,
 * an expression such as `dimmed ? 0.4 : 1` included, is counted, so moving a
 * fade from a class to a style object does not hide it.
 */
export function findFadedState(source, file = '<source>') {
  const text = stripComments(source)
  const hits = classTokenHits(text, file, [
    'opacity-(?!0(?![\\w-])|100(?![\\w-]))(?:\\d+|\\[[^\\]\\s]+\\])',
    'text-ink(?:-2|-3)?/(?:\\d+|\\[[^\\]\\s]+\\])',
  ])
  for (const match of text.matchAll(/(?<![\w$.-])opacity\s*:\s*([^,;}\n]+)/g)) {
    const value = match[1].trim().replace(/^(['"`])(.*)\1$/, '$2').trim()
    // A literal 0 or 1 shows or hides; `number` is a type annotation.
    if (/^(?:0|1|1\.0+|0?\.0+|100%|0%|number|string)$/.test(value)) continue
    hits.push({ index: match.index, hit: hit(file, text.slice(0, match.index).split('\n').length, match[0]) })
  }
  return hits.sort((a, b) => a.index - b.index).map((h) => h.hit)
}

/**
 * G24. Self-styled focus: a control that draws its own focus indicator instead
 * of the kit's `:focus-visible` ring (`--focus-ring`, jhp-app-theme.css). Two
 * shapes, each one class token under any variant prefix:
 *
 * - `ring-info/NN`, a faint tint (`focus-visible:ring-info/40`, the old form
 *   kit's `ring-info/30`) that falls below the 3:1 a focus indicator needs;
 * - a `focus:`, `focus-visible:` or `focus-within:` variant, or its `group-`
 *   or `peer-` form (`group-focus-visible:`, `peer-focus/name:`), on `ring`,
 *   `ring-N`, `ring-<colour>`, `ring-offset-*` or `outline-none`. A Tailwind
 *   ring sets box-shadow and loads after the kit, so it replaces the kit ring
 *   even when it passes contrast; `ring-offset-*` paints a white band in dark;
 *   `outline-none` drops the kit's forced-colors outline.
 *
 * Not counted: a bare `outline-none` or `ring-1 ring-inset ring-line-selected`
 * with no focus variant (a selected edge, not focus), and
 * `has-[:focus-visible]:[box-shadow:var(--focus-ring)]`, which draws the kit
 * ring on a wrapper. Also not read, so not counted: a bracketed group or peer
 * name (`group-focus/[name]:`) and arbitrary variants (`[&:focus]:`,
 * `group-[:focus]:`).
 */
export function findFaintFocusRing(source, file = '<source>') {
  const hits = classTokenHits(stripComments(source), file, [
    'ring-info/(?:\\d+|\\[[^\\]\\s]+\\])',
    '(?:[\\w-]+:)*(?:(?:group|peer)-)?(?:focus|focus-visible|focus-within)(?:/[\\w-]+)?:(?:[\\w-]+:)*(?:outline-none|ring(?:-[\\w-]+(?:/(?:\\d+|\\[[^\\]\\s]+\\]))?|-\\[[^\\]\\s]+\\])?)',
  ])
  // A token such as `focus-visible:ring-info/40` matches both shapes; count it once.
  const seen = new Set()
  return hits.filter((h) => !seen.has(h.index) && seen.add(h.index)).map((h) => h.hit)
}

const LINK_COLOUR = 'text-(?:info|ink|ink-2|ink-3|success|warning|danger)'

/**
 * G25. A link that styles itself: an `<a` or `<Link` whose className literal
 * holds a colour (`text-info`, `text-ink-3`, a tone) or `underline` under any
 * variant (`hover:underline`). TextLink and Button href own how a link looks,
 * hovers and focuses. A className built by clsx is not read.
 */
export function findSelfStyledLink(source, file = '<source>') {
  return findTags(
    source,
    file,
    /<(?:a|Link)\s/g,
    ({ className }) => hasClassToken(className, LINK_COLOUR) || hasClassToken(className, 'underline'),
  )
}

const HEADING_SIZE = 'text-(?:micro|label|caption|body|body-lg|title|metric|hero-sm|hero|role-[\\w-]+|\\[[^\\]\\s]+\\])'

/**
 * G26. An `<h2` or `<h3` that sets its own size in its className literal.
 * SectionHeading, the Card title and PageHeader own the heading scale; a
 * heading sized by hand breaks the outline's visual rhythm.
 */
export function findSelfSizedHeading(source, file = '<source>') {
  return findTags(source, file, /<h[23]\s/g, ({ className }) => hasClassToken(className, HEADING_SIZE))
}

/**
 * G27. A card built by hand: a `<div`, `<section` or `<aside` whose className
 * literal holds a rounded corner (`rounded`, `rounded-*`), a border (`border`,
 * `border-line*`) and padding (`p-N`, `px-N`, `py-N`). Card, Panel and Callout
 * own that box, its fill in both themes and its spacing.
 */
export function findHandBuiltBox(source, file = '<source>') {
  return findTags(
    source,
    file,
    /<(?:div|section|aside)\s/g,
    ({ className }) =>
      hasClassToken(className, 'rounded(?:-[\\w[\\].%/-]+)?') &&
      hasClassToken(className, 'border(?:-line[\\w-]*)?(?:/\\d+)?') &&
      hasClassToken(className, 'p[xy]?-(?:\\d+(?:\\.\\d+)?|px|\\[[^\\]\\s]+\\])'),
  )
}

/**
 * G28. A colour swatch built inline: a `<span` with `style={{ background: … }}`
 * or `style={{ backgroundColor: … }}` (not `backgroundImage`) whose className
 * literal holds `rounded-pill` or `rounded-full`. Chart legends and table
 * legends each draw their own dot; a shared swatch keeps them one shape.
 * Use `Swatch` (or `LegendItem` for a dot and its name).
 */
export function findInlineSwatch(source, file = '<source>') {
  return findTags(
    source,
    file,
    /<span\s/g,
    ({ tag, className }) =>
      /\bstyle=\{\{\s*background(?:Color)?\s*:/.test(tag) && hasClassToken(className, 'rounded-(?:pill|full)'),
  )
}

/**
 * G29. Spacing between cards passed as a class: a `<Card` whose className
 * literal holds a bare `mb-5` or `mt-5` (no variant). The page's stack or grid
 * owns the gap; a margin on one card drifts from its neighbours'. A variant
 * such as `sm:mb-5` is a deliberate responsive tweak and is not counted.
 */
export function findCardMargin(source, file = '<source>') {
  return findTags(source, file, /<Card(?=[\s>])/g, ({ className }) => className !== null && /(?:^|[\s"'`])m[bt]-5(?![\w-])/.test(className))
}

/**
 * The app files that wrap a Studio kit primitive: the one place each primitive
 * enters app code (S5 ruling R3). A wrapper keeps the app's API, so when the
 * kit moves, only its wrapper changes.
 */
const KIT_WRAPPERS = [
  'components/controls.tsx',
  'components/PageSkeleton.tsx',
  'components/ConfirmSubmitButton.tsx',
  'components/Disclosure.tsx',
  'components/FormNotice.tsx',
  'components/form.tsx',
  'components/LinkChips.tsx',
]

/** An import or re-export of the kit's primitives module, by alias or relative path. */
const KIT_UI_IMPORT = /(?:\bfrom|\bimport\s*\()\s*(['"])(?:@\/components\/|(?:\.{1,2}\/)+(?:components\/)?)studio-ui\/ui\1/

/**
 * A kit primitive class. The console and navigation kit pieces (`jhp-nav`,
 * `jhp-app`, `jhp-page-header`, `jhp-empty`, `jhp-filter`) are not primitives
 * and are not listed.
 */
const KIT_PRIMITIVE_CLASS = /\bjhp-(?:btn|badge|segmented|skeleton|status|field|input|check|disclosure|confirm|dialog)(?![a-z0-9])/

/**
 * G30. A kit primitive reached outside its wrapper: an import from
 * `components/studio-ui/ui`, or a string or template literal holding a kit
 * primitive class. Either one gives a second place to change when the kit
 * moves. One hit per line; comments are not read.
 */
export function findKitBypass(source, file = '<source>') {
  const hits = []
  eachLine(source, (text, line) => {
    const literals = literalsIn(text)
    const head = openTemplateHead(text)
    if (head) literals.push(head)
    if (KIT_UI_IMPORT.test(text) || literals.some((literal) => KIT_PRIMITIVE_CLASS.test(literal))) hits.push(hit(file, line, text))
  })
  return hits
}

/**
 * Latin words a Korean sentence may carry as they are: codes, units and
 * acronyms a Korean reader sees in English anyway. Case-sensitive.
 */
const KO_LATIN_ALLOW = new Set([
  'FX', 'API', 'ISA', 'IRP', 'ETF', 'CSV', 'PDF', 'DB', 'URL', 'USD', 'KRW', 'US', 'KR', 'ID', 'PFIC',
  'FBAR', 'IRS', 'CMA', 'RP', 'LLM', 'JSON', 'Form', 'W', 'EUR', 'JPY', 'CLI', 'OK',
  'SSH', 'Tailscale', 'MCP', 'XLSX', 'SHA',
  // US tax acronyms.
  'NIIT', 'FTC', 'MFJ', 'FTB', 'IRA',
  // Exchange and ticker codes.
  'KRX', 'IAU', 'IAUM', 'SGOL',
  // File format.
  'TSV',
  // Key and tool names.
  'Esc', 'git',
  // Date pattern letters.
  'YYYY', 'MM', 'DD',
  // Citation designators, as `Form` already is.
  'Rev', 'Proc', 'Topic', 'Schedule',
  // Institution and product names: a service stays as it is named.
  'Robinhood', 'Merrill', 'Chase', 'Fidelity', 'Agentic',
])

/**
 * A literal directly followed by `:` is an object key only when nothing but
 * `{`, `,` or the start of the line comes before it; `on?'A':'B'` is a branch.
 */
function isObjectKey(text, match) {
  if (text[match.index + match[0].length] !== ':') return false
  const before = text.slice(0, match.index).trimEnd()
  return before === '' || before.endsWith('{') || before.endsWith(',')
}

/** A whitespace-delimited token holding `/` is a path or a route, not a word. */
function withoutPathTokens(body) {
  return body
    .split(/\s+/)
    .filter((token) => !token.includes('/'))
    .join(' ')
}

/**
 * A literal that is the value of a `className=` attribute (a JSX copy value
 * can hold `<code className="font-mono text-caption">`) is markup, not copy.
 */
function isClassNameValue(text, match) {
  return /\bclassName=\{?\s*$/.test(text.slice(0, match.index))
}

/**
 * A literal on either side of `===` or `!==` (`method === 'contributions'`)
 * is a code value the copy branches on; the reader never sees it.
 */
function isComparisonOperand(text, match) {
  const before = text.slice(0, match.index).trimEnd()
  const after = text.slice(match.index + match[0].length).trimStart()
  return /[!=]==$/.test(before) || /^[!=]==/.test(after)
}

/**
 * Text between a pair of backticks inside a literal's body (`` `make pull-prod-db` ``
 * in a single-quoted string) is a command or identifier shown as typed, and the
 * English half writes it the same way. A template literal's own delimiters are
 * already sliced off before this runs.
 */
function withoutInlineCode(body) {
  return body.replace(/`[^`]*`/g, ' ')
}

/**
 * An identifier is not a word: a run of identifier characters (word
 * characters, `.`, `@`, `:`, `-`) that holds `@`, `::`, a `.` or `_` between
 * two word characters, or a lower-case letter right before an upper-case one:
 * `manual-mappings.json의`, `wrapperTreatment.US에서`, `bankInflowRules에`,
 * `market:ticker@brokerage::account`. Only that run is removed, so an English
 * word glued to it by other punctuation (`ingest·freshness_check`,
 * `override(manual_override)`) is still read. A hyphen alone (`wash-sale`) or a
 * sentence-final period (`snapshot.`) does not make an identifier.
 */
function withoutIdentifierTokens(body) {
  return body.replace(/[\w.@:-]*(?:@|::|\w[._]\w|[a-z][A-Z])[\w.@:-]*/g, ' ')
}

/**
 * A form number (`1099-DA`, `1099-B`, `1040-ES`) is a code, not a word: three
 * or four digits, a hyphen and up to three capitals. The capitals alone
 * (`DA 양식`) are still read.
 */
function withoutFormNumbers(body) {
  return body.replace(/\b\d{3,4}-[A-Z]{1,3}\b/g, ' ')
}

/**
 * A `name=value` pair copied from a file (`collectible=true`) is a field shown
 * as typed: word characters on both sides of one `=`, with no space. A spaced
 * `collectible = true` is read as words.
 */
function withoutFieldValuePairs(body) {
  return body.replace(/\b\w+=\w+\b/g, ' ')
}

/** `{placeholder}` and `${…}` are filled in at run time, so their names are not copy. */
function withoutInterpolations(body) {
  let out = ''
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '$' && body[i + 1] === '{') {
      const inner = callArguments(body, i + 1)
      if (inner === null) break
      i += inner.length + 2
      out += ' '
    } else out += body[i]
  }
  return out.replace(/\{[\w.]+\}/g, ' ')
}

/**
 * G12. An English word left in the Korean half of a copy module: a term the
 * translator kept (`lot`, `ticker`, `snapshot`) or a command pasted into a
 * sentence. The Korean page then reads half in English, and since `ko` only
 * has to match the shape of `en`, the type checker is satisfied. The Korean
 * section is everything from the first `ko: {` line to the end of the file;
 * one hit per string literal there holding a Latin word of two or more letters
 * outside KO_LATIN_ALLOW, with the offending words first in the snippet. A
 * literal inside a `${…}` is read on its own (it is shown too), while the
 * interpolation's code is not. A literal followed directly by `:` after `{`,
 * `,` or the start of the line is an object key (`'Hana Bank': '하나은행'`), a
 * raw value the map translates, so it is skipped; a ternary branch is still
 * read, spaced or not. A token containing `/` (`data/manual-mappings.json`,
 * `/lots`) is a path or route and is not read.
 *
 * Six more things are not words and are not read: a `className=` value
 * (markup), an operand of `===` or `!==` (a code value), a backticked span
 * inside a literal (a command or identifier shown as typed), an identifier
 * token (one holding `@`, `::`, an inner `.` or `_`, or a camelCase hump), a
 * form number (`1099-DA`), and an unspaced `name=value` pair copied from a
 * file (`collectible=true`). A
 * command in a Korean sentence is reworded (`갱신을 실행하세요`), not allowed.
 */
export function findEnglishInKoreanCopy(source, file = '<source>') {
  const hits = []
  let inKorean = false
  eachLine(source, (text, line) => {
    if (!inKorean && /^\s*ko:\s*\{/.test(text)) inKorean = true
    if (!inKorean) return
    const literals = [...text.matchAll(STRING_LITERAL)]
      .filter((match) => !isObjectKey(text, match) && !isClassNameValue(text, match) && !isComparisonOperand(text, match))
      .flatMap((match) => literalsIn(match[0]))
    for (const literal of literals) {
      const body = withoutPathTokens(
        withoutFieldValuePairs(withoutFormNumbers(withoutIdentifierTokens(withoutInlineCode(withoutInterpolations(literal.slice(1, -1))))))
      )
      const words = (body.match(/\b[A-Za-z]{2,}\b/g) ?? []).filter((word) => !KO_LATIN_ALLOW.has(word))
      if (words.length > 0) hits.push(hit(file, line, `${[...new Set(words)].join(', ')}: ${literal}`))
    }
  })
  return hits
}

/**
 * The root of a copy lookup: `copy`, a `…Copy` object such as `fbarCopy`, or a
 * `labels` / `…Labels` table such as `priorityLabels`.
 */
const COPY_ROOT = /^(?:copy|[a-z]\w*Copy|labels|[a-z]\w*Labels)$/

/**
 * Properties that hold something other than an enum code. A market code (KR,
 * US, CRYPTO) is shown raw by design; a ticker is an identifier, not a member
 * of a closed set; a `label` already holds display text.
 */
const RAW_BY_DESIGN = new Set(['market', 'ticker', 'label'])

/**
 * Local names for a slice of copy declared in the file, such as
 * `const ac = copy.allocation` or `const proposalCopy = getPageCopy(…)`, read
 * in order so an alias of an alias also counts.
 */
function copyAliases(text) {
  const aliases = new Set()
  for (const match of text.matchAll(/\b(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*([A-Za-z_$][\w$]*)\s*[.([]/g)) {
    const [, name, root] = match
    if (COPY_ROOT.test(root) || aliases.has(root) || root === 'getPageCopy' || root === 'getUiCopy') aliases.add(name)
  }
  return aliases
}

/** `a.b`, `a?.b`, `a[0].b`, `a.b[c]`: an identifier followed by one or more accesses. */
const MEMBER_EXPRESSION = /^([A-Za-z_$][\w$]*)(?:\??\.[A-Za-z_$][\w$]*|\[[^\]]*\])+$/

/**
 * G13. An enum value rendered raw in a badge: `<Badge>{row.status}</Badge>`.
 * The reader sees the code the data uses (`US_AND_KR`, `tickerless_categorized`)
 * in both languages, where a word belongs. Every such value reads a copy map,
 * `labels[value] ?? value`, so an unknown value still shows instead of a blank.
 *
 * A hit is a `<Badge …>` whose only child is one `{expression}` that is a plain
 * member expression, not rooted in a copy object (COPY_ROOT, or a local alias
 * of one) and not ending in a RAW_BY_DESIGN property. The tag may wrap over
 * lines; the hit is reported on the line of `<Badge`. Heuristic: it cannot see
 * a badge child built in a variable first (`const text = row.status` …
 * `<Badge>{text}</Badge>`), a value passed through a helper that returns it
 * unchanged, or a badge rendered by another component from a raw prop.
 */
export function findRawEnumBadge(source, file = '<source>') {
  const hits = []
  const text = stripComments(source)
  const aliases = copyAliases(text)
  for (const match of text.matchAll(/<Badge\b/g)) {
    const tagEnd = scanStructure(text, match.index + match[0].length, (ch, i, depth) => ch === '>' && depth === 0 && text[i - 1] !== '=')
    if (tagEnd === -1 || text[tagEnd - 1] === '/') continue
    const open = text.slice(tagEnd + 1).match(/^\s*\{/)
    if (!open) continue
    const braceAt = tagEnd + open[0].length
    const braceClose = scanStructure(text, braceAt, (ch, _, depth) => depth === 0)
    if (braceClose === -1 || !/^\s*<\/Badge>/.test(text.slice(braceClose + 1))) continue
    const expression = text.slice(braceAt + 1, braceClose).trim()
    const member = expression.match(MEMBER_EXPRESSION)
    if (!member || COPY_ROOT.test(member[1]) || aliases.has(member[1])) continue
    const last = expression.match(/\.([A-Za-z_$][\w$]*)$/)
    if (last && RAW_BY_DESIGN.has(last[1])) continue
    const line = text.slice(0, match.index).split('\n').length
    hits.push(hit(file, line, `<Badge>{${expression}}</Badge>`))
  }
  return hits
}

/**
 * G14: a form page that reloads itself. PageHeader renders AutoRefresh, which
 * calls router.refresh() every 30 seconds; on a page with a server-action form
 * that re-renders the form mid-entry. Such a page passes `autoRefresh={false}`.
 *
 * This check reads a route folder, not a file: `files` is every file in one
 * folder under app/ (see groupByRoute), so a page whose form lives in a sibling
 * such as `components.tsx`, or whose header lives in `view.tsx`, is judged as
 * one unit. A hit is a folder where some file submits and no file passes
 * `autoRefresh={false}`. A file submits when it renders `<SubmitButton` or
 * `<ConfirmSubmitButton`, or when it renders a mutating `<form` (one with
 * `action={…}`, `method="post"` or `onSubmit=`, and without `method="get"`)
 * together with a submitting button: a `<button` or `<Button` with
 * `type="submit"`, or a `<button` with no `type` at all (an untyped button in a
 * form submits). It is reported once, on the `<PageHeader` line of page.tsx (or
 * of whichever file renders the header), since that is where the fix goes.
 *
 * A GET filter form (`method="get"`, as on /realized) is not a hit even with a
 * submit button: it does not hold typed state across a refresh.
 *
 * Blind spots: a form rendered by a shared component in components/ (outside
 * the route folder) is not seen, and neither is a header rendered by one; a
 * route that gets its form only that way is not reported. The tax and spending
 * panels are such forms today: KrOverseasStockTax, CrossBorderSaleTax,
 * InvestmentTaxReserve, TaxPlanTimeline and SpendingOwnerReview. The form and
 * its button are matched per file, not per form element. A nested route folder
 * is a separate unit, so its parent's switch does not cover it.
 */
const SUBMIT_TAG = /<(?:Confirm)?SubmitButton\b/
const AUTO_REFRESH_OFF = /\bautoRefresh=\{\s*false\s*\}/

function hasMutatingForm(text) {
  for (const { tag } of tagsOf(text, /<form(?=[\s>])/g)) {
    if (/\bmethod=["']get["']/i.test(tag)) continue
    if (/\baction=\{/.test(tag) || /\bmethod=["']post["']/i.test(tag) || /\bonSubmit=/.test(tag)) return true
  }
  return false
}

function hasSubmittingButton(text) {
  for (const { tag } of tagsOf(text, /<[bB]utton(?=[\s>/])/g)) {
    if (/\btype=["']submit["']/.test(tag)) return true
    if (tag.startsWith('<button') && !/\btype=/.test(tag)) return true
  }
  return false
}

function submits(text) {
  return SUBMIT_TAG.test(text) || (hasMutatingForm(text) && hasSubmittingButton(text))
}

export function findFormPagePolls(files) {
  const stripped = files.map(({ file, source }) => ({ file, text: stripComments(source) }))
  const submitting = stripped.filter(({ text }) => submits(text))
  if (submitting.length === 0) return []
  if (stripped.some(({ text }) => AUTO_REFRESH_OFF.test(text))) return []
  const lineOf = (text, re) => {
    const index = text.search(re)
    return index === -1 ? -1 : text.slice(0, index).split('\n').length
  }
  const withHeader = stripped.filter(({ text }) => /<PageHeader\b/.test(text))
  const target =
    withHeader.find(({ file }) => file.endsWith('/page.tsx')) ?? withHeader[0] ?? submitting[0]
  const headerLine = lineOf(target.text, /<PageHeader\b/)
  const fallback = [SUBMIT_TAG, /<form\b/].map((re) => lineOf(target.text, re)).find((l) => l !== -1) ?? 1
  const line = headerLine !== -1 ? headerLine : fallback
  return [hit(target.file, line, target.text.split('\n')[line - 1])]
}

/**
 * Group repo-relative paths by the folder they sit in. Each folder is one route
 * unit: `app/tax-planning/plans/[id]/` is its own route, not part of
 * `app/tax-planning/`. Keys and members are sorted.
 */
export function groupByRoute(paths) {
  const groups = new Map()
  for (const rel of [...paths].sort()) {
    const dir = rel.slice(0, rel.lastIndexOf('/'))
    if (!groups.has(dir)) groups.set(dir, [])
    groups.get(dir).push(rel)
  }
  return new Map([...groups.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
}

/**
 * G15. A sentence written in the data layer: a module under lib/ stores reader
 * text in a field, and a page prints the field as it is. The page then shows
 * one language whatever the toggle says (`retentionReason: '… 원본입니다.'` put
 * Korean on the English /accounts/sources), and the copy module never hears of it.
 * The data layer returns a code with its parameters; the page renders the
 * sentence from lib/ui-copy. Two shapes, one hit per literal, read from the
 * comment-stripped source as a whole so a value wrapped onto the line after its
 * key or its `push(` still counts; the hit is reported on the literal's line:
 *
 * - a Korean sentence as an object property value: `key: '…'` (or a quoted
 *   key), the key directly after `{` or `,`, the literal holding Hangul and a
 *   sentence ending (니다, 세요, 시오, 습니까, optionally followed by `.`, `!`
 *   or `?`) at its end or before whitespace. A noun phrase, and a Korean
 *   literal used as an argument, a comparison operand, an array element, a
 *   ternary branch or the right side of `=`, are not hits: those are data the
 *   code matches or text that leaves the machine, and a lexical check cannot
 *   tell them from page text;
 * - a prose literal pushed onto an array whose name ends in `warnings` or
 *   `notes` (`warnings`, `lotWarnings`, `Notes`): it holds Hangul, or, once
 *   `${…}` interpolations are removed, whitespace and three or more Latin
 *   words of two or more letters. A pushed object is not a hit.
 *
 * A deliberate one is marked with the comment `guardrail:allow data-text` on
 * its line or the line above, read from the raw source as G4 reads its marker.
 *
 * Blind spots: an English sentence stored as a property value (too many of
 * those are machine-facing reasons and CLI text to tell apart), a sentence
 * built in a helper and returned, a sentence in a template literal that spans
 * lines, and a field typed `string` that a page prints. The net for those is
 * the types: the fields the pages render are typed as code unions
 * (`RetentionReasonCode`, `TaxPlanWarning`, `MasterPlanReasonCode`), and each
 * has a coverage test that every code has a label in both languages.
 */
const DATA_TEXT_ALLOW = 'guardrail:allow data-text'

const KOREAN_SENTENCE_END = /(?:니다|세요|시오|습니까)[.!?]?(?=\s|$)/

/** The text just before a property value: `{` or `,`, then a key and `:`. */
const KEY_BEFORE_VALUE = /[{,]\s*([A-Za-z_$][\w$]*|'[^'\n]*'|"[^"\n]*")\s*:\s*$/

const PUSH_ONTO_NOTES = /(?<![\w$])[\w$]*(?:[wW]arnings|[nN]otes)\s*\??\.\s*push\(\s*/g

const LITERAL_AT = new RegExp(STRING_LITERAL.source, 'y')

function isPushedProse(literal) {
  const body = withoutInterpolations(literal.slice(1, -1))
  if (HANGUL.test(body)) return true
  return /\s/.test(body.trim()) && (body.match(/\b[A-Za-z]{2,}\b/g) ?? []).length >= 3
}

export function findDataLayerSentence(source, file = '<source>') {
  const text = stripComments(source)
  const raw = source.split('\n')
  const lineAt = (index) => text.slice(0, index).split('\n').length
  const allowed = (line) => raw[line - 1]?.includes(DATA_TEXT_ALLOW) || raw[line - 2]?.includes(DATA_TEXT_ALLOW)
  const found = []
  for (const match of text.matchAll(STRING_LITERAL)) {
    const literal = match[0]
    const body = literal.slice(1, -1)
    if (!HANGUL.test(body) || !KOREAN_SENTENCE_END.test(body)) continue
    const key = text.slice(Math.max(0, match.index - 200), match.index).match(KEY_BEFORE_VALUE)
    if (!key) continue
    found.push({ index: match.index, snippet: `${key[1]}: ${literal}` })
  }
  for (const match of text.matchAll(PUSH_ONTO_NOTES)) {
    LITERAL_AT.lastIndex = match.index + match[0].length
    const literal = LITERAL_AT.exec(text)?.[0]
    if (!literal || !isPushedProse(literal)) continue
    found.push({ index: LITERAL_AT.lastIndex - literal.length, snippet: `${match[0].trim()}${literal}` })
  }
  return found
    .sort((a, b) => a.index - b.index)
    .map(({ index, snippet }) => ({ line: lineAt(index), snippet }))
    .filter(({ line }) => !allowed(line))
    .map(({ line, snippet }) => hit(file, line, snippet))
}

/**
 * Files under lib/ whose job is to write text, so G15 does not read them. A
 * trailing `/` covers a whole folder; any other entry is one exact file.
 */
const DATA_LAYER_TEXT_OWNERS = [
  // The copy catalog itself.
  'lib/ui-copy/',
  // A catalog by another name: term definitions in both languages.
  'lib/glossary.ts',
  // Terminal output, which never reaches a page.
  'lib/cli/',
  // Reminder messages that leave the machine.
  'lib/rebalance/notify.ts',
  // Returns both languages, for the page and for the notifier.
  'lib/rebalance/proposal-view.ts',
]

/** An `include` pattern that matches every path except those `owners` names. */
function outside(owners) {
  const alternatives = owners.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + (p.endsWith('/') ? '' : '$'))
  return new RegExp(`^(?!(?:${alternatives.join('|')}))`)
}

const BILINGUAL_BY_DESIGN = ['app/global-error.tsx']

/** The Studio kit copies: maintained upstream, never edited here, so never counted. */
const KIT_COPIES = ['components/studio-ui/', 'lib/studio-ui/']

/**
 * Whether a check's `exclude` list skips `rel`: an entry ending in `/` skips
 * every path under that folder, any other entry is one exact path.
 */
export function isExcluded(rel, exclude) {
  return exclude.some((entry) => (entry.endsWith('/') ? rel.startsWith(entry) : rel === entry))
}

/**
 * Every `guardrail:allow` marker in a line, whatever its id and whether or not
 * it has a reason, as `{ id, index }` with the marker's offset in the line. The
 * bare `grid` and `data-text` markers are listed too: their own checks read them.
 */
export function allowMarkersIn(line) {
  return [...line.matchAll(/guardrail:allow ([^\s:]+)/g)].map((m) => ({ id: m[1], index: m.index }))
}

/**
 * The marker that allows a hit of check `id`: `guardrail:allow <id>: <reason>`.
 * The id is matched whole, and the reason is at least three characters before
 * any comment close, so a JSX comment holding only `guardrail:allow raw-details:`
 * has none.
 */
export function allowMarker(id) {
  return new RegExp(`guardrail:allow ${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\s*(?!\\*/)\\S(?:(?!\\*/).){2,}`)
}

/**
 * `guardrail:allow <id>: <reason>` (allowMarker) on a hit's line or the line above drops that hit; a marker without a reason does not.
 * Read from the raw source, because stripComments blanks the comment that carries the marker (as G4's GRID_ALLOW).
 * Returns the hits still counted and the ones the markers allowed.
 */
export function withoutAllowed(hits, source, id) {
  const raw = source.split('\n')
  const marker = allowMarker(id)
  const marked = (line) => marker.test(raw[line - 1] ?? '') || marker.test(raw[line - 2] ?? '')
  const kept = []
  const allowed = []
  for (const h of hits) (marked(h.line) ? allowed : kept).push(h)
  return { kept, allowed }
}

/**
 * The counted checks. A counted check may have hits; the baseline records how
 * many each file had when the check arrived, and a run fails only when a file
 * gets worse. `roots` defaults to app and components; `exclude` lists paths
 * relative to the repo root, exact or, ending in `/`, a whole folder
 * (isExcluded); `include`, when set, is a pattern a path must
 * match to be read at all. Add a check by appending to this list.
 *
 * `allow: true` lets a hit be allowed on its own line: a `guardrail:allow <id>:
 * <reason>` comment on the hit's line or the line above drops it from the count
 * (withoutAllowed), and the summary reports how many were allowed. Only the
 * bypass-markup checks (G11, G17-G30) take it; G4's `grid` and G15's
 * `data-text` markers are their own.
 *
 * `group: 'route'` changes what `find` receives: instead of one file's source,
 * it gets `[{ file, source }]` for every file in one folder (groupByRoute), and
 * is called once per folder. Without `group`, a check reads one file at a time.
 */
export const CHECKS = [
  {
    code: 'G1',
    id: 'inline-language-branch',
    title: 'copy chosen inline by language instead of from a copy module',
    exclude: BILINGUAL_BY_DESIGN,
    find: findInlineLanguageBranch,
  },
  {
    code: 'G2',
    id: 'hangul-literal',
    title: 'Korean text written into a component',
    exclude: BILINGUAL_BY_DESIGN,
    find: findHangulLiteral,
  },
  {
    code: 'G3',
    id: 'english-prose-literal',
    title: 'English prose written into a component',
    exclude: BILINGUAL_BY_DESIGN,
    find: findEnglishProseLiteral,
  },
  {
    code: 'G4',
    id: 'hand-written-grid',
    title: 'grid columns written by hand instead of with the layout primitives',
    find: findHandWrittenGrid,
  },
  {
    code: 'G5',
    id: 'inline-sign-tone',
    title: 'tone chosen by a ternary instead of from lib/tone',
    find: findInlineSignTone,
  },
  {
    code: 'G6',
    id: 'null-literal',
    title: 'missing value written as n/a or a dash instead of by a formatter',
    find: findNullLiteral,
  },
  // G7 metric-value-size was retired: R2 deleted `valueClassName`, so it had nothing left to find.
  {
    code: 'G8',
    id: 'accent-per-page',
    title: 'accent bar used as a status, or more than once on a page',
    roots: ['app'],
    include: /(?:^|\/)page\.tsx$/,
    find: findAccentProp,
  },
  {
    code: 'G9',
    id: 'date-format-without-language',
    title: 'date formatted without the page language',
    find: findDateFormatWithoutLanguage,
  },
  {
    code: 'G10',
    id: 'browser-locale-number',
    title: 'number or date formatted in the runtime locale',
    find: findBrowserLocaleNumber,
  },
  {
    code: 'G11',
    allow: true,
    id: 'bare-footnote',
    title: 'footnote written as a bare text-ink-3 paragraph',
    roots: ['app', 'components'],
    // components/metric.tsx owns Note's own <p>, the one place the recipe belongs.
    exclude: ['components/metric.tsx'],
    find: findBareFootnote,
  },
  {
    code: 'G12',
    id: 'english-in-korean-copy',
    title: 'English word left in the Korean half of a copy module',
    roots: ['lib/ui-copy'],
    find: findEnglishInKoreanCopy,
  },
  {
    code: 'G13',
    id: 'raw-enum-badge',
    title: 'enum value shown raw in a badge instead of through a copy label',
    find: findRawEnumBadge,
  },
  {
    code: 'G14',
    id: 'form-page-polls',
    title: 'form page that still refreshes itself every 30 seconds',
    roots: ['app'],
    group: 'route',
    find: findFormPagePolls,
  },
  {
    code: 'G15',
    id: 'data-layer-sentence',
    title: 'sentence written in the data layer instead of a copy module',
    roots: ['lib'],
    include: outside(DATA_LAYER_TEXT_OWNERS),
    find: findDataLayerSentence,
  },
  {
    code: 'G16',
    id: 'bare-chip-label',
    title: 'chip group named by a bare grey span instead of ChipGroup',
    find: findBareChipLabel,
  },
  {
    code: 'G17',
    allow: true,
    id: 'raw-button',
    title: 'raw <button> instead of Button, SubmitButton or IconButton',
    exclude: ['components/controls.tsx', 'components/HelpPopover.tsx', 'app/global-error.tsx', ...KIT_COPIES],
    find: findRawButton,
  },
  {
    code: 'G18',
    allow: true,
    id: 'raw-form-control',
    title: 'raw <input>, <select> or <textarea> instead of the form kit',
    exclude: ['components/form.tsx', 'app/global-error.tsx', ...KIT_COPIES],
    find: findRawFormControl,
  },
  {
    code: 'G19',
    allow: true,
    id: 'raw-table',
    title: 'raw <table> instead of Table or DataTable',
    exclude: ['components/table.tsx', ...KIT_COPIES],
    find: findRawTable,
  },
  {
    code: 'G20',
    allow: true,
    id: 'raw-details',
    title: 'raw <details> instead of the shared disclosure',
    exclude: ['components/Disclosure.tsx', ...KIT_COPIES],
    find: findRawDetails,
  },
  {
    code: 'G21',
    allow: true,
    id: 'raw-label',
    title: 'raw <label> instead of the form kit label',
    exclude: ['components/form.tsx', ...KIT_COPIES],
    find: findRawLabel,
  },
  {
    code: 'G22',
    allow: true,
    id: 'surface-fill',
    title: 'fill painted with the page surface colour, invisible on a dark card',
    // The error page paints its own <body>: it is the page itself, with no card under it.
    exclude: ['app/global-error.tsx', ...KIT_COPIES],
    find: findSurfaceFill,
  },
  {
    code: 'G23',
    allow: true,
    id: 'faded-state',
    title: 'state shown by opacity or a faded ink colour',
    exclude: [...KIT_COPIES],
    find: findFadedState,
  },
  {
    code: 'G24',
    allow: true,
    id: 'faint-focus-ring',
    title: 'self-styled focus: a Tailwind ring, ring offset or outline-none instead of the kit focus ring',
    exclude: [...KIT_COPIES],
    find: findFaintFocusRing,
  },
  {
    code: 'G25',
    allow: true,
    id: 'self-styled-link',
    title: 'link coloured or underlined by hand instead of TextLink',
    // DataTable's sort-header Link is the table's own control, not a text link.
    // PageHeader's breadcrumb link is the header's own control, as G26 already excludes the file.
    exclude: [
      'components/controls.tsx',
      'components/LinkChips.tsx',
      'components/DataTable.tsx',
      'components/PageHeader.tsx',
      'app/layout.tsx',
      ...KIT_COPIES,
    ],
    find: findSelfStyledLink,
  },
  {
    code: 'G26',
    allow: true,
    id: 'self-sized-heading',
    title: 'h2 or h3 sized by hand instead of SectionHeading or a Card title',
    exclude: ['components/metric.tsx', 'components/card.tsx', 'components/PageHeader.tsx', ...KIT_COPIES],
    find: findSelfSizedHeading,
  },
  {
    code: 'G27',
    allow: true,
    id: 'hand-built-box',
    title: 'rounded, bordered, padded box built by hand instead of Card, Panel or Callout',
    // LinkChips' bordered, padded chips are controls, not cards. Its segmented track is the kit's now.
    exclude: ['components/card.tsx', 'components/LinkChips.tsx', ...KIT_COPIES],
    find: findHandBuiltBox,
  },
  {
    code: 'G28',
    allow: true,
    id: 'inline-swatch',
    title: 'colour swatch dot built with an inline background style',
    // Swatch is the one sanctioned inline-background dot.
    exclude: ['components/Swatch.tsx', ...KIT_COPIES],
    find: findInlineSwatch,
  },
  {
    code: 'G29',
    allow: true,
    id: 'card-margin',
    title: 'Card spaced by a bare mb-5 or mt-5 class instead of its container',
    exclude: [...KIT_COPIES],
    find: findCardMargin,
  },
  {
    code: 'G30',
    allow: true,
    id: 'kit-bypass',
    title: 'kit primitive imported or its class written outside the app wrappers',
    roots: ['app', 'components', 'lib'],
    // The wrappers are the one place each kit primitive enters app code (S5, R3).
    exclude: [...KIT_WRAPPERS, ...KIT_COPIES],
    find: findKitBypass,
  },
].map((check) => ({ roots: ['app', 'components'], exclude: [], include: null, ...check }))

/**
 * Compare per-file counts against the baseline. Both arguments map a check id
 * to `{ file: count }`; a file absent from the baseline has baseline 0.
 * Returns the files over baseline (these fail the run) and the files under it
 * (these pass, with a hint that the baseline can come down).
 */
export function compareToBaseline(current, baseline) {
  const over = []
  const under = []
  const ids = [...new Set([...Object.keys(current), ...Object.keys(baseline)])].sort()
  for (const id of ids) {
    const now = current[id] ?? {}
    const was = baseline[id] ?? {}
    const files = [...new Set([...Object.keys(now), ...Object.keys(was)])].sort()
    for (const file of files) {
      const count = now[file] ?? 0
      const allowed = was[file] ?? 0
      if (count > allowed) over.push({ id, file, current: count, baseline: allowed })
      else if (count < allowed) under.push({ id, file, current: count, baseline: allowed })
    }
  }
  return { ok: over.length === 0, over, under }
}

const BASELINE_PATH = 'scripts/ui-guardrails.baseline.json'

function countByFile(hits) {
  const counts = {}
  for (const h of hits) counts[h.file] = (counts[h.file] ?? 0) + 1
  return counts
}

/** Keys sorted at both levels, so the same tree always writes the same bytes. */
function serializeBaseline(counts) {
  const sorted = {}
  for (const id of Object.keys(counts).sort()) {
    sorted[id] = {}
    for (const file of Object.keys(counts[id]).sort()) sorted[id][file] = counts[id][file]
  }
  return `${JSON.stringify(sorted, null, 2)}\n`
}

/** Run over the tree only when invoked directly, so importing stays side-effect free. */
function scanTree() {
  const conflicts = []
  const deadOpacity = []
  for (const root of ROOTS) {
    if (!fs.existsSync(root)) continue
    for (const file of walk(root)) {
      const source = fs.readFileSync(file, 'utf8')
      conflicts.push(...findConflicts(source, file))
      deadOpacity.push(...findDeadOpacity(source, file))
    }
  }
  return { conflicts, deadOpacity }
}

/** Every counted check over its own roots. Test files are never read. */
export function scanCounted() {
  const results = {}
  const allowedHits = {}
  for (const check of CHECKS) {
    const files = []
    for (const root of check.roots) {
      if (!fs.existsSync(root)) continue
      for (const file of walk(root).sort()) {
        const rel = file.split(path.sep).join('/')
        if (/\.test\.tsx?$/.test(rel) || isExcluded(rel, check.exclude)) continue
        if (check.include && !check.include.test(rel)) continue
        files.push(rel)
      }
    }
    const read = (rel) => fs.readFileSync(rel, 'utf8')
    const hits = []
    if (check.group === 'route') {
      for (const members of groupByRoute(files).values()) {
        hits.push(...check.find(members.map((rel) => ({ file: rel, source: read(rel) }))))
      }
    } else {
      for (const rel of files) {
        const source = read(rel)
        const found = check.find(source, rel)
        if (!check.allow) {
          hits.push(...found)
          continue
        }
        const { kept, allowed } = withoutAllowed(found, source, check.id)
        hits.push(...kept)
        ;(allowedHits[check.id] ??= []).push(...allowed)
      }
    }
    results[check.id] = hits
  }
  return { results, allowedHits }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { results: counted, allowedHits } = scanCounted()
  const current = {}
  for (const check of CHECKS) {
    const counts = countByFile(counted[check.id])
    if (Object.keys(counts).length > 0) current[check.id] = counts
  }

  if (process.argv.includes('--update-baseline')) {
    fs.writeFileSync(BASELINE_PATH, serializeBaseline(current))
    console.log(`wrote ${BASELINE_PATH}`)
  }

  const baseline = fs.existsSync(BASELINE_PATH) ? JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8')) : {}
  const comparison = compareToBaseline(current, baseline)

  const { conflicts: findings, deadOpacity } = scanTree()
  for (const f of findings) {
    console.log(`${f.file}:${f.line}`)
    console.log(`  ${f.group} set twice at ${f.variant}: ${f.classes.join('  ')}`)
    console.log(`  Tailwind picks by emit order, not by the order written — one of these does nothing.`)
  }
  for (const f of deadOpacity) {
    console.log(`${f.file}:${f.line}`)
    console.log(`  ${f.cls} generates no CSS — use the named token (e.g. bg-danger/10) instead.`)
  }

  const byId = Object.fromEntries(CHECKS.map((check) => [check.id, check]))
  for (const o of comparison.over) {
    const check = byId[o.id]
    const label = check ? `${check.code} ${o.id}` : o.id
    console.log(`${o.file}: ${label} ${o.current} hit(s), baseline ${o.baseline}${check ? ` — ${check.title}` : ''}`)
    for (const h of (counted[o.id] ?? []).filter((x) => x.file === o.file)) {
      console.log(`  ${h.file}:${h.line}  ${h.snippet}`)
    }
  }
  for (const u of comparison.under) {
    console.log(`hint: ${u.file} has ${u.current} ${u.id} hit(s), baseline ${u.baseline} — run with --update-baseline to lower it`)
  }

  console.log(`\n${findings.length} conflicting utility pair(s)`)
  console.log(`${deadOpacity.length} opacity modifier(s) on a var() colour`)
  for (const check of CHECKS) {
    const counts = current[check.id] ?? {}
    const total = Object.values(counts).reduce((a, b) => a + b, 0)
    const was = Object.values(baseline[check.id] ?? {}).reduce((a, b) => a + b, 0)
    const allowed = allowedHits[check.id]?.length ?? 0
    console.log(
      `${check.code} ${check.id}: ${total} hit(s) in ${Object.keys(counts).length} file(s), baseline ${was}${allowed > 0 ? `, ${allowed} allowed` : ''}`
    )
  }
  process.exit(findings.length + deadOpacity.length === 0 && comparison.ok ? 0 : 1)
}
