import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { operate } from '../engine/main.mjs'
import { charge } from '../engine/policy.mjs'
import { load, projectStore, save } from '../engine/storage.mjs'
import { fixture } from './support.mjs'

test('interrupted checks reserve their allowance before launch and release only their own scratch input',async t=>{
  const f=fixture(t,{
    'ok.js':"require('node:assert').ok(true)",
    'waiting.js':"require('node:fs').writeFileSync('began','yes');setTimeout(()=>{},1500)",
  })
  const location={project:f.root,home:f.home}
  const {run}=await operate('start',{...location,intent:'audit'})
  const store=projectStore(f.root,f.home)
  const state=load(store,run)
  state.resources.checks=2046
  save(store,run,state)
  const untouched=join(store.dir,'check-unowned')
  mkdirSync(untouched)
  const privateTemp=join(f.tmp,'temporary')
  mkdirSync(privateTemp)
  const child=spawn(process.execPath,[fileURLToPath(new URL('../bin/pit-stop.mjs',import.meta.url)),
    'check',run,'--project',f.root,'--grant','trusted,execute,network','--stdin'],{
    cwd:f.tmp,env:{...f.env,TMPDIR:privateTemp,TEMP:privateTemp,TMP:privateTemp},stdio:['pipe','ignore','ignore'],
  })
  const closed=once(child,'close')
  child.stdin.end(JSON.stringify({checks:['ok.js','waiting.js'].map(name=>({argv:['node',name]}))}))
  let directory
  try {
    for (let count=0;count<600 && child.exitCode===null;count++) {
      directory=readdirSync(store.dir).find(name=>name.startsWith('check-') && existsSync(join(store.dir,name,'tree','began')))
      if (directory) break
      await delay(25)
    }
  } finally { child.kill('SIGKILL'); await closed }
  assert.ok(directory,'the second process must have actually started')
  const resumed=await operate('resume',{...location,run})
  assert.equal(resumed.resources.checks,2048)
  assert.equal(resumed.audit[0].result.status,'passed')
  assert.equal(resumed.resources.interrupted,1)
  assert.equal(resumed.interruptions[0].check.argv[1],'waiting.js')
  assert.ok(!existsSync(join(store.dir,directory)))
  assert.ok(existsSync(untouched))
  assert.ok(!existsSync(join(f.root,'began')))
  const retry=await operate('check',{...location,run,grants:{trusted:true,network:true,execute:true},
    data:{checks:[{argv:['node','ok.js']}]}})
  assert.equal(retry.checks[0].result.status,'blocked')
  assert.match(retry.checks[0].result.reason,/budget/)
  assert.equal((await operate('resume',{...location,run})).resources.interrupted,1)
})

test('unknown charges never report a zero-dollar phase or imply complete token telemetry',()=>{
  const state={usage:[]}
  const missing=charge(state,{event:'worker-a',phase:'audit',tokens:200})
  assert.equal(missing.total,null)
  assert.equal(missing.phases.audit,null)
  const partial=charge(state,{event:'worker-b',phase:'review',usd:19.99,estimated:true})
  assert.equal(partial.status,'partial')
  assert.equal(partial.tokenStatus,'partial')
  assert.equal(partial.tokens,200)
  assert.deepEqual(partial.phases,{audit:null,fix:19.99})
  assert.equal(partial.phaseStatus.fix,'estimated')
  const stopped=charge(state,{event:'worker-c',phase:'rework',usd:0.01})
  assert.equal(stopped.stopped,'fix')
  assert.equal(stopped.total,20)
})
