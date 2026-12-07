import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { classifyInstrument, ExclusionListError, readKrInstrumentTypes, readListedFundTickers } from '../lib/cash-raise/classify'

// Invented tickers throughout; the repository is public.

const refs = { krTypes: new Map([['111111', 'EQUITY'], ['222222', 'ETF'], ['333333', 'EQUITY']]), listedFunds: new Set(['333333']) }
const kr = (ticker: string, extra = {}) => ({ market: 'KR', currency: 'KRW', ticker, asset_class: 'security', ...extra })

function inTempDir(run: (write: (name: string, body: string) => string) => void) {
  const dir = mkdtempSync(path.join(tmpdir(), 'cash-raise-'))
  try {
    run((name, body) => {
      const filePath = path.join(dir, name)
      writeFileSync(filePath, body)
      return filePath
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('only a Korea-listed EQUITY outside the list, or a USD security, is computed', () => {
  assert.equal(classifyInstrument(kr('111111'), refs), 'computed')
  assert.equal(classifyInstrument(kr('222222'), refs), 'fund_or_unknown')
  assert.equal(classifyInstrument(kr('999999'), refs), 'fund_or_unknown')
  assert.equal(classifyInstrument(kr('333333'), refs), 'listed_fund_list')
  assert.equal(classifyInstrument({ market: 'US', currency: 'USD', ticker: 'DEMO', asset_class: 'security' }, refs), 'computed')
  assert.equal(classifyInstrument(kr('GOLD', { asset_class: 'gold' }), refs), 'gold')
  assert.equal(classifyInstrument({ market: 'US', currency: 'USD', ticker: 'IAU', asset_class: 'security' }, refs), 'gold')
  assert.equal(classifyInstrument({ market: 'CRYPTO', currency: 'KRW', ticker: 'BTC', asset_class: 'security' }, refs), 'crypto')
})

test('a USD security stored with market KR is judged as a US security', () => {
  const usd = (ticker: string) => ({ market: 'KR', currency: 'USD', ticker, asset_class: 'security' })
  assert.equal(classifyInstrument(usd('DEMO'), refs), 'computed')
  assert.equal(classifyInstrument(usd('IAU'), refs), 'gold')
})

test('a row that is not a security is never computed', () => {
  assert.equal(classifyInstrument(kr('111111', { asset_class: 'memberCapital' }), refs), 'fund_or_unknown')
})

test('reference files are read by ticker', () => {
  inTempDir((write) => {
    const prices = write('kr-prices.json', JSON.stringify({ prices: [{ ticker: '111111', instrumentType: 'EQUITY' }, { ticker: '222222', instrumentType: 'ETF' }, { ticker: '444444' }] }))
    assert.deepEqual([...readKrInstrumentTypes(prices)], [['111111', 'EQUITY'], ['222222', 'ETF'], ['444444', '']])
    const exclusions = write('exclusions.json', JSON.stringify({ krTickers: ['333333'] }))
    assert.deepEqual([...readListedFundTickers(exclusions)], ['333333'])
  })
})

test('the committed example exclusion file is readable', () => {
  assert.deepEqual([...readListedFundTickers(path.join(process.cwd(), 'data/cash-raise-exclusions.example.json'))], ['000000'])
})

test('missing reference files read as empty', () => {
  assert.equal(readKrInstrumentTypes('/nonexistent.json').size, 0)
  assert.equal(readListedFundTickers('/nonexistent.json').size, 0)
})

test('a malformed reference file throws with its path', () => {
  inTempDir((write) => {
    for (const [name, body] of [['broken.json', '{'], ['wrong-shape.json', '[]'], ['null.json', 'null']]) {
      const filePath = write(name, body)
      const namesFile = (error: Error) => error.message.includes(filePath)
      assert.throws(() => readKrInstrumentTypes(filePath), namesFile)
      assert.throws(() => readListedFundTickers(filePath), namesFile)
    }
    const numbers = write('numbers.json', JSON.stringify({ krTickers: [333333] }))
    assert.throws(() => readListedFundTickers(numbers), (error: Error) => error.message.includes(numbers))
  })
})

test('an exclusion entry that is not a six-character Korea code is refused with the file path', () => {
  inTempDir((write) => {
    const good = write('good.json', JSON.stringify({ krTickers: ['088980', ' 0091C0 '] }))
    assert.deepEqual([...readListedFundTickers(good)], ['088980', '0091C0'])
    for (const entry of ['088980.KS', 'A088980', '88980', '0091c0', '']) {
      const filePath = write('bad.json', JSON.stringify({ krTickers: [entry] }))
      assert.throws(
        () => readListedFundTickers(filePath),
        (error: Error) => error instanceof ExclusionListError && error.message.includes(filePath) && error.message.includes(JSON.stringify(entry)),
        entry
      )
    }
    const broken = write('broken.json', '{')
    assert.throws(() => readListedFundTickers(broken), ExclusionListError)
  })
})
