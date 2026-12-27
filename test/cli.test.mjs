import assert from 'node:assert/strict'
import test from 'node:test'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fixture, buggy } from './support.mjs'

const source = fileURLToPath(new URL('../',import.meta.url))
const bin = join(source,'bin/pit-stop.mjs')
const sample = {
  id:'off-by-one',kind:'bug',reason:'Use the correct offset.',selfReview:'Checked unchanged consumers.',
  finding:{path:'calc.js',line:5,issue:'The result is one too small.'},
  edits:[{path:'calc.js',before:'value + 1',after:'value + 2'}],
  checks:[{argv:['node','test.js'],scope:'callers'}],
}
function cli(t) {
  const f = fixture(t,buggy)
  function call(args,{input,entry=bin,fail=false,cwd=f.root}={}) {
    const child = spawnSync(process.execPath,[entry,...args,...(input ? ['--stdin'] : [])],
      {env:f.env,encoding:'utf8',cwd,input:input ? JSON.stringify(input) : undefined})
    assert.equal(child.status,fail ? 2 : 0, child.stderr + child.stdout)
    if (fail) return child.stderr
    return args[0] === 'patch' ? child.stdout : JSON.parse(child.stdout)
  }
  return {...f,call}
}

test('clean Git snapshot with existing HEAD remains clean after a no-finding audit', t => {
  const f = cli(t)
  const clean = join(f.tmp,'clean')
  f.git('clone','-q','--no-hardlinks','--local',source,clean)
  const status = () => f.git('-C',clean,'--no-optional-locks','status','--porcelain')
  assert.equal(status(),'')
  const index = readFileSync(join(clean,'.git/index'))
  const start = f.call(['start',clean,'--audit','--grant','trusted'])
  assert.equal(start.mode,'audit')
  assert.ok(start.baseline.stats.tracked > 0)
  assert.ok(start.map.modules.some(m => m.churn > 0))
  const r = f.call(['close',start.run,'--project',clean])
  assert.equal(r.summary.findings,0)
  assert.deepEqual(readFileSync(join(clean,'.git/index')),index)
  assert.equal(status(),'')
  assert.ok(!existsSync(join(clean,'.pit-stop')))
})

test('install, trusted discovery, restart after submission, real delivery, cleanup, update and uninstall',t => {
  const f = cli(t)
  assert.deepEqual(f.call(['protocol']),{name:'pit-stop',version:'1.0.0',protocol:1})
  const installed = f.call(['install'])
  const helper = join(installed.skill,'scripts/locate.mjs')
  const located = f.call([f.root],{entry:helper})
  assert.equal(located.mode,'enhanced')
  const call = (args,options) => f.call(args,{entry:located.engine,...options})
  const {run} = call(['start','.','--intent','Improve this project'])
  call(['submit',run],{input:sample})
  assert.deepEqual(call(['list']).map(item=>item.run),[run])
  assert.match(call(['patch',run,sample.id]),/value \+ 2/)
  assert.equal(call(['resume',run]).groups[0].status,'candidate')
  assert.ok(!existsSync(join(f.root,'.pit-stop')))
  const report = call(['deliver',run,'--grant','trusted,execute,network,write'])
  assert.deepEqual(report.summary.delivered,[sample.id])
  const folder = join(f.home,'.pit-stop','state',report.project,run)
  assert.deepEqual(readdirSync(folder).sort(),[sample.id+'-'+report.groups[0].digest+'.patch','report.json','report.md'])
  assert.deepEqual(JSON.parse(f.read('report.json',folder)),report)
  assert.equal(f.read('calc.js'),buggy['calc.js'].replace('+ 1','+ 2'))
  assert.equal(f.call(['update']).changed,false)
  assert.equal(call(['uninstall']).changed,true)
  assert.ok(!existsSync(located.engine))
  assert.ok(existsSync(join(folder,'report.json')))
})

test('missing isolation, unsupported flags, corrupted patches and untrusted payloads fail safely',t => {
  const f = cli(t)
  const fallback = f.call(['start','--no-isolation'])
  assert.equal(fallback.mode,'basic')
  assert.ok(fallback.reason)
  const {run,project} = f.call(['start'])
  f.call(['submit',run],{input:sample})
  const dir = join(f.home,'.pit-stop','state',project,run)
  const path = join(dir,readdirSync(dir).find(n=>n.endsWith('.patch')))
  writeFileSync(path,'tampered with')
  f.call(['patch',run,sample.id],{fail:true})
  const report = f.call(['deliver',run,'--grant','trusted,write,execute,network'])
  assert.deepEqual(report.summary.delivered,[])
  assert.equal(f.read('calc.js'),buggy['calc.js'])
  const message = f.call(['start','--permit-secret-xyz'],{fail:true})
  assert.ok(!message.includes('permit-secret-xyz'))
})

test('sensitive input cannot leak through the CLI, report, patch, evidence or saved source',t => {
  const f = cli(t)
  const canary = 'sk-' + 'q'.repeat(38)
  f.put('.env','TOKEN='+canary)
  f.put('secrets.js','const password = "' + canary + '"')
  f.put('test.js','console.error("sk-"+"q".repeat(38))\n'+buggy['test.js'])
  const {run,project} = f.call(['start'])
  const err = f.call(['submit',run],{fail:true,input:{...sample,reason:'Bearer '+canary}})
  assert.ok(!err.includes(canary))
  f.call(['submit',run],{input:sample})
  const report = f.call(['deliver',run,'--grant','trusted,execute,network,write'])
  assert.deepEqual(report.summary.delivered,[sample.id])
  const dir = join(f.home,'.pit-stop','state',project)
  for (const file of readdirSync(dir,{recursive:true,withFileTypes:true})) if (file.isFile()) {
    assert.ok(!readFileSync(join(file.parentPath,file.name)).includes(canary))
  }
  assert.ok(!JSON.stringify(report).includes(canary))
})
