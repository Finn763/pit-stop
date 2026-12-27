import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture, buggy } from './support.mjs'
import { projectStore } from '../engine/storage.mjs'
import { snapshot, entry } from '../engine/workspace.mjs'
import { normalizeChecks, examine } from '../engine/acceptance.mjs'

const grant = {trusted:true,network:true,execute:true}
const check = { argv:['node','test.js'], scope:'callers' }
const group = { kind:'bug', checks: [check], risk:'low' }

function setup(t, extra = {}) {
  const f = fixture(t,{...buggy,...extra})
  const store = projectStore(f.root,f.home)
  const source = snapshot(store).files
  const fixed = new Map(source).set('calc.js',entry(Buffer.from(buggy['calc.js'].replace('+ 1','+ 2'))))
  const verify = (g = group, after = fixed, permits = grant) =>
    examine(store,source,after,{...g, checks:normalizeChecks(g.checks)}, permits, {remaining:100})
  return {f,store,source,fixed,verify}
}

test('red-green evidence requires real execution and test effects never reach the target', async t => {
  const x = setup(t, {'test.js': "require('fs').writeFileSync('calc.js.bak','testing');\n" + buggy['test.js']})
  const pass = await x.verify()
  assert.ok(pass.ok,JSON.stringify(pass))
  assert.equal(pass.checks[0].before.status,'failed')
  assert.equal(pass.checks[0].after.status,'passed')
  assert.equal(pass.reproduced,true)
  assert.equal(x.f.read('calc.js'),buggy['calc.js'])
  assert.throws(() => x.f.read('calc.js.bak'))
  assert.equal((await x.verify(group,x.fixed,{})).ok,false)
  assert.equal((await x.verify({...group,checks:[]})).ok,false)
  assert.equal((await x.verify({...group,risk:'high'})).ok,false)
})

test('only a repeatable explicitly unrelated failure can coexist with a passing repair', async t => {
  const x = setup(t,{
    'old.js':"console.error('legacy-failure');process.exitCode=1",
    'regress.js':"require('node:assert').equal(require('./calc').answer(),2)",
    'missing.js':"require('not-available')",
  })
  const extra = (file,scope='unrelated') => x.verify({...group,checks:[check,{argv:['node',file],scope}]})
  const legacy = await extra('old.js')
  assert.equal(legacy.ok,true,JSON.stringify(legacy))
  assert.equal(legacy.checks[1].status,'pre-existing')
  assert.equal(legacy.checks[1].repeat.status,'failed')
  for (const result of [await extra('old.js','related'),await extra('regress.js'),await extra('missing.js')]) {
    assert.equal(result.ok,false,JSON.stringify(result))
  }
})

test('a targeted pass cannot stand in for the suite and a vacuous check cannot pass a refactor', async t => {
  const x = setup(t,{'empty.js':'// no assertions\n','caller.js':"require('assert').ok(require('./calc').answer() > 0)"})
  const checkScript = (file,scope) => x.verify({kind:'refactor',checks:[{scope,argv:['node',file]}]})
  assert.ok(!(await checkScript('empty.js','callers')).ok)
  assert.ok(!(await checkScript('caller.js','suite')).ok)
  assert.ok((await checkScript('caller.js','callers')).ok)
  assert.ok(!(await checkScript('test.js','callers')).ok)
  assert.throws(() => normalizeChecks([{argv:['node','--eval','api_key=pretend-secret-value'],scope:'callers'}]))
})

test('new regression tests run on both revisions with unchanged verification inputs', async t => {
  const x = setup(t)
  x.fixed.set('repro.test.js',entry(Buffer.from(buggy['test.js'])))
  const receipt = await x.verify({...group,checks:[{argv:['node','repro.test.js'],scope:'callers'}]})
  assert.ok(receipt.ok,JSON.stringify(receipt))
  assert.equal(receipt.reproduced,true)
})

test('performance claims require repeated comparable measurements and preservation checks', async t => {
  const x = setup(t, {
    'caller.js': "require('assert').ok(require('./calc').answer() > 0)",
    'metric.js': "console.log(require('./calc').answer())",
  })
  const test = {argv:['node','caller.js'],scope:'callers'}
  const measure = {argv:['node','metric.js'],type:'measure',better:'higher',unit:'items'}
  const run = checks => x.verify({kind:'performance',checks})
  assert.ok(!(await run([test])).ok)
  const good = await run([test,measure])
  assert.ok(good.ok,JSON.stringify(good))
  assert.deepEqual(good.checks[1].measurement.before,[2,2,2])
  assert.deepEqual(good.checks[1].measurement.after,[3,3,3])
  assert.ok(!(await run([test,{...measure,better:'lower'}])).ok)
})
