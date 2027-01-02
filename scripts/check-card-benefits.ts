/** `pnpm cards:check [file]`: print what is wrong with a card benefit file. */
import { loadLocalEnv } from './env.mjs'

async function main() {
  loadLocalEnv()
  // Imported after the environment is loaded: config reads it once.
  const { config } = await import('../config')
  const { readCardFile } = await import('../lib/spending/card-files')
  const file = process.argv[2] ?? config.cardBenefitsPath
  const result = readCardFile(file)
  if (result.status === 'ok') {
    console.log(`ok: ${result.file.cards.length} cards`)
  } else {
    for (const problem of result.status === 'missing' ? [`${file}: no such file`] : result.problems) console.error(problem)
    process.exitCode = 1
  }
}

void main()
