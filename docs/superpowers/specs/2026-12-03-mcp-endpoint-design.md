# Read-only MCP endpoint over the Observatory CLI

Status: design for review. Item 2 of the [Sure reference review](../../product/sure-reference-review-2026-12-03.md). Read-only. Merging the code does not enable the endpoint anywhere; enabling it on the operating host is a configuration change with its own authorization.

## Why

Agents that need a figure from this app run one of its read-only CLIs (`tax:scenario`, `tax:calendar`, `tax:realized`, `sources:status`, `fbar:table`) and quote the JSON envelope: `schemaVersion`, `generatedAt`, a `provenance` block naming the database, policy file, price and FX dates, and a disclaimer. That contract is consumed today by a subprocess wrapper in another repository on the same host. A client that is not a shell on that host (Claude Desktop or Claude Code on the laptop, a Hermes agent elsewhere on the tailnet) has no way to ask the same questions, so figures get retyped into chats.

Sure solves this with an MCP endpoint that exposes the same tool registry its assistant uses, authenticated with OAuth or a static bearer token, with a transient context per request and `dry_run` on anything that could write. The protocol choice and the guardrails transfer. Sure's registry does not: the Observatory's answers must carry provenance and must refuse during a refresh, which the CLI envelope already guarantees. So the endpoint is a second transport for the existing commands, not a new set of readers.

## Goals

- Any MCP client with a bearer token can call every read-only CLI command as a tool and receive the exact envelope the CLI prints.
- One command registry serves both transports; adding a CLI command adds a tool.
- The refresh lock, read-only database handle, provenance and masking behave identically over MCP and the terminal.
- No new process, port, LaunchDaemon or gateway rule: the endpoint is a route in the existing Next.js app, bound to loopback and reached through the owner-only gateway like every other page.

## Non-goals and anti-goals

- No write tool of any kind in this design, dry-run or otherwise. Saved plans, settings, confirmations and imports stay on their existing paths.
- No OAuth, dynamic client registration, session cookies or user accounts. One static token, host-owned.
- No tool that returns document bytes, evidence downloads or unmasked identifiers. Sure never returns a document over MCP; neither does this.
- No streaming (SSE), resources, prompts or sampling. Three JSON-RPC methods plus `ping`.
- No in-app assistant, no LLM call, no dependency on an AI provider.
- Not reachable from the public internet: the gateway's device allowlist is the network boundary, and claude.ai's hosted integrations therefore cannot use it. Claude Code and Claude Desktop on an approved device can.

## Approaches considered

- **A. A JSON-RPC route in the Next.js app, hand-written, three methods** — picked. Sure's controller is about this size. The route runs in the app process, so it inherits the loopback binding, the gateway allowlist, the environment and the read-only adapters, and needs no supervision of its own. No new dependency.
- **B. A stdio MCP server using the official SDK**, started by the client (`ssh ops-host pnpm mcp`). Simplest security story, but only a shell client can start it, Claude Desktop would need an ssh wrapper per machine, and it is a second process with its own toolchain path to keep right. Can be added later as a twenty-line wrapper over the same registry if a stdio client appears.
- **C. A separate HTTP daemon with the SDK on another loopback port.** Another LaunchDaemon, plist, log pair, gateway path rule and health check for no capability the route lacks. Rejected.

## Design

### Shared execution core

`lib/cli/common.ts` gains `executeCommand(command, argv | flags, io?) → { code, envelope }` extracted from `runCli`, so the terminal and the route share one path: flag validation, the refresh-lock check (`{ ok: false, error: 'refresh-in-progress' }`, exit code 3), `openContext()` with the read-only database, `command.run`, the success envelope `{ ok: true, schemaVersion, generatedAt, ...body }`, and `conn.close()` in `finally`. `runCli` becomes the terminal printer around it. Behavior of every existing CLI test stays byte-identical.

### Tool registry

`lib/mcp/tools.ts` builds the tool list from `commands` in `lib/cli/commands.ts`:

- Tool name: the command name with `:` replaced by `_` (`tax_scenario`, `sources_status`, `fbar_table`, and `sources_calendar` once the companion design lands).
- Description: a new optional `description` field on `Command` (one sentence; falls back to the `usage` line), plus the standing sentence that results carry provenance and are not advice.
- Input schema: a JSON Schema object generated from `Command.flags`, `string` or `boolean` per flag, `additionalProperties: false`, with per-flag descriptions supplied by a new optional `flagDocs` on `Command` (falls back to the flag name). Date flags declare `format: date`. `--json` and `--help` are not exposed.
- CLI-only flags: a flag whose `flagDocs` entry carries `cliOnly: true` is omitted from the schema and rejected by the handler as an unknown argument. `tax:scenario --prices` is the one such flag today: it names a file on the server, `readPriceFile` reads it with `fs.readFileSync` and surfaces the parser's message in the usage error, so over the network it would let a token holder probe and partially read any file the service account can read. Over MCP, `tax_scenario` prices from the stored snapshot only.
- Handler: `executeCommand(command, flags)`; the result is `{ content: [{ type: 'text', text: JSON.stringify(envelope) }], isError: !envelope.ok }`. The refresh lock is therefore an `isError` result with `error: 'refresh-in-progress'`, not a protocol error, so a client can retry later exactly as the subprocess wrapper does.

A test pins that the tool list equals the command registry and that each tool's schema properties equal the command's flags minus `json`, `help` and the `cliOnly` flags, so a command cannot exist on one transport and not the other and a flag cannot leak onto the network by default.

Execution is in-process and synchronous, as `Command.run` is today (better-sqlite3 and `fs` are synchronous). This is the same class of work the app's server components already do on every page render through the same adapters, so a tool call adds no new kind of blocking, only another caller. The log line records the duration; the rollout acceptance measures each tool on the real database, and a tool that takes longer than two seconds there is the trigger for the follow-up of running `executeCommand` in a child process.

### Route

`app/mcp/route.ts`, `export const dynamic = 'force-dynamic'`:

| Request | Response |
| --- | --- |
| Token not configured | `404` with an empty body; the endpoint does not exist on this installation |
| Missing or wrong `Authorization: Bearer` | `401`, `WWW-Authenticate: Bearer` |
| `GET`, `PUT`, `DELETE` | `405` |
| Body not JSON, or a JSON array (batch) | JSON-RPC `-32700` / `-32600` |
| Notification (no `id`) | `202` with an empty body; a `tools/call` sent as a notification does not run |
| `initialize` | `protocolVersion` negotiated from the client's (accept `2025-03-26` and `2025-06-18`, answer with the client's when supported, else the newest supported), `capabilities: { tools: {} }`, `serverInfo: { name: 'personal-finance-observatory', version }` where version is the package version and the git commit when the build exposes it |
| `ping` | `{}` |
| `tools/list` | the registry, no pagination |
| `tools/call` | the handler result; unknown tool `-32602`; arguments failing the schema → an `isError` result quoting the usage line |
| Any other method | `-32601` |

Stateless: no `Mcp-Session-Id`, no server-to-client stream. Responses are `application/json`, `Cache-Control: no-store`.

### Authentication

- `FINANCE_MCP_TOKEN` in the host's `.env.local`, read from `process.env` by the route on every request (not through the `config` constant, which is evaluated once at import). At least 32 characters, otherwise the route treats the token as unset (404) and logs one configuration warning per process on the first request that hits it. Never pushed by `push-sources.sh`; listed in the compatibility inventory as host-owned like `tax-policy.json`.
- Comparison is constant-time (`crypto.timingSafeEqual` on equal-length buffers).
- Sample mode honors the same variable so the endpoint can be exercised locally against the synthetic database.
- The route adds no rate limiting of its own in this design; the gateway allowlist and the single-owner token are the boundary. A per-process token bucket is a follow-up if the log shows a need.

### Logging and masking

One structured line per call to the app's standard log: tool name, duration, `ok`, the error code when any. Argument values are not logged.

The endpoint adds no masking of its own and exposes nothing the CLI does not already print: account labels come from the gitignored account map at ingest time, and `maskFileName` applies to file names in `sources:status`. The masking test therefore checks the envelopes, not a masking layer: over every tool's sample-fixture result, no JSON **string** value contains a digit run of five or more, except `YYYY-MM-DD`, `YYYYMMDD` (the date `maskFileName` keeps in file names) and `YYYY` tokens, eight-hex-character hash prefixes, and the values of keys ending in `Path` or `Sha256` in the provenance block. Numeric JSON values (amounts) are not strings and are not checked. If a future command returns a raw account number, this test is what fails.

### Clients

`docs/operations/mcp.md` (new) explains, for an approved device over the tailnet:

```bash
claude mcp add --transport http observatory https://<finance host>/mcp --header "Authorization: Bearer <token>"
```

and the equivalent Claude Desktop configuration, lists the tools with their arguments, repeats the envelope contract (`schemaVersion`, `provenance`, `refresh-in-progress`), and states what the endpoint will never return. It also records that the subprocess wrapper in the trading-skills repository keeps working unchanged; MCP is additive.

### Compatibility

- The CLI envelope, exit codes and `schemaVersion: 1` do not change. `executeCommand` is a refactor with the existing CLI test suite as its oracle.
- `Command` gains optional `description` and `flagDocs` (per flag: `description`, `cliOnly?`); existing commands compile without them.
- No change to `deploy/`, the plist, the gateway or `push-sources.sh`. Enabling the endpoint is: set the variable on the host, restart the app under the normal redeploy procedure, verify from an approved device, and record the acceptance.

## Tests

- Route: its own test file. `buildCliFixture` from `tests/cli-fixture.ts` writes the database, policy and price files and returns the `env` record it uses for child processes; the route test copies that record into `process.env` (the fixture has no in-process mode today), then dynamically imports the route and the registry so that `config` is evaluated against the fixture paths. The token is set and cleared on `process.env` per case. Cases: token unset → 404; short token → 404; wrong token → 401; `initialize` negotiation for both versions and an unsupported one; `ping`; `tools/list` equals the registry and the command names; each tool's `tools/call` result parses to the same object the CLI child process prints with `--json` (compared with `generatedAt` removed; `tax_scenario` without `--prices`); `prices` passed to `tax_scenario` → `isError` unknown argument; invalid arguments → `isError` with the usage line; unknown tool → `-32602`; notification → 202; batch → `-32600`; `GET` → 405; a held refresh lock → `isError` with `refresh-in-progress` on every tool; database and policy bytes unchanged after the whole run.
- Registry: tool names, schemas and descriptions derived from `commands`; `additionalProperties: false`; no `json`, `help` or `cliOnly` property.
- Masking: the string-value digit-run assertion over every tool's sample result, as defined above.
- Refactor: the full existing CLI suite passes unchanged after `executeCommand` is extracted.
- Repository checks: `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm ui:guardrails`, `pnpm build`.

## Rollout

1. Merge the code; nothing changes on any installation because the token is unset.
2. Separately authorized: set `FINANCE_MCP_TOKEN` on the operating host, redeploy, call `initialize` and `tools/list` from an approved laptop with Claude Code, call every tool once and note its duration from the log line (two seconds is the threshold for the child-process follow-up), confirm `sources_status` matches the terminal CLI, confirm an unapproved source address still receives 403 from the gateway and that `/mcp` without the token receives 401. The gateway configuration lives outside this repository, so this step is also where it is confirmed that the gateway passes the `Authorization` header and a POST body to `/mcp` and that its proxy timeout covers the slowest tool; a change there, if needed, is a gateway change with its own authorization. Record the acceptance in the installation status.
3. Later, if wanted: a stdio wrapper over the same registry (approach B) and read commands for holdings and net worth as new CLI commands, which then appear as tools with no route change.

## Left to the builder

Where the version string comes from when no git commit is exposed; the exact log line format; whether `initialize` echoes `instructions` text (proposal: one sentence pointing at `docs/operations/mcp.md`); the test helper for constructing `Request` objects.

## Decisions taken while writing

Calls made by the author after the builder check, open to correction:

- `tax:scenario --prices` is CLI-only over MCP (a server-side file path is not an argument a network client should supply). Over MCP the tool prices from the stored snapshot. If a client needs scenario prices it does not have on the server, that is a new argument shape (inline quotes), not this flag.
- In-process synchronous execution is accepted for the first version because page renders already do the same synchronous reads; the two-second threshold on the real database decides whether a child-process executor follows.
- The token is read per request from `process.env`, not through the `config` constant, so that the route can be tested in-process and so that unsetting it on the host takes effect at the next restart without a code path for "configured but invalid".
- The masking test is a check on envelope string values with named exemptions, not a masking layer, because the CLI has none beyond `maskFileName` and the alias guarantee is operational (the account map).
- Gateway behavior for a non-browser client is an acceptance item in the rollout, not a code change here, because the gateway configuration is kept outside this repository.
