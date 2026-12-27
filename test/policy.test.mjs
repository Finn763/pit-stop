import assert from 'node:assert/strict'
import test from 'node:test'
import { charge, costs, finding, registerAttempt, validateZones } from '../engine/policy.mjs'
import { entry } from '../engine/workspace.mjs'

test('the $20 breaker uses cumulative phase costs across workers, rework, serialization and repeated events', () => {
  const state = { usage:[] }
  assert.equal(costs(state).status,'unavailable')
  charge(state,{event:'one',phase:'fix',usd:9.50,tokens:100})
  charge(state,{event:'two',phase:'audit',usd:18})
  charge(state,{event:'two',phase:'audit',usd:18})
  assert.equal(costs(state).total,27.50)
  assert.ok(!state.stopped)
  charge(state,{event:'three',phase:'review',usd:10.49,estimated:true})
  const copy = JSON.parse(JSON.stringify(state))
  assert.equal(costs(copy).status,'estimated')
  assert.ok(!copy.stopped)
  charge(copy,{event:'four',phase:'rework',usd:0.01})
  assert.equal(copy.stopped,'fix')
  assert.equal(costs(copy).phases.fix,20)
  assert.throws(() => charge(copy,{event:'hack',phase:'fix',usd:-2}))
  assert.throws(() => charge(copy,{event:'reset',phase:'fix-2',usd:1}))
})

test('findings must have recheckable anchors and safe identifiers and text', () => {
  const files = new Map([['lib/x',entry(Buffer.from('one\ntwo\n'))]])
  const f = {id:'bad-comparison',path:'lib/x',line:2,issue:'The limit drops the last item.'}
  assert.equal(finding(files,f).line,2)
  for(const change of [{line:3},{line:0},{path:'missing'},{id:'../alias'},{issue:'password=obviously-sensitive'},{confidence:'random'}]){
    assert.throws(()=>finding(files,{...f,...change}))
  }
  assert.deepEqual(validateZones(['./private/','SECURE']),['private','SECURE'])
  assert.throws(() => validateZones(['../outside']))
})

test('known failed proposals cannot spend free rounds after a restart or rename', () => {
  const state = { attempts:[], maxRounds:3 }
  registerAttempt(state,'a','one')
  state.attempts[0].result='failed'
  assert.throws(()=>registerAttempt(state,'a','one'))
  assert.throws(()=>registerAttempt(state,'other','one'))
  registerAttempt(state,'a','two')
  state.attempts[1].result='failed'
  assert.throws(()=>registerAttempt(JSON.parse(JSON.stringify(state)),'a','three'), /stagnant/)
  const short = { attempts:[],maxRounds:1 }
  registerAttempt(short,'a','one')
  assert.throws(()=>registerAttempt(short,'a','two'),/round/)
})
