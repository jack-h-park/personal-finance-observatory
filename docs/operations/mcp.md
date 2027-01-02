# Read-only MCP endpoint

The app serves the five read-only CLI commands a second way: as Model Context Protocol tools at `POST /mcp`. The endpoint is disabled wherever `FINANCE_MCP_TOKEN` is unset. Where it is set, the endpoint is reachable only through the owner-only finance gateway from approved devices, the same restriction that covers the rest of the finance website (see [private web access](private-web-access.md)). Merging this code enables nothing; setting the token on a host is a separately authorized host change.

## Enabling on a host

- Set `FINANCE_MCP_TOKEN` in the host's `.env.local`. The value must be at least 32 characters. Generate it locally, for example with `openssl rand -hex 32`, and never commit it.
- The token is host-owned, like `tax-policy.json`: `scripts/push-sources.sh` never carries `.env.local`, so a source push cannot set, change or remove it.
- Restart the app under the normal redeploy procedure (`make redeploy`). The route reads the variable on every request, so removing it and restarting turns the endpoint off.
- A value shorter than 32 characters leaves the endpoint disabled and writes one warning, `[mcp] FINANCE_MCP_TOKEN is shorter than 32 characters; the endpoint stays disabled`, to the service's error log (`logs/observatory.err.log`).
- Sample mode honors the same variable, so the endpoint can be exercised locally against the synthetic database.

## Clients

Claude Code:

```bash
claude mcp add --transport http observatory https://<finance host>/mcp --header "Authorization: Bearer <token>"
```

Claude Desktop, as a stdio bridge in `claude_desktop_config.json`:

```json
{"mcpServers": {"observatory": {"command": "npx", "args": ["-y", "mcp-remote", "https://<finance host>/mcp", "--header", "Authorization: Bearer <token>"]}}}
```

The bridge process receives the token and forwards it on every request, so it runs only on an approved device.

The server contract is only the URL and the `Authorization` header. Any bridge that forwards both works; which bridge to use is the client's choice.

A manual `initialize` request:

```bash
curl -sS https://<finance host>/mcp \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"0"}}}'
```

The response names the server `personal-finance-observatory` with the `package.json` version and carries `instructions` that point back to this page.

## Tools

Each tool is one CLI command, with `:` replaced by `_` in its name. The arguments are the command's flags without the leading `--`; the schema is built from the same command registry (`lib/mcp/tools.ts`), so the flags, their checks and the output are the CLI's. Every tool description ends with the sentence: "Results carry provenance (database, policy file, price and FX dates) and are estimates under the stated inputs, not advice."

| Tool | Description | Argument | Type | Argument description |
|---|---|---|---|---|
| `tax_scenario` | Estimated US and Korea tax on a set of US sales under a named scenario. | `scenario` | string | One of lt-now, wait-lt, sell-all, harvest, filing-compare, date-shift. |
| | | `as-of` | string (date) | Valuation and default sale date, YYYY-MM-DD; defaults to today in America/Los_Angeles. |
| | | `sell-date` | string (date) | Sale date for date-shift, YYYY-MM-DD. |
| | | `tickers` | string | Comma-separated tickers to restrict the sale set. |
| | | `filing` | string | us-only or us-kr. |
| `tax_calendar` | Open wash-sale windows, recent dividend reinvestment and cash-account settlement limits. | `as-of` | string (date) | Reference date, YYYY-MM-DD; defaults to today in America/Los_Angeles. |
| `tax_realized` | US realized lots in a date range with the source of each figure. | `since` | string (date) | First sale date, YYYY-MM-DD; required. |
| | | `until` | string (date) | Last sale date, YYYY-MM-DD; defaults to today. |
| | | `include-gold` | boolean | Add physical gold sales as collectibles. |
| `sources_status` | Age of the last source push, newest file per folder and what the coverage reminder says is due. | none | | |
| `sources_calendar` | Month-by-month statement coverage per account from parser-declared periods and reviewed confirmations. | `months` | string | Window length in months: 12, 24 or 36; defaults to 24. |
| | | `group` | string | Restrict rows to one group: investments, bankCma or crypto. |
| `fbar_table` | Each foreign account's maximum value in a calendar year with how it was found. | `year` | string | Four-digit calendar year; defaults to the last complete year. |
| | | `csv` | boolean | Also return the table as a CSV string in the csv field. |

`tax_scenario` has no `prices` argument over MCP: the CLI's `--prices` reads a local file, so the tool always prices from the stored snapshot. The schemas set `additionalProperties: false`; an unknown argument is a usage error. Omitted or `null` arguments run the tool as an empty object, `{}`; an array or any other non-object is a usage error, `arguments must be an object`.

## Result contract

- Every `tools/call` result is one text content item holding the CLI's JSON envelope, unaltered: `ok`, `schemaVersion` (`1`), `generatedAt`, and `provenance` (database path and build time, policy file hash and mtime, price source and date, FX dates, Korea credit mode, disclaimer).
- `isError` is `true` whenever the envelope's `ok` is `false`.
- While a refresh holds `.refresh.lock`, the result is `isError: true` with `error: "refresh-in-progress"`. Retry later, as the subprocess wrapper does on exit code 3.
- A usage error also carries a `usage` field with the command's usage line, so the caller can correct the call.
- `initialize` negotiates protocol version `2025-03-26` or `2025-06-18`; any other requested version is answered with `2025-06-18`. The server is stateless: no sessions, no streaming, no resources or prompts.
- Each `tools/call` writes one line to `logs/observatory.out.log`: `[mcp] tool=<name> ms=<n> ok=<true|false>`, followed by ` error=<usage|refresh-in-progress|error|unknown-tool|internal>` when it fails (`internal` is a result that could not be serialized, answered as JSON-RPC `-32603`). The line never contains an argument value. A `tools/call` with no `params` or a non-string `name` is answered `-32602` and writes no line.

## What it never returns

The endpoint never returns document bytes, evidence downloads, unmasked account identifiers, saved plans, settings, or anything written. No write tool exists: every tool opens SQLite read-only, as the CLI does.

HTTP behavior of the route (`app/mcp/route.ts`):

- `404`, empty body, on every method including `GET`, when `FINANCE_MCP_TOKEN` is unset or shorter than 32 characters.
- `401` with `WWW-Authenticate: Bearer` when the bearer token is missing or wrong.
- `405` with `Allow: POST` for `GET`, `PUT`, `DELETE`, `PATCH` and `OPTIONS` when the token is configured.
- `202`, empty body, for a JSON-RPC notification (no `id`, or `id: null`); nothing runs.
- JSON-RPC errors: `-32700` (parse error) and `-32600` (invalid request) are HTTP `400`; `-32601` (method not found) and `-32602` (invalid params, unknown tool) are HTTP `200`.

## Compatibility

The CLI, its envelope and its exit codes are unchanged. The subprocess wrapper in the trading-skills repository keeps working as before. MCP is an additional transport over the same commands, not a replacement.

## Acceptance on the operating host

Run after the token is set, and record the result in [installation status](installation-status.md):

- [ ] `initialize` and `tools/list` succeed from an approved laptop.
- [ ] Each of the five tools is called once; note its duration from the `[mcp]` log line. A tool slower than two seconds is the threshold for the child-process follow-up.
- [ ] `sources_status` over MCP matches `pnpm sources:status --json` run in a terminal on the host.
- [ ] A request from an unapproved address receives `403` from the gateway.
- [ ] A request without the token receives `401`.
- [ ] The gateway passes the `Authorization` header and a POST body through, and its proxy timeout covers the slowest tool.

## Ledger server (stdio)

Household ledger questions from the finance-ops agent use a separate, read-only server that the agent process starts itself through `deploy/hermes/ledger-mcp.sh`. It has no port and no token, and its five tools (`spending_summary`, `spending_find`, `budget_status`, `ledger_status`, `cannot_answer`) are not served by `/mcp`, whose token also opens the tax tools. Each call returns one finished sentence: totals, categories and the merchant word the question used, never a transaction list.

To check a figure that no page shows, run the same call in a terminal on the host, which also prints the transactions behind it:

```bash
NODE_ENV=production node_modules/.bin/tsx scripts/ledger-mcp.ts --rows spending_summary '{"period":"this_week","language":"en"}'
```
