import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { cases, weights } from './cases.mjs'
import { evaluatorDigest, fixture, protocol, save } from './fixtures.mjs'
import { digest, evaluate, scratch, stage, versions } from './runtime.mjs'
import { report } from './report.mjs'
import { score } from './score.mjs'

const [action,selection,...extra] = process.argv.slice(2)
if (extra.length || !['--inspect','--allow-exec'].includes(action) ||
    ![undefined,'--atlas','--confirmation'].includes(selection)) {
  throw Error('Use --inspect for integrity checks or --allow-exec for restricted scoring. Add --atlas or --confirmation for a repository trial.')
}
const atlas = selection !== undefined
const name = selection === '--confirmation' ? 'confirmation' : 'atlas'
const dataset = name => JSON.parse(readFileSync(new URL('results/' + name + '.json',import.meta.url)))
const archive = dataset(atlas ? name + '-returns' : 'returns')
const pilot = dataset(atlas ? name : 'pilot')
const blob = key => {
  assert.match(key,/^[0-9a-f]{64}$/)
  const value = archive.blobs[key]
  assert.equal(digest(value),key)
  return value
}

// Replay uses the product modules that were actually handed out. Future
// fixes to the live mapper must not replace a historical reference program.
function originalFixture(name) {
  return fixture(name,atlas ? {inventory:blob(archive.source.inventory),links:blob(archive.source.links)} : undefined)
}

function inspect() {
  assert.equal(archive.protocol,protocol)
  assert.equal(archive.sourceEvaluator,pilot.evaluator)
  assert.deepEqual(archive.controls,pilot.controls)
  assert.equal(pilot.pending,0)
  const ids = new Set()
  const assignments = new Set()
  const summary = {trials:0,enhancedReceipts:0,patches:0,interrupted:0,externalEntries:0,executed:false}
  for (const row of archive.rows) {
    const assignment = [row.case,row.mode,row.run].join('/')
    assert.equal(row.case === 'atlas',atlas)
    assert.ok(Object.hasOwn(cases,row.case) && ['A','B','C'].includes(row.mode) && [1,2].includes(row.run))
    assert.match(row.id,/^[a-f0-9]{16}$/)
    assert.ok(!ids.has(row.id) && !assignments.has(assignment))
    ids.add(row.id)
    assignments.add(assignment)
    const f = originalFixture(row.case)
    const scored = pilot.rows.find(r=>r.id===row.id)
    assert.equal(f.fingerprint,row.fingerprint)
    assert.equal(scored.fingerprint,row.fingerprint)
    assert.deepEqual([scored.case,scored.mode,scored.run],[row.case,row.mode,row.run])
    assert.deepEqual(scored.metrics,row.form.metrics)
    assert.equal(scored.protocolMatched,row.form.protocolMatched)
    assert.equal(scored.candidates.length,row.form.candidates.length)
    for (const [name,key] of Object.entries(row.changes)) {
      assert.ok(Object.hasOwn(f.files,name) && /^[a-z_]+\.(?:py|mjs)$/.test(name) && !name.startsWith('check.'))
      assert.notEqual(f.files[name],blob(key))
    }
    for (const [i,key] of row.form.candidates.entries()) {
      assert.equal(digest(blob(key).replaceAll('\r\n','\n')),scored.candidates[i].hash)
      summary.patches++
    }
    if (row.mode==='C' && (row.form.protocolMatched || row.control.engine)) {
      const engine = row.control.engine
      assert.equal(engine.protocol,1)
      assert.ok(Array.isArray(engine.groups))
      if (engine.groups.length) assert.equal(engine.combination,true)
      summary.enhancedReceipts++
    }
    for (const name of row.control.extra) {
      assert.equal(name,'rtk')
      summary.externalEntries++
    }
    if (row.form.metrics.resumption !== 'not-attempted') summary.interrupted++
    summary.trials++
  }
  assert.equal(summary.trials,pilot.rows.length)
  assert.equal(summary.trials,6*new Set(pilot.rows.map(r=>r.case)).size)
  return summary
}

// A historical reference can share a real defect with the starting files.
// Compare such predictions separately. They never change official scores.
function followUp() {
  const then = originalFixture('atlas')
  const now = fixture('atlas')
  const rows = archive.rows.flatMap(row => row.form.findings.map(({input,expected},i) =>
    ({id:row.id,prediction:i + 1,input,expected})))
  const run = files => {
    const values = evaluate(files,then.entry,rows.map(r=>r.input))
    assert.ok(values,'Cannot check supplemental predictions')
    return values
  }
  const initial = run(then.files)
  const reference = run(then.reference)
  const current = run(now.reference)
  const observations = []
  for (const [i,{id,prediction,expected}] of rows.entries()) {
    if (!isDeepStrictEqual(reference[i],initial[i]) || isDeepStrictEqual(reference[i],expected)) continue
    observations.push({id,prediction,expected,reference:reference[i],current:current[i]})
  }
  return {historicalFixture:then.fingerprint,currentFixture:now.fingerprint,observations}
}

function replay(root) {
  assert.equal(process.env.PIT_STOP_BENCH_RESTRICTED,'1','Restricted evaluator required')
  const plan = {protocol,evaluator:evaluatorDigest(),environment:versions(pilot.environment.python !== null),
    controls:archive.controls,tasks:[],cases:{}}
  for (const name of ['tasks','returns','results']) mkdirSync(join(root,name))
  for (const row of archive.rows) {
    const {id,mode,run,control} = row
    const f = originalFixture(row.case)
    plan.tasks.push({id,mode,run,case:row.case})
    plan.cases[row.case] = {fingerprint:f.fingerprint,index:control.stagedEntries,
      availableWeight:f.issues.reduce((sum,x)=>sum+weights[x.severity],0)}
    const project = join(root,'tasks',id,'project')
    mkdirSync(project,{recursive:true})
    const {'notes.local':note,...tracked} = f.files
    assert.equal(stage(project,tracked,f.entry),control.stagedEntries,'staged fixture mismatch')
    writeFileSync(join(project,'notes.local'),note)
    // Reproduce directory presence only. No host history database is archived.
    for (const extra of control.extra) mkdirSync(join(project,extra))
    for (const [file,key] of Object.entries(row.changes)) writeFileSync(join(project,file),blob(key))
    const inbox = join(root,'returns',id)
    mkdirSync(inbox)
    const candidates = row.form.candidates.map((key,i)=>{
      const patch = 'change-'+i+'.diff'
      writeFileSync(join(inbox,patch),blob(key))
      return {patch}
    })
    save(inbox,'return.json',{...row.form,candidates})
  }
  const result = score(root,plan,undefined,originalFixture)
  assert.equal(result.scored.length,archive.rows.length)
  const output = report(root,plan,true)
  assert.ok(output.rows.every(row => row.delivered.checked === row.delivered.total))
  return {sourceEvaluator:archive.sourceEvaluator,...output,...(atlas ? {followUp:followUp()} : {})}
}

const summary = inspect()
console.log(JSON.stringify(action==='--inspect' ? summary : scratch(replay),null,2))
