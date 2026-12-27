import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { closeSync, mkdirSync, openSync, readdirSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { operate } from '../engine/main.mjs'
import { publish } from '../engine/transaction.mjs'
import { entry, snapshot } from '../engine/workspace.mjs'
import { projectStore } from '../engine/storage.mjs'
import { fixture } from './support.mjs'

function interrupt(f,action,extra,expected) {
  const helper = fileURLToPath(new URL('./recovery-boundary-child.mjs',import.meta.url))
  const result = spawnSync(process.execPath,[helper,action,f.root,f.home,extra],
    {cwd:f.tmp,env:f.env,encoding:'utf8',timeout:90000})
  assert.equal(result.status,expected,result.stderr)
  return result.stdout
}

test('an entire cross-home publication during a scan cannot leave a mixed baseline', t=>{
  const f=fixture(t,{one:'one',two:'two'})
  const other=join(f.tmp,'other')
  mkdirSync(other)
  const {mode,pair}=JSON.parse(interrupt(f,'snapshot',other,0))
  assert.equal(f.read('one'),'other')
  assert.equal(f.read('two'),'other')
  if (mode === 'repair') assert.deepEqual(pair,['other','other'])
  else assert.equal(mode,'basic')
})

test('a second interruption after journal retirement keeps rollback evidence and retry state',async t=>{
  const f=await prepare(t)
  const fd=openSync(join(f.root,'one'),'a')
  try {
    interrupt(f,'cleanup',f.run,83)
    writeSync(fd,' saved proposal')
  } finally { closeSync(fd) }
  const resumed=await f.act('resume')
  assert.equal(resumed.phase,'verify')
  assert.equal(resumed.summary.recovery?.action,'rolled-back')
  assert.equal(resumed.summary.originalsChanged,1)
  assert.equal(resumed.groups[0].status,'candidate')
  assert.equal(f.read(resumed.originals[0].archive,f.store.dir),'changed saved proposal')
  assert.deepEqual(readdirSync(f.root).sort(),['.git','check.cjs','one','two'])
})

async function prepare(t) {
  const f = fixture(t,{one:'one',two:'two','check.cjs':[
    "const assert = require('node:assert/strict')",
    "for (const path of ['one','two']) assert.equal(require('node:fs').readFileSync(path,'utf8'),'changed')",
  ].join('\n')})
  const options = {project:f.root,home:f.home}
  const {run} = await operate('start',options)
  const act = action => operate(action,{...options,run,grants:{write:true}})
  await operate('submit',{...options,run,data:{
    id:'items',kind:'bug',finding:{path:'one',line:1,issue:'Both values are stale.'},
    reason:'Update both values.',selfReview:'Checked both inputs.',
    edits:['one','two'].map(path=>({path,before:path,after:'changed'})),
    checks:[{argv:['node','check.cjs'],scope:'callers'}],
  }})

  // A second publisher already has a complete baseline when the first one stops.
  const other = join(f.tmp,'other')
  mkdirSync(other)
  const peer = projectStore(f.root,other)
  const before = snapshot(peer)
  const after = new Map(before.files)
  after.set('one',entry(Buffer.from('peer edit'),before.files.get('one').mode))
  const compete = () => publish(peer,before,after,{run:'peer',groups:['other']})
  const crash = fileURLToPath(new URL('./crash-child.mjs',import.meta.url))
  const child = spawnSync(process.execPath,[crash,f.root,f.home,'moved',run],
    {cwd:f.tmp,env:f.env,encoding:'utf8',timeout:60000})
  assert.equal(child.status,83,child.stderr)
  return {...f,run,act,compete,store:projectStore(f.root,f.home)}
}

test('resume and retry retain distinct late writes to the rolled-back and original versions',async t=>{
  const f = await prepare(t)
  assert.throws(f.compete,/publication/)
  assert.equal(f.read('one'),'changed')
  // Hold an editor handle across each replacement, then save through both after retry.
  const proposed = openSync(join(f.root,'one'),'a')
  try {
    const resumed = await f.act('resume')
    assert.equal(resumed.summary.recovery?.action,'rolled-back')
    assert.deepEqual(resumed.summary.candidates,['items'])
    assert.equal(f.read('one'),'one')
    assert.equal(f.read('two'),'two')
    const original = openSync(join(f.root,'one'),'a')
    try {
      const result = await operate('deliver',{project:f.root,home:f.home,run:f.run,
        grants:{trusted:true,execute:true,network:true,write:true}})
      assert.deepEqual(result.summary.delivered,['items'])
      writeSync(original,' user original')
      writeSync(proposed,' user proposal')
    } finally { closeSync(original) }
  } finally { closeSync(proposed) }
  const report = await f.act('report')
  assert.equal(report.summary.originalsChanged,2)
  assert.doesNotMatch(JSON.stringify(report),/user (original|proposal)/)
  const archives = report.originals.filter(o=>o.path==='one' && o.status==='changed')
  assert.deepEqual(archives.map(o=>f.read(o.archive,f.store.dir)).sort(),['changed user proposal','one user original'])
  assert.equal(f.read('one'),'changed')
  assert.equal(f.read('two'),'changed')
  assert.deepEqual(readdirSync(f.root).sort(),['.git','check.cjs','one','two'])
})
