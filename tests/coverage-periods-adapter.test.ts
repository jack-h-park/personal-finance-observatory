import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Database from 'better-sqlite3'

const root=mkdtempSync(path.join(tmpdir(),'coverage-periods-'))
process.env.STOCK_DB_PATH=path.join(root,'db.sqlite')
process.env.STOCK_KR_STATEMENTS_DIR=root
process.env.STOCK_ACCOUNT_MAP_PATH=path.join(root,'map.json')
process.env.STOCK_CRYPTO_ACTIVITY_PATH=path.join(root,'crypto.json')
writeFileSync(process.env.STOCK_ACCOUNT_MAP_PATH,JSON.stringify({
 bankAccounts:[
  {institution:'Example Bank',kind:'checking',alias:'Checking',historyFrom:'2025-01-01'},
  {institution:'Example Bank',kind:'savings',alias:'Old savings',retiredOn:'2024-06-30'},
  {institution:'Sample Securities',kind:'cma',alias:'CMA'},
  {institution:'Example Bank',kind:'checking',alias:'Typo',historyFrom:'2025-1-1'},
  {institution:'tossbank',kind:'fx',accountNumber:'0000-0000-0001',alias:'Sample FX',multiCurrency:true},
 ],
 brokerageAccounts:[
  {institution:'mirae',kind:'general',label:'Example Securities',accountNumber:'000000001234'},
  {institution:'mirae',kind:'general',label:'Closed Securities',accountNumber:'000000005678',retiredOn:'2024-01-01'},
 ],
}))
const db=new Database(process.env.STOCK_DB_PATH)
db.exec(`create table cash_balances(institution text,account text,kind text,as_of_date text,source text);
create table bank_statement_coverage(institution text,account text,source text,period_start text,period_end text,sha256 text);
create table source_coverage_confirmations(scope text,institution text,account text,kind text,through_date text,source text,sha256 text,empty_holdings integer);`)
const cash=db.prepare('insert into cash_balances values (?,?,?,?,?)')
cash.run('Example Bank','Checking','deposit','2025-03-31','x')
cash.run('Example Bank','Old savings','deposit','2024-03-31','x')
cash.run('Sample Securities','CMA','cma','2025-03-31','x')
cash.run('Example Bank','Typo','deposit','2025-03-31','x')
cash.run('tossbank','Sample FX (USD)','fx','2025-03-31','x')
cash.run('tossbank','Sample FX (KRW)','fx','2025-03-31','x')
const declared=db.prepare('insert into bank_statement_coverage values (?,?,?,?,?,?)')
declared.run('Example Bank','Checking','checking-1234-20250101-20250331.pdf','2025-01-01','2025-03-31','a'.repeat(64))
declared.run('Example Bank','Checking','ledger-usd.pdf',null,'2025-05-31','b'.repeat(64))
declared.run('Example Bank','Old savings','old.pdf','2024-01-01','2024-03-31','c'.repeat(64))
declared.run('tossbank','Sample FX','fx-20250101-20250131.pdf','2025-01-01','2025-01-31','f'.repeat(64))
const confirm=db.prepare('insert into source_coverage_confirmations values (?,?,?,?,?,?,?,?)')
confirm.run('bank','Sample Securities','CMA','transactions','2025-04-30','cma-confirm.csv','d'.repeat(64),0)
confirm.run('bank','tossbank','Sample FX (USD)','transactions','2025-02-28','fx-confirm.csv','9'.repeat(64),0)
confirm.run('investment','Example Broker','Taxable','transactions','2025-04-30','x.csv','e'.repeat(64),0)
db.close()

const receipt=(source:string,start:string,end:string)=>({source,sha256:'a'.repeat(64),page:1,start,end})
const asOfFile=path.join(root,'as-of.json')
writeFileSync(asOfFile,JSON.stringify({statementPeriods:{schemaVersion:1,accounts:{
 'Example Securities':{state:'declared',sources:[receipt('securities-1234-2025.pdf','2025-01-01','2025-06-30')]},
 'Closed Securities':{state:'declared',sources:[receipt('securities-1234-2025.pdf','2025-01-01','2025-06-30')]},
 'Conflict Securities':{state:'conflicting',sources:[receipt('conf-9876.pdf','2025-01-01','2025-01-31')]},
 'Quiet Securities':{state:'unconfirmed',sources:[]},
}}}))
writeFileSync(process.env.STOCK_CRYPTO_ACTIVITY_PATH,JSON.stringify({documents:[
 {category:'bithumb_statement',venue:'Bithumb',account:'Bithumb main',filename:'bithumb-20250101-20250331.pdf',metrics:{periodStart:'2025-01-01',periodEnd:'2025-03-31',scopeAssets:'전체',scopeTypes:'매수/매도/입금/출금'}},
 {category:'bithumb_statement',venue:'Bithumb',account:'Bithumb main',filename:'bithumb-partial.pdf',metrics:{periodStart:'2025-04-01',periodEnd:'2025-04-30',scopeAssets:'BTC',scopeTypes:'매수/매도'}},
 {category:'robinhood_crypto_statement',venue:'Robinhood',account:'Robinhood Crypto',filename:'rh-crypto-202502.pdf',metrics:{periodStart:'2025-02-01',periodEnd:'2025-02-28'}},
]}))

test('bank rows are the supplementary bank rows, retired excluded, with declared and end-only periods',async()=>{
 const {getCoveragePeriods,getSupplementaryCoverage}=await import('../lib/adapters/portfolio-db')
 const rows=getCoveragePeriods()
 assert.deepEqual(rows.filter(r=>r.group==='bankCma').map(r=>r.label),['Example Bank Checking','Example Bank Typo','Sample Securities CMA','tossbank Sample FX'])
 const supplementary=getSupplementaryCoverage().rows.filter(r=>r.kind==='deposit'||r.kind==='cma').map(r=>r.label)
 for(const label of ['Example Bank Checking','Example Bank Typo','Sample Securities CMA'])assert.ok(supplementary.includes(label),label)
 const checking=rows.find(r=>r.label==='Example Bank Checking')!
 assert.equal(checking.historyFrom,'2025-01-01')
 assert.equal(checking.receiptState,'declared')
 assert.deepEqual(checking.periods,[
  {start:'2025-01-01',end:'2025-03-31',basis:'declared',source:'checking-****-20250101-20250331.pdf',sha256Prefix:'aaaaaaaa'},
  {start:null,end:'2025-05-31',basis:'confirmed',source:'ledger-usd.pdf',sha256Prefix:'bbbbbbbb'},
 ])
 assert.deepEqual(rows.find(r=>r.label==='Sample Securities CMA')!.periods,[{start:null,end:'2025-04-30',basis:'confirmed',source:'cma-confirm.csv',sha256Prefix:'dddddddd'}])
 assert.ok(!rows.some(r=>r.label==='Example Bank Old savings'))
})

test('a malformed historyFrom in the map is ignored',async()=>{
 const {getCoveragePeriods}=await import('../lib/adapters/portfolio-db')
 const typo=getCoveragePeriods().find(r=>r.label==='Example Bank Typo')!
 assert.equal(typo.historyFrom,undefined)
 assert.equal(typo.receiptState,'unavailable')
})

test('a multi-currency account is one row',async()=>{
 const {getCoveragePeriods}=await import('../lib/adapters/portfolio-db')
 const toss=getCoveragePeriods().filter(r=>r.label.startsWith('tossbank'))
 assert.equal(toss.length,1)
 assert.equal(toss[0].label,'tossbank Sample FX')
 assert.equal(toss[0].periods.length,2)
 assert.equal(toss[0].periods[0].basis,'declared')
 assert.equal(toss[0].periods[0].end,'2025-01-31')
 assert.deepEqual(toss[0].periods[1],{start:null,end:'2025-02-28',basis:'confirmed',source:'fx-confirm.csv',sha256Prefix:'99999999'})
})

test('investment rows follow the receipt reader and drop retired accounts',async()=>{
 const {getCoveragePeriods}=await import('../lib/adapters/portfolio-db')
 const rows=getCoveragePeriods().filter(r=>r.group==='investments')
 assert.deepEqual(rows.map(r=>r.label),['Conflict Securities','Example Securities','Quiet Securities'])
 const example=rows.find(r=>r.label==='Example Securities')!
 assert.equal(example.receiptState,'declared')
 assert.equal(example.periods.length,1)
 assert.equal(example.periods[0].source,'securities-****-2025.pdf')
 assert.equal(example.periods[0].sha256Prefix,'aaaaaaaa')
 const conflict=rows.find(r=>r.label==='Conflict Securities')!
 assert.equal(conflict.receiptState,'conflicting')
 assert.deepEqual(conflict.disputedSources,['conf-****.pdf'])
 const quiet=rows.find(r=>r.label==='Quiet Securities')!
 assert.equal(quiet.receiptState,'unavailable')
 assert.deepEqual(quiet.periods,[])
})

test('crypto rows take accepted statements only',async()=>{
 const {getCoveragePeriods}=await import('../lib/adapters/portfolio-db')
 const rows=getCoveragePeriods().filter(r=>r.group==='crypto')
 assert.deepEqual(rows.map(r=>r.label),['Bithumb main','Robinhood Crypto'])
 assert.deepEqual(rows.find(r=>r.label==='Bithumb main')!.periods,[{start:'2025-01-01',end:'2025-03-31',basis:'declared',source:'bithumb-20250101-20250331.pdf'}])
 const robinhood=rows.find(r=>r.label==='Robinhood Crypto')!
 assert.equal(robinhood.periods.length,1)
 assert.equal(robinhood.periods[0].end,'2025-02-28')
})

test('no full hash or unmasked account digits leave the adapter',async()=>{
 const {getCoveragePeriods}=await import('../lib/adapters/portfolio-db')
 const rows=getCoveragePeriods()
 assert.doesNotMatch(JSON.stringify(rows),/[0-9a-f]{64}/)
 assert.doesNotMatch(JSON.stringify(rows),/1234|9876/)
})

test('old metadata without statementPeriods yields no investments rows',async()=>{
 const {getCoveragePeriods}=await import('../lib/adapters/portfolio-db')
 const before=readFileSync(asOfFile,'utf8')
 const others=getCoveragePeriods().filter(r=>r.group!=='investments')
 try {
  for(const text of [JSON.stringify({accounts:{}}),'not json']){
   writeFileSync(asOfFile,text)
   const rows=getCoveragePeriods()
   assert.equal(rows.some(r=>r.group==='investments'),false)
   assert.deepEqual(rows,others)
  }
 } finally {writeFileSync(asOfFile,before)}
})
