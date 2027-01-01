/** `pnpm cards:check [file]`: print what is wrong with a card benefit file. */
import { config } from '../config'
import { readCardFile } from '../lib/spending/card-files'

const file = process.argv[2] ?? config.cardBenefitsPath
const result = readCardFile(file)
if (result.status === 'ok') {
  console.log(`ok: ${result.file.cards.length} cards`)
} else {
  for (const problem of result.status === 'missing' ? [`${file}: no such file`] : result.problems) console.error(problem)
  process.exitCode = 1
}
