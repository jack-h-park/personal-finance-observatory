import fs from 'node:fs'
import path from 'node:path'
import { initOwnerStore } from '../lib/adapters/spending-owner-store'

const [command, file, ...rest] = process.argv.slice(2)
if (command !== 'init' || !file || rest.length || !path.isAbsolute(file)) {
  console.error('Usage: tsx scripts/spending-owner-store.ts init ABSOLUTE_PATH')
  process.exit(1)
}
if (fs.existsSync(file)) {
  console.error('A file is already there; an existing store is never replaced.')
  process.exit(1)
}
initOwnerStore(file)
console.log(`Created ${file}. Add it to the state backup before the first edit.`)
