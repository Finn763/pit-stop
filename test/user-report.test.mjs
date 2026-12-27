import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import test from 'node:test'
import { fixture,buggy } from './support.mjs'

const cli = fileURLToPath(new URL('../bin/pit-stop.mjs',import.meta.url))
function app(t){
  const f = fixture(t,buggy)
  const call = (args,input,env=f.env) => spawnSync(process.execPath,[cli,...args,...(input?['--stdin']:[])],
    {cwd:f.root,env,input:input && JSON.stringify(input),encoding:'utf8',timeout:60000})
  const json = (args,input,env) => {
    const r=call(args,input,env)
    assert.equal(r.status,0,r.stderr)
    return JSON.parse(r.stdout)
  }
  return {...f,call,json}
}

test('doctor separates missing Git, project readiness, execution and reviewer capabilities', t=>{
  const f=app(t)
  const result = f.json(['doctor'],null,{...f.env,PATH:''})
  assert.equal(result.git.available,false)
  assert.equal(result.workspace,'unavailable')
  assert.equal(result.enforcedAgentIsolation,false)
  const live = f.json(['doctor'])
  assert.equal(live.git.available,true)
  assert.equal(live.workspace,'requires-start')
  assert.equal(live.review,'host-provided')
  assert.equal(typeof live.sandbox.restricted,'boolean')
})

test('audit Markdown presents real scope, findings, unresolved checks and safe charge labels', t=>{
  const f=app(t)
  const {run,project}=f.json(['start','--audit'])
  f.json(['record',run],{
    findings:[{id:'off-by-one',path:'calc.js',line:5,issue:'The offset is incorrect.'}],
    deep:['calc.js'],
    ideas:[{path:'calc.js',line:5,idea:'Support a configurable offset.',probe:'Compare two clients.'}],
  })
  f.json(['check',run],{checks:[{argv:['node','test.js']}]})
  f.json(['charge',run],{event:'diagnosis',phase:'audit',tokens:144})
  f.json(['close',run])
  const response=f.call(['report',run,'--markdown'])
  assert.equal(response.status,0,response.stderr)
  const text=response.stdout
  assert.equal(text,f.read(join('.pit-stop','state',project,run,'report.md'),f.home))
  for(const evidence of ['calc.js:5','The offset is incorrect.','node test.js','blocked','144','unavailable','configurable offset']) {
    assert.ok(text.includes(evidence),evidence)
  }
  assert.ok(!text.includes(f.root))
})

test('an installer never ignores a project or data-home selector and alters the default installation',t=>{
  const f=app(t)
  const installed=f.json(['install'])
  const original=f.read('.pit-stop/install.json',f.home)
  for (const args of [['uninstall','--project',f.root],['uninstall','--data-home',f.tmp],
    ['update','--audit'],['install','--grant','write'],['uninstall','--json','']]) {
    const result=f.call(args)
    assert.equal(result.status,2,args.join(' '))
    assert.equal(f.read('.pit-stop/install.json',f.home),original)
  }
  assert.equal(installed.changed,true)
  assert.equal(f.json(['uninstall']).changed,true)
})

test('unsupported action names and mismatched group arguments cannot silently broaden delivery', t=>{
  const f=app(t)
  const {run} = f.json(['start'])
  for (const args of [['deliver',run,'g'],['drop',run],['apply',run],['show',run],['verify',run,'missing'],['request',run]]) {
    assert.equal(f.call(args).status,2,args.join(' '))
  }
})
