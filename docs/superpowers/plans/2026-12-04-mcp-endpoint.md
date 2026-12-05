# Read-only MCP Endpoint Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Serve the five read-only Observatory CLI commands as MCP tools from a bearer-token JSON-RPC route in the existing Next.js app, returning the exact CLI envelope.

**Architecture:** `runCli` in `lib/cli/common.ts` is split: `executeCommand` does flag validation, the refresh-lock check, the read-only database context, `command.run` and the envelope; `runCli` becomes the printer around it. `lib/mcp/tools.ts` derives the MCP tool list (names, descriptions, JSON Schemas, handler) from the `commands` registry, so a CLI command and an MCP tool are one thing. `app/mcp/route.ts` is a stateless JSON-RPC 2.0 handler for `initialize`, `ping`, `tools/list` and `tools/call`, gated by `FINANCE_MCP_TOKEN` read from `process.env` per request.

**Tech Stack:** Next.js 15 app router route handler (`Request`/`Response`), TypeScript, better-sqlite3 (read-only), `node:crypto` `timingSafeEqual`, `node:test` via `tsx --test`. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-03-mcp-endpoint-design.md` (its "Decisions taken while writing" section is binding).

## Global Constraints

- Repository text is English only: code, comments, tests, docs, commit messages. No Korean anywhere in this change.
- No real account numbers, amounts, dates from the owner's data, hostnames or tokens in code, tests, docs or commits. Tests use `tests/cli-fixture.ts` synthetic values; docs use `<finance host>` and `<token>`.
- The CLI envelope, exit codes (`0 ok, 1 error, 2 usage, 3 refresh-in-progress`) and `schemaVersion: 1` do not change; every existing test in `tests/observatory-cli.test.ts` and `tests/fbar-table-cli.test.ts` passes unchanged.
- No write tool. No tool returns document bytes, evidence downloads or unmasked identifiers.
- No OAuth, sessions, `Mcp-Session-Id`, SSE, resources, prompts or sampling. Methods: `initialize`, `ping`, `tools/list`, `tools/call`; anything else is `-32601`.
- Tool names are command names with `:` replaced by `_`: `tax_scenario`, `tax_calendar`, `tax_realized`, `sources_status`, `fbar_table`.
- `tax:scenario --prices` is CLI-only: absent from the schema, rejected over MCP. No other flag is CLI-only today (`fbar:table --csv` is part of the JSON envelope, so it stays exposed).
- `FINANCE_MCP_TOKEN`: read from `process.env` on every request, never through `config`; unset or shorter than 32 characters means the endpoint does not exist (`404`); comparison uses `crypto.timingSafeEqual`.
- `serverInfo.name` is `personal-finance-observatory`. Supported protocol versions: `2025-03-26`, `2025-06-18`.
- Every response: `Content-Type: application/json` (except empty `202`/`404`), `Cache-Control: no-store`.
- One log line per `tools/call`, with tool name, duration, `ok` and an error code; never an argument value.
- No change under `deploy/`, to the plist, the gateway, `scripts/push-sources.sh` or `config.ts`.
- Per task: `pnpm typecheck` and `pnpm test` (plus the task's own test file). Full set once at the end: `pnpm typecheck`, `pnpm test`, `pnpm lint`, `pnpm ui:guardrails`, `pnpm build`. In a `.claude/worktrees` checkout `pnpm lint` and the dev server can fail for reasons unrelated to this change (see memory `worktree-lint-and-env`); judge lint output on files this change touches.

## Review Focus

1. `GET`/`HEAD` on an installation whose token is unset. Expected: `404`, the same as `POST`, so a probe cannot learn that the route exists; Next.js would otherwise answer `405` by itself. Test: Task 3, `'without a configured token every method answers 404 with an empty body'`.
2. A request whose `id` is `0` or a string. Expected: it is a request, not a notification, and the id is echoed unchanged; a falsy check would silently drop every `id: 0` call. Test: Task 3, `'ping answers an empty object and echoes the id'`.
3. `tools/call` with `arguments` omitted, or with a value of the wrong JSON type (`year: 2026`, `csv: "yes"`). Expected: omitted runs as `{}`; a wrong type is an `isError` usage result naming the argument, never coercion into a confident answer. Test: Task 3, `'tools/call returns the envelope the CLI prints'` and `'invalid arguments answer an isError result quoting the usage line'`.
4. A token set but shorter than 32 characters. Expected: `404` on every request and exactly one warning in the process log, not an endpoint protected by a weak token and not a warning per request. Test: Task 3, `'without a configured token every method answers 404 with an empty body'`.
5. The database file missing when a tool runs. Expected: an `isError` result with the CLI's `no database at ...` message, HTTP `200`, and the connection path closed; the route must not turn a `CliError` into a `500`. Test: Task 3, `'a missing database is an isError result, not a protocol error'`.

## Decisions the spec left to the builder

- **Version string:** `serverInfo.version` is `version` from `package.json`, imported as `import pkg from '@/package.json'` (the repository already imports JSON this way in `lib/adapters/portfolio-db.ts:27`). No build step exposes a git commit today, so nothing is appended; when one does, append `+<first 8 characters>`.
- **Log line:** `console.log` (the plist sends stdout to `logs/observatory.out.log`), bracket prefix like the rest of `app/`: `[mcp] tool=<name> ms=<integer> ok=<true|false>` plus ` error=<code>` when `ok=false`. `<code>` is derived from the exit code (`2` → `usage`, `3` → `refresh-in-progress`, `1` → `error`) or `unknown-tool`, never the error message, because usage messages echo argument values. The tool name in the line is the client's string with characters outside `[A-Za-z0-9_:-]` replaced by `?` and cut at 64 characters.
- **`initialize` instructions:** one sentence, fixed in Task 3.
- **Request helper:** `request(body, { token, method, raw })` in `tests/mcp-route.test.ts`, defined in Task 3.
- **HTTP status of JSON-RPC errors:** `400` for `-32700` and `-32600` (the body is not a request), `200` for `-32601` and `-32602` (a well-formed request the server declines). `id` is `null` on `-32700`/`-32600`.
- **Notification:** `id` absent or `null`. A `tools/call` notification is acknowledged with `202` and does not run.
- **`flagDocs` shape:** the spec names `description` and `cliOnly?`; this plan adds `format?: 'date'`, because the registry has no other way to know which string flags are dates (`as-of`, `sell-date`, `since`, `until`). `fbar:table --year` is a year, not a date, and carries no format.
- **`executeCommand` signature:** `executeCommand(command, input: string[] | ParsedFlags): { code, envelope }`. The spec sketch shows an optional `io`; `executeCommand` never writes, so the parameter is omitted and `io` stays on `runCli`.
- **`--help` ordering:** unchanged. `runCli` parses argv itself first, exactly as today (`parseFlags` with `json` and `help` added), so `--help --bogus` still exits `2`; only then does it print usage for `--help` or hand the parsed flags (minus `json` and `help`) to `executeCommand`. The argv form of `executeCommand` exists for callers that have no printer, not for `runCli`.
- **Masking exemption for hex prefixes:** an eight-character hex token is exempt only when it contains at least one letter `a-f`; a run of eight digits is still a digit run. The spec's intent is to exempt hash prefixes, not eight-digit numbers.
- **Parity and `lastPush.ageHours`:** `sources:status` rounds the heartbeat age to one decimal of an hour at call time, so the in-process and child-process values can differ at a boundary. The parity test removes `generatedAt` and `lastPush.ageHours` from both and asserts the two ages differ by less than `0.2`.

## File map

- Modify `lib/cli/common.ts`: `executeCommand`, `checkFlags`, `Envelope`, `Execution`, `FlagDoc`, optional `description`/`flagDocs` on `Command`; `runCli` becomes the printer.
- Modify `lib/cli/tax-scenario.ts`, `tax-calendar.ts`, `tax-realized.ts`, `sources-status.ts`, `fbar-table.ts`: add `description` and `flagDocs` to each exported command.
- Create `lib/mcp/tools.ts`: registry, schemas, `callTool`, `SERVER_INFO`.
- Create `app/mcp/route.ts`: token gate, JSON-RPC dispatch, logging.
- Create `tests/execute-command.test.ts`, `tests/mcp-tools.test.ts`, `tests/mcp-route.test.ts`.
- Create `docs/operations/mcp.md`; modify `docs/architecture/compatibility-inventory.md`, `docs/operations/legacy-stock-operations.md` (one sentence), `.env.example` (one commented block).

---

### Task 1: Extract `executeCommand` from `runCli`

**Files:**
- Modify: `lib/cli/common.ts:259-323` (`Command`, `Io`, `runCli`)
- Test: `tests/execute-command.test.ts` (new); oracle: `tests/observatory-cli.test.ts`, `tests/fbar-table-cli.test.ts`

**Interfaces:**
- Consumes: `parseFlags`, `refreshLockHeld`, `openContext`, `SCHEMA_VERSION`, `EXIT`, `CliError`, `UsageError` (all already in `lib/cli/common.ts`).
- Produces:

```ts
export type Envelope = { ok: boolean; schemaVersion: number } & Record<string, unknown>
export type Execution = { code: number; envelope: Envelope }
/** Validates a flags object against `spec`; throws UsageError. Drops `undefined` values. */
export function checkFlags(flags: ParsedFlags, spec: FlagSpec): ParsedFlags
/** argv is parsed with `json` and `help` accepted and dropped; an object is checked with checkFlags. Never throws. */
export function executeCommand(command: Command, input: string[] | ParsedFlags): Execution
export function runCli(command: Command, argv: string[], io?: Io): number   // signature unchanged
```

`checkFlags` messages (object path only, so CLI output is untouched): unknown key → `unknown option: --<key>`; string flag with a non-string value → `--<key> must be a string`; boolean flag with a non-boolean value → `--<key> must be true or false`.

`executeCommand` outcomes, in order: parse or check fails → `{ code: EXIT.usage, envelope: { ok: false, error, schemaVersion } }`; `refreshLockHeld()` → `{ code: EXIT.refreshInProgress, envelope: { ok: false, error: 'refresh-in-progress', schemaVersion } }`; `openContext()` + `command.run` → `{ code: EXIT.ok, envelope: { ok: true, schemaVersion, generatedAt, ...body } }`; a throw → `{ code: CliError ? exitCode : EXIT.error, envelope: { ok: false, error: message, schemaVersion } }`; `ctx.conn.close()` in `finally`. Key order inside each envelope is exactly today's (`ok, error, schemaVersion` for failures; `ok, schemaVersion, generatedAt, ...body` for success) so the printed bytes do not move.

`runCli` keeps today's order: parse argv (fail on a usage error), answer `--help`, then `executeCommand(command, flagsWithoutJsonHelp)` and print by `code`. The output must reproduce `lib/cli/common.ts:280-323` byte for byte:

| Outcome | stdout | stderr |
| --- | --- | --- |
| argv fails to parse (checked first, before `--help`) | `--json`: `JSON.stringify({ ok: false, error, schemaVersion })` + `\n` | without `--json`: `<name>: <error>\n`; always `usage: <usage>\n`; return `EXIT.usage` |
| `--help` in a parsed argv | nothing | `usage: <usage>\n`; return `EXIT.ok` |
| `EXIT.ok` | `--json`: `JSON.stringify(envelope, null, 2) + '\n'`; else `command.text(envelope) + '\n'` | nothing |
| `EXIT.refreshInProgress` | `JSON.stringify(envelope) + '\n'` with or without `--json` | without `--json`: `<name>: a refresh is in progress (<refreshLockPath()> is held); try again when it finishes\n` |
| `EXIT.usage` / `EXIT.error` | `--json`: `JSON.stringify(envelope) + '\n'` | without `--json`: `<name>: <error>\n`; for `EXIT.usage` also `usage: <usage>\n` |

- [ ] **Step 1: Write the failing test** `tests/execute-command.test.ts`. It must not import `@/config` statically: build the fixture, delete every `STOCK_*` key from `process.env`, `Object.assign(process.env, fixture.env)`, then `await import('../lib/cli/common')` and `await import('../lib/cli/commands')`.
  - `'a flags object runs the command and returns the success envelope'`: `executeCommand(commands['tax:realized'], { since: '2026-01-01', until: '2026-06-30' })` → `code === 0`, `envelope.ok === true`, `envelope.schemaVersion === 1`, `Date.parse(envelope.generatedAt)` is a number, `envelope.rows.length === 2`, `'provenance' in envelope`.
  - `'argv is parsed the way the CLI parses it, with --json and --help dropped'`: `executeCommand(commands['tax:realized'], ['--since', '2026-01-01', '--json'])` → `code === 0`, `envelope.ok === true`, `!('json' in envelope)`; `executeCommand(commands['tax:realized'], ['--sel-date', 'x'])` → `code === 2`, `envelope` deepEqual `{ ok: false, error: 'unknown option: --sel-date', schemaVersion: 1 }`.
  - `'an unknown or mistyped key in a flags object is a usage envelope'`: `{ since: '2026-01-01', bogus: '1' }` → `code === 2`, error `'unknown option: --bogus'`; `{ since: 2026 }` → error `'--since must be a string'`; `{ since: '2026-01-01', 'include-gold': 'yes' }` → error `'--include-gold must be true or false'`; `checkFlags({ since: undefined, until: '2026-06-30' }, commands['tax:realized'].flags)` deepEqual `{ until: '2026-06-30' }`.
  - `'a held refresh lock is exit 3 with the refresh-in-progress envelope'`: `mkdirSync(fixture.lockPath)`, write `pid` = `process.pid`; `executeCommand(commands['sources:status'], {})` deepEqual `{ code: 3, envelope: { ok: false, error: 'refresh-in-progress', schemaVersion: 1 } }`; `rmSync` the lock.
  - `'a thrown CliError carries its exit code'`: `executeCommand(commands['fbar:table'], { year: '99' })` → `code === 2`, error matches `/--year must be a four-digit year/`.
- [ ] **Step 2: Run** `pnpm exec tsx --test tests/execute-command.test.ts`. Expected: FAIL, `executeCommand is not a function`.
- [ ] **Step 3: Implement** `checkFlags`, `executeCommand` and the new `runCli` in `lib/cli/common.ts` per the Interfaces block and the printing table. Keep `Io`, `defaultIo`, the `fail` closure's output and the comments about why the refresh envelope goes to stdout.
- [ ] **Step 4: Run** `pnpm exec tsx --test tests/execute-command.test.ts tests/observatory-cli.test.ts tests/fbar-table-cli.test.ts`. Expected: PASS, every existing assertion untouched.
- [ ] **Step 5: Run** `pnpm typecheck && pnpm test`. Expected: PASS (the two pre-existing `next` navigate-reducer `shouldScroll` failures, if present, are not from this change).
- [ ] **Step 6: Commit**

```bash
git add lib/cli/common.ts tests/execute-command.test.ts
git commit -m "Extract executeCommand from the CLI runner

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 2: Command metadata and the MCP tool registry

**Files:**
- Modify: `lib/cli/common.ts:259-267` (`Command` type)
- Modify: `lib/cli/tax-scenario.ts:417-421`, `lib/cli/tax-calendar.ts:234-236`, `lib/cli/tax-realized.ts:211-213`, `lib/cli/sources-status.ts:138-140`, `lib/cli/fbar-table.ts:197-199` (the exported command objects)
- Create: `lib/mcp/tools.ts`
- Test: `tests/mcp-tools.test.ts`

**Interfaces:**
- Consumes: `commands` (`lib/cli/commands.ts`), `executeCommand`, `checkFlags`, `UsageError`, `EXIT`, `SCHEMA_VERSION`, `Command`, `FlagSpec` (Task 1).
- Produces:

```ts
// lib/cli/common.ts
export type FlagDoc = { description: string; cliOnly?: boolean; format?: 'date' }
export type Command = {
  name: string; usage: string; flags: FlagSpec; run: ...; text: ...   // unchanged
  description?: string                                                 // one sentence; falls back to usage
  flagDocs?: Partial<Record<string, FlagDoc>>                          // falls back to the flag name
}

// lib/mcp/tools.ts
export const SERVER_INFO: { name: 'personal-finance-observatory'; version: string }
export const PROVENANCE_SENTENCE = 'Results carry provenance (database, policy file, price and FX dates) and are estimates under the stated inputs, not advice.'
export type ToolProperty = { type: 'string' | 'boolean'; description: string; format?: 'date' }
export type ToolSchema = { type: 'object'; properties: Record<string, ToolProperty>; additionalProperties: false }
export type Tool = { name: string; description: string; inputSchema: ToolSchema }
export type ToolResult = { content: [{ type: 'text'; text: string }]; isError: boolean }
export function toolName(commandName: string): string                 // ':' -> '_'
export function toolSpec(command: Command): FlagSpec                   // command.flags minus cliOnly flags
export function buildTool(command: Command): Tool                      // description = (command.description ?? command.usage) + ' ' + PROVENANCE_SENTENCE
export const tools: Tool[]                                            // one per entry of `commands`, registry order
export function findCommand(name: string): Command | undefined        // by tool name
export function callTool(command: Command, args: unknown): { code: number; result: ToolResult }
```

`callTool`: `args` undefined → `{}`; not a plain object (array, null, primitive) → usage envelope with error `arguments must be an object`; `checkFlags(args, toolSpec(command))` so a `cliOnly` flag is `unknown option: --prices`; then `executeCommand(command, flags)`. `text` is `JSON.stringify(envelope)`, except when `code === EXIT.usage`, where it is `JSON.stringify({ ...envelope, usage: command.usage })`. `isError = !envelope.ok`. The CLI envelope itself is never altered.

Metadata to add (exact copy):

| Command | `description` | `flagDocs` |
| --- | --- | --- |
| `tax:scenario` | `Estimated US and Korea tax on a set of US sales under a named scenario.` | `scenario`: `One of lt-now, wait-lt, sell-all, harvest, filing-compare, date-shift.`; `as-of` (date): `Valuation and default sale date, YYYY-MM-DD; defaults to today in America/Los_Angeles.`; `sell-date` (date): `Sale date for date-shift, YYYY-MM-DD.`; `tickers`: `Comma-separated tickers to restrict the sale set.`; `filing`: `us-only or us-kr.`; `prices` (cliOnly): `Path to a quotes file on the server; CLI only.` |
| `tax:calendar` | `Open wash-sale windows, recent dividend reinvestment and cash-account settlement limits.` | `as-of` (date): `Reference date, YYYY-MM-DD; defaults to today in America/Los_Angeles.` |
| `tax:realized` | `US realized lots in a date range with the source of each figure.` | `since` (date): `First sale date, YYYY-MM-DD; required.`; `until` (date): `Last sale date, YYYY-MM-DD; defaults to today.`; `include-gold`: `Add physical gold sales as collectibles.` |
| `sources:status` | `Age of the last source push, newest file per folder and what the coverage reminder says is due.` | none |
| `fbar:table` | `Each foreign account's maximum value in a calendar year with how it was found.` | `year`: `Four-digit calendar year; defaults to the last complete year.`; `csv`: `Also return the table as a CSV string in the csv field.` |

(`year`'s default sentence matches `yearFlag` in `lib/cli/fbar-table.ts:63-69`, which falls back to `lastCompleteYear(todayLosAngeles())`.)

- [ ] **Step 1: Write the failing test** `tests/mcp-tools.test.ts` (static imports of `../lib/mcp/tools` and `../lib/cli/commands` are fine: nothing here opens the database).
  - `'the tool list is the command registry, one tool per command, names with underscores'`: `tools.map(t => t.name)` deepEqual `Object.keys(commands).map(toolName)`; `toolName('tax:scenario') === 'tax_scenario'`; every name matches `/^[a-z_]+$/`; `findCommand('fbar_table') === commands['fbar:table']`; `findCommand('tax:scenario') === undefined`.
  - `'each schema has exactly the command flags minus json, help and cliOnly flags'`: for each `[name, command]` of `commands`, the tool's `Object.keys(inputSchema.properties)` deepEqual `Object.keys(command.flags).filter(f => !command.flagDocs?.[f]?.cliOnly)`; `inputSchema.additionalProperties === false`; `inputSchema.type === 'object'`; for each property `type === command.flags[flag]`; no property named `json`, `help` or `prices`.
  - `'date flags declare format date and every property has a description'`: `format === 'date'` for `tax_scenario.as-of`, `tax_scenario.sell-date`, `tax_calendar.as-of`, `tax_realized.since`, `tax_realized.until`; `fbar_table.year` has no `format`; every property description is a non-empty string.
  - `'descriptions come from the command and end with the provenance sentence'`: every tool description `startsWith(command.description ?? command.usage)` and `endsWith(PROVENANCE_SENTENCE)`; `buildTool({ ...commands['sources:status'], description: undefined, flagDocs: undefined, flags: { x: 'string' } })` → description starts with `commands['sources:status'].usage`, `properties.x.description === 'x'`.
  - `'callTool rejects a cliOnly flag and malformed arguments before anything runs'`: `callTool(commands['tax:scenario'], { scenario: 'sell-all', prices: '/etc/hosts' })` → `code === 2`, `result.isError === true`, `JSON.parse(text)` deepEqual `{ ok: false, error: 'unknown option: --prices', schemaVersion: 1, usage: commands['tax:scenario'].usage }`; `callTool(commands['sources:status'], [])` → error `'arguments must be an object'`; `callTool(commands['fbar:table'], { year: 2026 })` → error `'--year must be a string'`.
  - `'SERVER_INFO names the server and the package version'`: `SERVER_INFO.name === 'personal-finance-observatory'`; `SERVER_INFO.version === JSON.parse(readFileSync('package.json')).version`.
- [ ] **Step 2: Run** `pnpm exec tsx --test tests/mcp-tools.test.ts`. Expected: FAIL, cannot find module `../lib/mcp/tools`.
- [ ] **Step 3: Extend `Command`** in `lib/cli/common.ts` with `FlagDoc`, `description?`, `flagDocs?`, and add the metadata table above to the five command objects.
- [ ] **Step 4: Implement `lib/mcp/tools.ts`** per the Interfaces block. `SERVER_INFO.version` comes from `import pkg from '@/package.json'`.
- [ ] **Step 5: Run** `pnpm exec tsx --test tests/mcp-tools.test.ts`. Expected: PASS.
- [ ] **Step 6: Run** `pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 7: Commit**

```bash
git add lib/cli/common.ts lib/cli/tax-scenario.ts lib/cli/tax-calendar.ts lib/cli/tax-realized.ts lib/cli/sources-status.ts lib/cli/fbar-table.ts lib/mcp/tools.ts tests/mcp-tools.test.ts
git commit -m "Build the MCP tool registry from the CLI commands

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 3: The `/mcp` route

**Files:**
- Create: `app/mcp/route.ts`
- Test: `tests/mcp-route.test.ts`

**Interfaces:**
- Consumes: `tools`, `findCommand`, `callTool`, `SERVER_INFO` (Task 2); `EXIT` (Task 1); `buildCliFixture`, `runCli`, `AS_OF` (`tests/cli-fixture.ts`).
- Produces:

```ts
export const dynamic = 'force-dynamic'
export async function POST(request: Request): Promise<Response>
export async function GET(): Promise<Response>          // 404 when unconfigured, else 405 with Allow: POST
export { GET as PUT, GET as DELETE, GET as PATCH }
```

Internal, in the route file: `configuredToken(): string | null` (reads `process.env.FINANCE_MCP_TOKEN`; `null` when unset or `length < 32`; when set and short, `console.warn('[mcp] FINANCE_MCP_TOKEN is shorter than 32 characters; the endpoint stays disabled')` once per process via a module-level flag), `authorized(request: Request, token: string): boolean` (`/^Bearer\s+(.+)$/i` on `Authorization`; `timingSafeEqual` on `Buffer.from` of both when lengths are equal, else `false`), `json(status: number, body: unknown): Response` (sets `Content-Type: application/json` and `Cache-Control: no-store`), `empty(status: number): Response` (no body, `Cache-Control: no-store`), `rpcError(id, code, message)`.

`POST` order: `configuredToken()` null → `empty(404)`; `!authorized` → `empty(401)` with `WWW-Authenticate: Bearer`; `await request.json()` throws → `400` `-32700` `id: null`; body is an array, `null`, not an object, `jsonrpc !== '2.0'` or `method` not a string → `400` `-32600` `id: null`; `id` absent or `null` → `empty(202)`; then dispatch:

| `method` | `params` read | `result` / error |
| --- | --- | --- |
| `initialize` | `protocolVersion` | `{ protocolVersion, capabilities: { tools: {} }, serverInfo: SERVER_INFO, instructions }` where `protocolVersion` is the client's when it is `2025-03-26` or `2025-06-18`, else `2025-06-18`; `instructions` is exactly `Read-only tools over the Personal Finance Observatory CLI; every result carries provenance and is not advice. See docs/operations/mcp.md.` |
| `ping` | none | `{}` |
| `tools/list` | none | `{ tools }` (no `nextCursor`) |
| `tools/call` | `name`, `arguments` | `params` not an object or `name` not a string → `-32602 'invalid params'`; `findCommand(name)` undefined → `-32602 'unknown tool: <name>'` (name sanitized as in the log line); else `callTool(command, arguments).result`, HTTP `200` |
| anything else | | `-32601 'method not found'` |

The `tools/call` log line (both the known-tool and unknown-tool cases) is written exactly once per call after the handler returns, per the Decisions section: `[mcp] tool=<name> ms=<Math.round(performance.now() - start)> ok=<bool>` + ` error=<usage|refresh-in-progress|error|unknown-tool>` when not ok.

- [ ] **Step 1: Write the failing test** `tests/mcp-route.test.ts`. Setup at module top: `const fixture = buildCliFixture()`; capture `before = { db: sha(fixture.dbPath), dbMtime, policy: sha(fixture.policyPath), policyMtime }`; delete every `STOCK_*` key from `process.env`; `Object.assign(process.env, fixture.env)`; `const TOKEN = 'synthetic-mcp-token-0123456789abcdef-xyz'` (40 characters); `const routeModule = import('../app/mcp/route')`, `const registry = import('../lib/mcp/tools')`, `const cli = import('../lib/cli/commands')` (dynamic, after the env copy). `test.beforeEach(() => { process.env.FINANCE_MCP_TOKEN = TOKEN })`. Helpers:

```ts
function request(body: unknown, { token = TOKEN as string | null, method = 'POST', raw }: { token?: string | null; method?: string; raw?: string } = {}): Request
// http://localhost/mcp; content-type application/json; Authorization: Bearer <token> unless token is null; body = raw ?? JSON.stringify(body), none for GET
const rpc = (method: string, params?: unknown, id: number | string | null = 1) => ({ jsonrpc: '2.0', id, method, params })
async function post(body: unknown, opts?): Promise<{ res: Response; json: any }>   // json is null for empty bodies
async function callTool(name: string, args?: unknown): Promise<{ res: Response; result: any; parsed: any }>  // parsed = JSON.parse(result.content[0].text)
const PARITY: [tool: string, args: Record<string, unknown>, argv: string[]][] = [
  ['tax_scenario', { scenario: 'sell-all', 'as-of': AS_OF }, ['tax:scenario', '--scenario', 'sell-all', '--as-of', AS_OF]],
  ['tax_scenario', { scenario: 'date-shift', 'as-of': AS_OF, 'sell-date': '2026-12-01' }, ['tax:scenario', '--scenario', 'date-shift', '--as-of', AS_OF, '--sell-date', '2026-12-01']],
  ['tax_calendar', { 'as-of': AS_OF }, ['tax:calendar', '--as-of', AS_OF]],
  ['tax_realized', { since: '2026-01-01', until: '2026-06-30' }, ['tax:realized', '--since', '2026-01-01', '--until', '2026-06-30']],
  ['tax_realized', { since: '2026-01-01', 'include-gold': true }, ['tax:realized', '--since', '2026-01-01', '--include-gold']],
  ['sources_status', {}, ['sources:status']],
  ['fbar_table', { year: '2025' }, ['fbar:table', '--year', '2025']],
  ['fbar_table', { year: '2025', csv: true }, ['fbar:table', '--year', '2025', '--csv']],
]
const MINIMAL: Record<string, Record<string, unknown>> = { tax_scenario: { scenario: 'sell-all' }, tax_calendar: {}, tax_realized: { since: '2026-01-01' }, sources_status: {}, fbar_table: { year: '2025' } }
```

  Tests, in this order:
  - `'without a configured token every method answers 404 with an empty body'`: `delete process.env.FINANCE_MCP_TOKEN`; `post(rpc('initialize'))` → `404`, `await res.text() === ''`; `GET()` → `404`; set token to `'a'.repeat(31)` with `console.warn` replaced by a collector for the scope: two `post(rpc('ping'))` → both `404`, collector has exactly one entry containing `FINANCE_MCP_TOKEN`; restore `console.warn`.
  - `'a missing or wrong bearer answers 401 with WWW-Authenticate: Bearer'`: `token: null` → `401`, `res.headers.get('www-authenticate') === 'Bearer'`, body `''`; `token: TOKEN.slice(0, -1) + 'Z'` → `401`; `token: 'short'` → `401`; raw header `Basic abc` → `401`.
  - `'GET, PUT and DELETE answer 405 when the token is configured'`: `GET()`, `PUT()`, `DELETE()` → `405`, `allow === 'POST'`, `cache-control === 'no-store'`.
  - `'a body that is not JSON answers -32700; a batch or a non-request answers -32600'`: `raw: '{not json'` → `400`, `json.error.code === -32700`, `json.id === null`, `json.jsonrpc === '2.0'`; `[rpc('ping')]` → `400`, `-32600`; `raw: 'null'` → `-32600`; `{ id: 1, method: 'ping' }` (no `jsonrpc`) → `-32600`.
  - `'a notification answers 202 with no body and runs nothing'`: with `console.log` collected: `post({ jsonrpc: '2.0', method: 'notifications/initialized' })` → `202`, text `''`; `post({ jsonrpc: '2.0', method: 'tools/call', params: { name: 'sources_status' } })` → `202`; `post(rpc('ping', undefined, null))` → `202`; collector has no entry containing `[mcp] tool=`.
  - `'initialize negotiates the protocol version and names the server'`: for `['2025-03-26', '2025-06-18']` the result echoes it; for `'2024-11-05'` and for a missing `params` → `'2025-06-18'`; `result.capabilities` deepEqual `{ tools: {} }`; `result.serverInfo.name === 'personal-finance-observatory'`; `result.serverInfo.version === JSON.parse(readFileSync('package.json', 'utf8')).version`; `result.instructions` includes `docs/operations/mcp.md`; `res.headers.get('content-type')` starts with `application/json`; `cache-control === 'no-store'`.
  - `'ping answers an empty object and echoes the id'`: `rpc('ping', undefined, 1)` → `json.result` deepEqual `{}` and `json.id === 1`; id `0` → `200` with `json.id === 0` (not `202`); id `'abc'` → `json.id === 'abc'`.
  - `'tools/list equals the registry and names every command'`: `json.result.tools` deepEqual `(await registry).tools`; names deepEqual `Object.keys((await cli).commands).map(n => n.replace(/:/g, '_'))`; `!('nextCursor' in json.result)`.
  - `'tools/call returns the envelope the CLI prints'`: for each `PARITY` row: `res.status === 200`, `result.isError === false`, `result.content.length === 1`, `content[0].type === 'text'`; `expected = runCli(fixture, [...argv, '--json']).json`; delete `generatedAt` from both; for `sources_status` also pull `lastPush.ageHours` out of both and assert `Math.abs(a - b) < 0.2`; `assert.deepEqual(parsed, expected)`. Then `callTool('sources_status')` with `arguments` omitted → `isError === false`, `parsed.ok === true`.
  - `'prices is CLI-only: tax_scenario rejects it as an unknown argument'`: write `path.join(fixture.dir, 'quotes.json')` with `{ asOf: '2026-06-15T13:00:00Z', quotes: { AAA: 300 } }`; `callTool('tax_scenario', { scenario: 'sell-all', 'as-of': AS_OF, prices: <that path> })` → `200`, `isError === true`, `parsed` deepEqual `{ ok: false, error: 'unknown option: --prices', schemaVersion: 1, usage: commands['tax:scenario'].usage }`; the `tax_scenario` entry of `tools` has no `prices` property.
  - `'invalid arguments answer an isError result quoting the usage line'`: all HTTP `200`, `isError === true`, `parsed.ok === false`, `parsed.schemaVersion === 1`, `parsed.usage === <command usage>`: `tax_scenario` `{ scenario: 'sell-everything' }`; `tax_realized` `{}` (error matches `/--since/`); `tax_realized` `{ since: 2026 }` (error `'--since must be a string'`); `fbar_table` `{ year: '2025', csv: 'yes' }` (error `'--csv must be true or false'`); `sources_status` with `arguments: []` (error `'arguments must be an object'`); `tax_scenario` `{ scenario: 'sell-all', 'as-of': '2026-02-30' }` (error matches `/--as-of must be a date/`).
  - `'an unknown tool answers -32602; an unknown method -32601'`: `tools/call` `{ name: 'holdings_list' }` → `200`, `json.error.code === -32602`; `tools/call` without `params` → `-32602`; `resources/list` → `-32601`; `json.id === 1` on each.
  - `'a held refresh lock makes every tool an isError refresh-in-progress result'`: `mkdirSync(fixture.lockPath)`, write `pid` = `process.pid`; for each `[name, args]` of `Object.entries(MINIMAL)`: `200`, `isError === true`, `parsed` deepEqual `{ ok: false, error: 'refresh-in-progress', schemaVersion: 1 }`; `rmSync(fixture.lockPath, { recursive: true })`; then `callTool('sources_status', {})` → `isError === false`.
  - `'a missing database is an isError result, not a protocol error'`: `renameSync(fixture.dbPath, fixture.dbPath + '.away')`; `callTool('tax_calendar', {})` → `200`, `isError === true`, `parsed.error` matches `/no database at/`, `'error' in json.result === false` (it is a result, not a JSON-RPC error); `renameSync` back.
  - `'one log line per call names the tool and never an argument value'`: with `console.log` collected: `callTool('tax_realized', { since: '2026-01-01' })` → exactly one entry matching `/^\[mcp\] tool=tax_realized ms=\d+ ok=true$/`; `callTool('tax_realized', { since: 'zz-not-a-date' })` → one entry matching `/^\[mcp\] tool=tax_realized ms=\d+ ok=false error=usage$/` and not containing `zz-not-a-date`; `callTool('nope')` → one entry matching `/ok=false error=unknown-tool$/`; create the lock again (`mkdirSync` + `pid`), `callTool('sources_status', {})` → one entry ending `error=refresh-in-progress`, then `rmSync` the lock.
  - `'the database and the policy are byte-for-byte unchanged after the whole run'` (last in the file): `sha(fixture.dbPath) === before.db`, `statSync(fixture.dbPath).mtimeMs === before.dbMtime`, same for the policy.
- [ ] **Step 2: Run** `pnpm exec tsx --test tests/mcp-route.test.ts`. Expected: FAIL, cannot find module `../app/mcp/route`.
- [ ] **Step 3: Implement `app/mcp/route.ts`** per the Interfaces block and the dispatch table. The route does not check `config.finance.mode`: sample mode serves the endpoint when the token is set (spec, Authentication).
- [ ] **Step 4: Run** `pnpm exec tsx --test tests/mcp-route.test.ts`. Expected: PASS.
- [ ] **Step 5: Run** `pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 6: Commit**

```bash
git add app/mcp/route.ts tests/mcp-route.test.ts
git commit -m "Serve the read-only CLI commands over an MCP route

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 4: Masking assertion over every tool result

**Files:**
- Test: `tests/mcp-route.test.ts` (one test added before the byte-unchanged test)

**Interfaces:**
- Consumes: `callTool`, `PARITY`, `MINIMAL` helpers from Task 3.
- Produces: the test helper `digitRunOffenders(value: unknown, key?: string): string[]`, local to the test file.

`digitRunOffenders` walks objects and arrays, carrying each property name as `key`. For a string: return `[]` when `/(Path|Sha256)$/.test(key)`; otherwise blank out, in this order, ISO dates and timestamps `/\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?/g`, compact dates `/\b(19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\b/g`, eight-hex tokens with at least one letter `/\b(?=[0-9a-f]*[a-f])[0-9a-f]{8}\b/g`, years `/\b(19|20)\d{2}\b/g`; then report `` `${key}: ${value}` `` when `/\d{5,}/.test(remaining)`. Numbers, booleans and `null` are never reported.

- [ ] **Step 1: Write the test** `'no string value in any tool result carries a digit run of five or more'`: the call set is every `PARITY` row plus `tax_scenario` with `{ scenario, 'as-of': AS_OF }` for `lt-now`, `wait-lt`, `harvest`, `filing-compare`; for each, `isError === false` and `assert.deepEqual(digitRunOffenders(parsed), [], name)`. Add a self-check on the helper so an exemption cannot silently widen: `digitRunOffenders({ a: 'x-12345' })` deepEqual `['a: x-12345']`; `digitRunOffenders({ a: '20260610' })`, `({ a: '2026-06-15T10:00:00.000Z' })`, `({ a: 'deadbeef' })`, `({ dbPath: '/tmp/1234567' })` each deepEqual `[]`; `digitRunOffenders({ a: '12345678' })` deepEqual `['a: 12345678']` (eight digits are not a hash prefix); `digitRunOffenders({ a: 'example-checking-****-20260501-20260531.pdf' })` deepEqual `[]`.
- [ ] **Step 2: Run** `pnpm exec tsx --test tests/mcp-route.test.ts`. Expected: PASS. If a tool result is reported, the fix is in that command's output in `lib/cli/` (mask or drop the field), never a new exemption; record the field in the commit message.
- [ ] **Step 3: Commit**

```bash
git add tests/mcp-route.test.ts
git commit -m "Assert no tool result string carries an unmasked digit run

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 5: Operations page and inventory

**Files:**
- Create: `docs/operations/mcp.md`
- Modify: `docs/architecture/compatibility-inventory.md:21` (add a row after `CLI`)
- Modify: `docs/operations/legacy-stock-operations.md:744` (one sentence after the `--json` paragraph of "Read-only CLIs")
- Modify: `.env.example:110` (one commented block after `FINANCE_ACCESS_NOTICE`)

**Interfaces:**
- Consumes: tool names and `flagDocs` from Task 2 (the tools table in the page must match `tools/list`); the status table from Task 3.

`docs/operations/mcp.md` sections, in order, in the tone of `docs/operations/private-web-access.md` (plain statements of what is enforced and by what, no promotional copy):

1. **Title and status line:** `# Read-only MCP endpoint`; one paragraph: a second transport for the five read-only CLI commands at `POST /mcp` in the app; disabled wherever `FINANCE_MCP_TOKEN` is unset; reachable only through the owner-only gateway from approved devices (link `private-web-access.md`); merging the code enables nothing.
2. **Enabling on a host:** `FINANCE_MCP_TOKEN` in the host's `.env.local`, at least 32 characters, generated locally (`openssl rand -hex 32` as the example), host-owned like `tax-policy.json` and never carried by `scripts/push-sources.sh`; restart under the normal redeploy procedure; a shorter value leaves the endpoint disabled and writes one warning to `logs/observatory.out.log`. Sample mode honors the same variable for local exercise against the synthetic database.
3. **Clients:** the exact line from the spec, `claude mcp add --transport http observatory https://<finance host>/mcp --header "Authorization: Bearer <token>"`; the Claude Desktop entry for `claude_desktop_config.json` as a stdio bridge, `{"mcpServers": {"observatory": {"command": "npx", "args": ["-y", "mcp-remote", "https://<finance host>/mcp", "--header", "Authorization: Bearer <token>"]}}}`, with the sentence that the server contract is only the URL and the header, so any bridge that forwards both works and the bridge is the client's choice; a `curl` `initialize` example with `<finance host>` and `<token>`.
4. **Tools:** a table of the five tools, each argument with its type and description copied from `flagDocs`, and the note that `tax_scenario` has no `prices` argument over MCP and prices from the stored snapshot.
5. **Result contract:** every `tools/call` result is one text content item holding the CLI's JSON envelope: `ok`, `schemaVersion` (`1`), `generatedAt`, `provenance` (database, policy file hash, price and FX dates, disclaimer); `isError: true` with `error: "refresh-in-progress"` while a refresh holds the lock (retry later, as the subprocess wrapper does); usage errors carry a `usage` field; `initialize` negotiates `2025-03-26` or `2025-06-18`.
6. **What it never returns:** document bytes, evidence downloads, unmasked account identifiers, saved plans, settings, anything written; no write tool exists; the status table from Task 3 as a short list (404 / 401 / 405 / 202).
7. **Compatibility:** the CLI, its envelope and exit codes are unchanged; the subprocess wrapper in the trading-skills repository keeps working; MCP is additive.
8. **Acceptance on the operating host:** the rollout step 2 list from the spec as a checklist: `initialize` and `tools/list` from an approved laptop, each tool once with its duration from the log line (two seconds is the threshold for the child-process follow-up), `sources_status` against the terminal CLI, 403 from an unapproved address, 401 without the token, the gateway passes `Authorization` and a POST body and its proxy timeout covers the slowest tool; record the result in `installation-status.md`.

Inventory row to add: `| mcp | MCP clients on approved devices → app route | `POST /mcp`, [registry](../../lib/mcp/tools.ts), `FINANCE_MCP_TOKEN` in the host's ignored `.env.local`; never source-pushed | Application operator | Route, registry and masking tests | Additive to the CLI envelope; disabled until the token is set |`.

Sentence for `legacy-stock-operations.md`: `The same five commands are served as MCP tools at `/mcp` when a host sets `FINANCE_MCP_TOKEN`; see [the MCP endpoint](mcp.md).`

`.env.example` block: `# Read-only MCP endpoint at /mcp for approved devices. Unset keeps it disabled;` / `# at least 32 characters; host-owned, never pushed. See docs/operations/mcp.md.` / `# FINANCE_MCP_TOKEN=`.

- [ ] **Step 1: Write** `docs/operations/mcp.md` with the eight sections above, then the inventory row, the sentence and the `.env.example` block.
- [ ] **Step 2: Verify** the page against the code: `pnpm exec tsx -e "import('./lib/mcp/tools').then(m => console.log(JSON.stringify(m.tools, null, 1)))"` and compare every tool and argument name in the page's table with the output. Expected: identical names and descriptions.
- [ ] **Step 3: Verify** no Hangul and no placeholder left unfilled: `rg -n '\p{Hangul}' docs/operations/mcp.md .env.example docs/architecture/compatibility-inventory.md docs/operations/legacy-stock-operations.md; echo "exit $?"`. Expected: `exit 1` for the first three files; `legacy-stock-operations.md` already holds Korean as quoted data in other sections, so only the new sentence is checked there. Confirm every relative link in the page resolves with `ls` on each target.
- [ ] **Step 4: Run** `pnpm typecheck && pnpm test`. Expected: PASS (docs only; confirms nothing else moved).
- [ ] **Step 5: Commit**

```bash
git add docs/operations/mcp.md docs/architecture/compatibility-inventory.md docs/operations/legacy-stock-operations.md .env.example
git commit -m "Document the MCP endpoint for approved devices

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

## Final verification

- [ ] Run `pnpm typecheck && pnpm test && pnpm lint && pnpm ui:guardrails && pnpm build`. Expected: all pass; if `pnpm lint` fails on files this change does not touch in a `.claude/worktrees` checkout, run it once from a normal checkout before opening the PR.
- [ ] Confirm `git diff main --stat` lists no file under `deploy/`, no change to `scripts/push-sources.sh` or `config.ts`.
- [ ] Confirm `git log main..HEAD` messages and `git diff main` contain no Hangul, no token-like value and no owner figure: `git diff main | rg -n '^\+.*\p{Hangul}'` and `git log main..HEAD --format=%B | rg -n '\p{Hangul}'` both print nothing.
- [ ] PR body: effects only, one line per paragraph, no amounts, dates or identifiers from the owner's data; state that merging enables nothing and that setting the token is a separately authorized host change.

## Self-review

- **Spec coverage:** shared core (Task 1); registry naming, description fallback, schema generation, `format: date`, `--json`/`--help` hidden, `cliOnly` with `prices`, handler result shape and `isError` on the lock (Task 2); every row of the route table, statelessness, headers, per-request token with `timingSafeEqual`, 32-character floor with one warning, sample mode, log line without argument values (Task 3); masking assertion with the named exemptions (Task 4); `docs/operations/mcp.md` contents, inventory listing, no change to deploy or push (Task 5). Rollout step 2 and the stdio wrapper are operations and follow-ups, not code in this plan.
- **Type consistency:** `executeCommand(command, input)` and `checkFlags` (Task 1) are what `callTool` consumes (Task 2); `tools`, `findCommand`, `callTool`, `SERVER_INFO` (Task 2) are what the route and its test consume (Task 3); the Task 3 helpers `PARITY`, `MINIMAL`, `callTool` are reused by Task 4.
- **Proportion:** the plan fixes signatures, copy, the dispatch table, test names and assertions; bodies are left to the implementer.
