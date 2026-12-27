import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { operate } from '../engine/main.mjs'
import { fixture } from './support.mjs'

const crash = fileURLToPath(new URL('./crash-child.mjs',import.meta.url))
const cli = fileURLToPath(new URL('../bin/pit-stop.mjs',import.meta.url))

async function interrupt(t,when) {
  const f = fixture(t,{one:'one',two:'two','check.cjs':[
    "const assert = require('assert')",
    "for (const name of ['one','two']) assert.equal(require('fs').readFileSync(name,'utf8'),'changed')",
  ].join('\n')})
  const options = {project:f.root,home:f.home}
  const {run} = await operate('start',options)
  await operate('submit',{...options,run,data:{
    id:'items',kind:'bug',finding:{path:'one',line:1,issue:'Use the shared replacement.'},
    reason:'Update both items.',selfReview:'Checked both inputs.',
    edits:['one','two'].map(path=>({path,before:path,after:'changed'})),
    checks:[{argv:['node','check.cjs'],scope:'callers'}],
  }})
  const spawn = args=>spawnSync(process.execPath,args,{cwd:f.tmp,env:f.env,encoding:'utf8',timeout:60000})
  const child=spawn([crash,f.root,f.home,when,run])
  assert.equal(child.status,83,child.stderr)
  function call(action,...args) {
    const response = spawn([cli,action,run,'--project',f.root,'--data-home',f.home,...args])
    assert.equal(response.status,0,response.stderr)
    return JSON.parse(response.stdout)
  }
  return {...f,call,run}
}

test('an interrupted delivery is visible in status and a second data home cannot snapshot a partial publication',async t=>{
  const f=await interrupt(t,'moved')
  const other=join(f.tmp,'other')
  mkdirSync(other)
  const start=()=>operate('start',{project:f.root,home:other})
  const attempt=await start()
  assert.equal(attempt.mode,'basic')
  assert.match(attempt.reason,/publication/)
  assert.equal(f.call('status').summary.recovery.action,'required')
  assert.equal(f.read('one'),'changed')
  assert.ok(!existsSync(join(f.root,'two')))
  assert.equal(f.call('recover','--grant','write').action,'rolled-back')
  assert.equal(f.read('one'),'one')
  assert.equal(f.read('two'),'two')
  assert.deepEqual(readdirSync(f.root).sort(),['.git','check.cjs','one','two'])
  assert.equal((await start()).mode,'repair')
})

test('rollback receipts keep late saves visible across CLI reports and remember newly revoked paths',async t=>{
  const f=await interrupt(t,'moved')
  const fd=openSync(join(f.root,'one'),'a')
  try {
    const restored=f.call('recover','--grant','write','--forbidden','check.cjs')
    assert.equal(restored.action,'rolled-back')
    assert.equal(restored.originals.length,1)
    writeSync(fd,' late save')
  } finally { closeSync(fd) }
  const report=f.call('report')
  assert.equal(report.summary.originalsChanged,1)
  assert.equal(report.originals[0].path,'one')
  assert.equal(report.originals[0].status,'changed')
  assert.ok(report.forbidden.includes('check.cjs'))
  assert.deepEqual(report.summary.candidates,['items'])
  assert.equal(f.read('one'),'one')
  assert.equal(f.read(report.originals[0].archive,join(f.home,'.pit-stop','state',report.project)),'changed late save')
  assert.ok(!JSON.stringify(report).includes('late save'))
})

test('CLI completes a committed transaction once and closes its private source copy',async t=>{
  const f=await interrupt(t,'committed')
  const recovered=f.call('recover','--grant','write')
  assert.equal(recovered.action,'delivered')
  assert.equal(f.call('recover','--grant','write').action,'none')
  const report=f.call('report')
  assert.deepEqual(report.summary.delivered,['items'])
  assert.equal(report.originals.length,2)
  assert.ok(report.closed)
  assert.ok(!existsSync(join(f.home,'.pit-stop','state',report.project,f.run,'source')))
  for (const name of ['one','two']) assert.equal(f.read(name),'changed')
  assert.deepEqual(readdirSync(f.root).sort(),['.git','check.cjs','one','two'])
})
