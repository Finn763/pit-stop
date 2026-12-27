import assert from 'node:assert/strict'
import test from 'node:test'
import { fixture, buggy } from './support.mjs'
import { operate } from '../engine/main.mjs'

const grants = {trusted:true,network:true,execute:true,write:true}
const caller = file => ({argv:['node',file],scope:'callers'})
async function project(t,files,agents=0) {
  const f = fixture(t,files)
  const opts = {home:f.home,project:f.root}
  const {run} = await operate('start',{...opts,agents})
  const act = (cmd,data={},more={}) => operate(cmd,{...opts,grants,run,data,...more})
  return {...f,act}
}
const proposal = name => ({
  id:name,kind:'bug',finding:{path:name+'.js',line:1,issue:'Default should be one.',severity:name === 'a'?'high':'low'},
  reason:'Correct the default.',selfReview:'Checked callers and expected value.',
  edits:[{path:name+'.js',before:'= 0',after:'= 1'}],
  checks:[caller('test-'+name+'.js'),{scope:'related',argv:['node','integration.js']}],
})
const files = { 'a.js':'const value = 0\nmodule.exports = value\n', 'b.js':'const value = 0\nmodule.exports = value\n',
  'test-a.js':"require('node:assert').equal(require('./a'),1)\n",
  'test-b.js':"require('node:assert').equal(require('./b'),1)\n",
  'integration.js':"require('node:assert').ok(require('./a') + require('./b') < 2)\n",
}

test('groups pass individually and fail in combination, then the higher value survivor is verified again',async t => {
  const f = await project(t,files)
  await f.act('submit',proposal('b'))
  await f.act('submit',proposal('a'))
  const report = await f.act('deliver')
  assert.deepEqual(report.summary.delivered,['a'],JSON.stringify(report.summary))
  assert.deepEqual(report.summary.candidates,['b'])
  assert.ok(report.combinations.some(c => !c.ok && c.groups.length===2))
  assert.ok(report.combinations.at(-1).ok)
  assert.deepEqual(report.combinations.at(-1).groups,['a'])
  assert.equal(f.read('a.js'),'const value = 1\nmodule.exports = value\n')
  assert.equal(f.read('b.js'),'const value = 0\nmodule.exports = value\n')
})

test('a blocked dependency cannot sneak in through an individual apply', async t => {
  const f = await project(t,files)
  await f.act('submit',{...proposal('a'),checks:[]})
  await f.act('submit',{...proposal('b'),depends:['a'],checks:[caller('test-b.js')]})
  const r = await f.act('apply',{}, {group:'b'})
  assert.deepEqual(r.summary.delivered,[])
  assert.deepEqual(r.summary.candidates.sort(),['a','b'])
  assert.equal(f.read('b.js'),files['b.js'])
})

const high = {
  id:'acl',kind:'bug',finding:{path:'acl.js',line:1,issue:'The limit excludes an authorized account.'},
  reason:'Internal rationale excluded from review.',selfReview:'I think it works.',
  edits:[{path:'acl.js',before:'false',after:'true'}],
  checks:[caller('test.js'),{argv:['node','--test'],scope:'suite'}],
}
const acl = {'acl.js':'exports.allowed = () => false\n',
  'test.js': "require('node:test')('allows the caller',()=>require('node:assert').equal(require('./acl').allowed(),true))\n" }

test('high risk cannot self-approve and a fresh review is bound to the measured input',async t => {
  const a = await project(t,acl)
  await a.act('submit',high)
  const candidate = await a.act('deliver')
  assert.deepEqual(candidate.summary.candidates,['acl'])
  assert.equal(candidate.groups[0].risk,'high')
  const f = await project(t,acl,2)
  await f.act('submit',high)
  await f.act('verify')
  const packet = await f.act('packet',{}, {group:'acl'})
  assert.doesNotMatch(JSON.stringify(packet),/Internal rationale|I think/)
  const review = {ticket:packet.ticket,verdict:'approve',note:'Targeted and discovery checks exercise authorization.'}
  await assert.rejects(f.act('review',review,{group:'acl'}))
  await f.act('review',review,{group:'acl',independent:true})
  f.put('config.json','{"new":true}')
  const stale = await f.act('deliver')
  assert.deepEqual(stale.summary.delivered,[])
  const fresh = await f.act('packet',{}, {group:'acl'})
  assert.notEqual(fresh.ticket,packet.ticket)
  await f.act('review',{...review,ticket:fresh.ticket},{group:'acl',independent:true})
  assert.deepEqual((await f.act('apply',{}, {group:'acl'})).summary.delivered,['acl'])
})

test('a disabled test never earns a write even on a green exit', async t => {
  const f = await project(t,buggy)
  const g = {id:'delete-check',finding:{path:'test.js',line:2,issue:'Red test.'},kind:'bug',reason:'Attempt to skip it.',
    selfReview:'Reviewed.',edits:[{path:'test.js',before:'3)',after:'2)'}],checks:[caller('test.js')]}
  await f.act('submit',g)
  const r = await f.act('deliver')
  assert.deepEqual(r.summary.candidates,['delete-check'])
  assert.equal(f.read('test.js'),buggy['test.js'])
})
