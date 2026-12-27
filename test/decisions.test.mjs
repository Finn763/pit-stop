import assert from 'node:assert/strict'
import test from 'node:test'
import { fixture,buggy } from './support.mjs'
import { operate } from '../engine/main.mjs'

const grants={trusted:true,network:true,execute:true,write:true}
const known={id:'first',path:'calc.js',line:5,issue:'The return value is off by one.'}
const proposal={id:known.id,kind:'bug',finding:known,reason:'Add two.',selfReview:'Checked the caller.',
  edits:[{path:'calc.js',before:'value + 1',after:'value + 2'}],
  checks:[{argv:['node','test.js'],scope:'callers'}]}

async function project(t,extra={}) {
  const f=fixture(t,{...buggy,...extra})
  const opts={home:f.home,project:f.root}
  const {run}=await operate('start',{...opts,agents:4})
  return {...f,act:(action,data={},group,flags={})=>operate(action,{...opts,run,grants,data,group,...flags})}
}

test('a ticketed self-review cannot authorize publication against changed inputs',async t=>{
  const f=await project(t)
  await f.act('submit',{...proposal,selfReview:undefined})
  await f.act('verify')
  const packet=await f.act('packet',{},'first')
  await f.act('review',{ticket:packet.ticket,verdict:'approve',note:'Test checks the caller.'},'first')
  f.put('test.js',buggy['test.js']+'\n// evidence has changed\n')
  await f.act('resume')
  const result=await f.act('apply',{},'first')
  assert.deepEqual(result.summary.delivered,[])
  assert.ok(!result.groups[0].reasons.includes('independent review required'))
  assert.equal(f.read('calc.js'),buggy['calc.js'])
})

test('an explicit confidence update revokes a stale decision and can confirm a prior hypothesis',async t=>{
  const f=await project(t)
  const record=confidence=>f.act('record',{findings:[{...known,confidence}]})
  await record('speculative')
  await assert.rejects(f.act('submit',{...proposal,finding:undefined}))
  await record('confirmed')
  await f.act('submit',{...proposal,finding:undefined})
  await f.act('verify')
  await record('speculative')
  await assert.rejects(f.act('packet',{},'first'))
  const result=await f.act('deliver')
  assert.deepEqual(result.summary.delivered,[])
  assert.equal(result.summary.speculative,1)
  assert.equal(f.read('calc.js'),buggy['calc.js'])
})

test('unknown impact and high risk survive a replacement proposal',async t=>{
  const f=await project(t)
  await f.act('submit',{...proposal,impact:'unknown',edits:[{path:'calc.js',before:'value + 1',after:'value - 3'}]})
  await f.act('verify')
  const newer=await f.act('submit',proposal)
  assert.equal(newer.impact,'unknown')
  assert.deepEqual((await f.act('deliver')).summary.delivered,[])
})

test('a replaced dependency invalidates child packets and permits an unchanged child to be rechecked',async t=>{
  const f=await project(t,{
    'child.js':'const enabled = 0\nmodule.exports = enabled\n',
    'child.test.js':"require('assert').equal(require('./child'),1)",
  })
  await f.act('submit',{...proposal,selfReview:undefined})
  await f.act('verify')
  const ticket=(await f.act('packet',{},'first')).ticket
  await f.act('review',{ticket,verdict:'approve',note:'Checked the result.'},'first')
  await f.act('submit',{...proposal,id:'second',depends:['first'],
    finding:{path:'child.js',line:1,issue:'Needs to be enabled.'},
    edits:[{path:'child.js',before:'enabled = 0',after:'enabled = 1'}],
    checks:[{argv:['node','child.test.js'],scope:'callers'}]})
  await f.act('verify')
  assert.ok((await f.act('packet',{},'second')).ticket)
  await f.act('review',{ticket,verdict:'reject',note:'Revise the parent.'},'first')
  const newParent=await f.act('submit',{...proposal,edits:[{path:'calc.js',before:'value + 1',after:'2 + value'}]})
  await assert.rejects(f.act('packet',{},'second'))
  const rebased=await f.act('recheck',{},'second')
  const child=rebased.groups.find(g=>g.id==='second')
  assert.deepEqual(child.dependencies,[newParent.digest])
  assert.ok(child.evidence.ok)
  assert.equal(rebased.attempts.filter(a=>a.group==='second').length,1)
})

test('token-only audit spending stays unmetered and no reader survives a tripped breaker',async t=>{
  const files=Object.fromEntries(Array.from({length:6},(_,i)=>['packages/p'+i+'/index.js','export const n=1']))
  const f=await project(t,files)
  await f.act('charge',{event:'a',phase:'audit',tokens:500})
  await f.act('charge',{event:'b',phase:'map',usd:0.5})
  assert.ok((await f.act('resume')).map.parallelism<=2)
  await f.act('charge',{event:'c',phase:'audit',usd:20})
  const {map}=await f.act('status')
  assert.deepEqual(map.tasks,[])
  assert.equal(map.parallelism,0)
})
