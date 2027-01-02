// ledger-mcp.ts — the read-only household ledger server for the finance-ops agent.
//
// Standard input and output carry MCP messages, one per line, and nothing else. The agent
// starts it through deploy/hermes/ledger-mcp.sh.
//
// usage: tsx scripts/ledger-mcp.ts
//        tsx scripts/ledger-mcp.ts --rows <tool> '<json arguments>'
//
// `--rows` is for the owner, in a terminal: it prints the answer and the transactions behind
// it, to check a figure no page shows.

import readline from 'node:readline'

async function main() {
  // Anything else written to standard output would break the protocol.
  console.log = console.info = console.warn = console.error
  const { loadLocalEnv } = await import('./env.mjs')
  loadLocalEnv()
  // Imported after the env files, because `config` reads the environment when it is loaded.
  const { loadLedger } = await import('../lib/ledger-mcp/load')

  const mode = process.argv.indexOf('--rows')
  if (mode >= 0) {
    const { callTool } = await import('../lib/ledger-mcp/tools')
    const answer = callTool(process.argv[mode + 1], JSON.parse(process.argv[mode + 2] ?? '{}'), loadLedger())
    process.stdout.write(answer.answer + '\n')
    for (const row of [...answer.rows].sort((a, b) => a.activityDate.localeCompare(b.activityDate))) {
      process.stdout.write([row.activityDate, row.currency, row.amountMinor, row.kind, row.description].join('\t') + '\n')
    }
    return
  }

  const { handleMessage } = await import('../lib/ledger-mcp/server')
  for await (const line of readline.createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    if (!line.trim()) continue
    const reply = handleMessage(line, loadLedger)
    if (reply) process.stdout.write(reply + '\n')
  }
}

main().catch((error: Error) => {
  console.error(`ledger-mcp: ${error.message}`)
  process.exitCode = 1
})
