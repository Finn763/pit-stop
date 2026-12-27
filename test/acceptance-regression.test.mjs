import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { normalizeChecks } from '../engine/acceptance.mjs'
import { fixture } from './support.mjs'

const bin = fileURLToPath(new URL('../bin/pit-stop.mjs',import.meta.url))
const suite = {argv:['node','--test'],scope:'suite'}
const caller = file => ({argv:['node',file],scope:'callers'})
const defaults = {
  'a.js':'const a = 0\nmodule.exports = a\n',
  'b.js':'const b = 0\nmodule.exports = b\n',
  'caller.js':"require('node:assert').equal(require('./b'),1)\n",
}
const proposal = (id,checks,extra = {}) => ({
  id,kind:'bug',reason:'Correct the default.',selfReview:'Checked consumers.',
  finding:{path:id+'.js',line:1,issue:'Incorrect default for '+id},
  edits:[{path:id+'.js',before:'= 0',after:'= 1'}],checks,...extra,
})

function project(t,files) {
  const f = fixture(t,{...defaults,...files})
  let run
  function call(action,data = {},group) {
    const args = [bin,action,...(run ? [run] : []),...(group ? [group] : []),
      '--project',f.root,'--data-home',f.home,'--stdin']
    if (['deliver','apply','check'].includes(action)) {
      args.push('--grant',action === 'check' ? 'trusted,execute,offline' : 'trusted,execute,offline,write')
    }
    const child = spawnSync(process.execPath,args,{cwd:f.tmp,env:f.env,input:JSON.stringify(data),encoding:'utf8'})
    assert.equal(child.status,0,child.stderr)
    return JSON.parse(child.stdout)
  }
  run = call('start').run
  assert.ok(run)
  return {...f,call}
}

test('discovery cannot credit a red-to-green suite when the loop runs no assertions',t => {
  const f = project(t,{
    'a.js':'const rows = [0]\nmodule.exports = rows\n',
    'test.js':"const assert = require('node:assert')\nrequire('node:test')('rows',()=>{\n  for (const n of require('./a')) assert.ok(n > 0)\n})\n",
  })
  f.call('submit',proposal('a',[suite],{edits:[{path:'a.js',before:'[0]',after:'[]'}]}))
  const result = f.call('deliver')
  const receipt = result.groups[0].evidence.checks[0]
  assert.equal(receipt.before.status,'failed')
  assert.equal(receipt.after.status,'passed')
  assert.equal(receipt.after.assertions,0)
  assert.deepEqual(result.summary.delivered,[])
  assert.equal(result.groups[0].evidence.suite,false)
  assert.match(f.read('a.js'),/\[0\]/)
})

test('a newly published test.js runs against the original behavior before accepting a refactor',t => {
  const f = project(t,{'other.test.js':"require('node:assert').ok(require('./a') >= 0)\n"})
  const data = proposal('a',[suite],{kind:'refactor'})
  data.edits.push({path:'test.js',before:null,after:"require('node:assert').equal(require('./a'),1)\n"})
  f.call('submit',data)
  const result = f.call('deliver')
  const receipt = result.groups[0].evidence.checks[0]
  assert.equal(receipt.before.status,'failed')
  assert.equal(receipt.after.status,'passed')
  assert.deepEqual(result.summary.delivered,[])
  assert.equal(f.read('a.js'),defaults['a.js'])
})

test('explicit regression scripts outside discovery conventions are present on both sides',t => {
  const f = project(t)
  const data = proposal('a',[caller('./regression.cjs')])
  data.edits.push({path:'regression.cjs',before:null,after:"require('node:assert').equal(require('./a'),1)\n"})
  f.call('submit',data)
  const result = f.call('deliver')
  assert.deepEqual(result.summary.delivered,['a'])
  assert.equal(result.groups[0].evidence.reproduced,true)
})

test('unittest includes discovered and explicitly selected new tests on the baseline',t => {
  const python = process.platform === 'win32' ? 'python' : 'python3'
  const f = project(t,{'calc.py':'value = 0\n'})
  if (spawnSync(python,['-ISB','--version'],{cwd:f.tmp,env:f.env}).status !== 0) return t.skip('Python unavailable')
  const checks = [{argv:[python,'-m','unittest'],scope:'suite'},
    {argv:[python,'-m','unittest','custom.Case.test_value'],scope:'related'}]
  const source = 'import unittest, calc\nclass Case(unittest.TestCase):\n    def test_value(self): self.assertEqual(calc.value, 1)\n'
  const data = proposal('a',checks,{
    finding:{path:'calc.py',line:1,issue:'Incorrect default.'},
    edits:[{path:'calc.py',before:'= 0',after:'= 1'},
      {path:'testCalc.py',before:null,after:source},{path:'custom.py',before:null,after:source}],
  })
  f.call('submit',data)
  const result = f.call('deliver')
  const evidence = result.groups[0].evidence
  assert.deepEqual(evidence.checks.map(c => [c.before.status,c.after.status]),[['failed','passed'],['failed','passed']])
  assert.equal(result.groups[0].evidence.reproduced,true)
})

function partial(f,data) {
  f.call('submit',data)
  f.call('submit',proposal('b',[],{depends:['a']}))
  const first = f.call('deliver')
  assert.deepEqual(first.summary.delivered,['a'],JSON.stringify(first.summary.blockers))
  return first.groups[0].evidence.checks
}

test('applying a candidate preserves each original benchmark even with shared units',t => {
  const f = project(t,{
    'behavior.js':"require('node:assert').ok(require('./a') >= 0)\n",
    'first.js':"console.log(100 - 10 * require('./a'))\n",
    'second.js':"console.log(10 - 5 * require('./a') + 20 * require('./b'))\n",
  })
  const measure = file => ({type:'measure',argv:['node',file],better:'lower',unit:'ms'})
  const checks = [caller('behavior.js'),measure('first.js'),measure('second.js')]
  const first = partial(f,proposal('a',checks,{kind:'performance'}))
  assert.deepEqual(first[2].measurement.before,[10,10,10])
  const result = f.call('apply',{checks:[caller('caller.js')]},'b')
  const preserved = result.combinations.at(-1).results[0]
  assert.equal(preserved.checks[1].status,'passed')
  assert.deepEqual(preserved.checks[2].measurement.after,[25,25,25])
  assert.equal(preserved.ok,false)
  assert.deepEqual(result.summary.delivered,['a'])
  assert.equal(f.read('b.js'),defaults['b.js'])
})

test('a later apply cannot adopt a weakened caller as its new assertion baseline',t => {
  const single = "require('node:assert').equal(require('./a'),1)\n"
  const f = project(t,{'guard.js':single+"require('node:assert').ok(require('./a')+require('./b') < 2)\n"})
  const first = partial(f,proposal('a',[caller('guard.js')]))
  assert.equal(first[0].after.assertions,2)
  f.put('guard.js',single)
  f.call('resume')
  const result = f.call('apply',{checks:[caller('caller.js')]},'b')
  const preserved = result.combinations.at(-1).results[0]
  assert.equal(preserved.checks[0].before.assertions,1)
  assert.equal(preserved.ok,false)
  assert.deepEqual(result.summary.delivered,['a'])
  assert.equal(f.read('b.js'),defaults['b.js'])
})

test('a previously passing guard cannot be reclassified as a pre-existing failure',t => {
  const f = project(t,{
    'guard.js':"require('node:assert').equal(require('./a'),1)\n",
    'legacy.js':"require('node:assert').ok(true)\n",
  })
  partial(f,proposal('a',[caller('guard.js'),{argv:['node','legacy.js'],scope:'unrelated'}]))
  f.put('legacy.js',"require('node:assert').ok(false)\n")
  const result = f.call('apply',{checks:[caller('caller.js')]},'b')
  assert.deepEqual(result.summary.delivered,['a'])
  assert.equal(result.combinations.at(-1).results[0].ok,false)
})

test('a delivered suite keeps its test count even when the assertion count is unchanged',t => {
  const header = "const test = require('node:test'), assert = require('node:assert'), a = require('./a')\n"
  const f = project(t,{'test.js':header+"test('value',()=>assert.equal(a,1))\ntest('type',()=>assert.ok(Number.isInteger(a)))\n"})
  const first = partial(f,proposal('a',[suite]))
  assert.equal(first[0].after.tests,2)
  f.put('test.js',header+"test('value',()=>{ assert.equal(a,1); assert.ok(Number.isInteger(a)) })\n")
  const result = f.call('apply',{checks:[caller('caller.js')]},'b')
  const preserved = result.combinations.at(-1).results[0]
  assert.equal(preserved.checks[0].before.tests,1)
  assert.equal(preserved.checks[0].before.assertions,first[0].after.assertions)
  assert.deepEqual(result.summary.delivered,['a'])
})

test('only Go test accepts dot and recursive local package selectors',() => {
  for (const selector of ['.','./...','./pkg/...','./one/two-2/...']) {
    const argv = ['go','test',selector]
    assert.deepEqual(normalizeChecks([{argv}])[0].argv,argv)
    assert.throws(() => normalizeChecks([{argv:['node',selector]}]))
    assert.throws(() => normalizeChecks([{type:'build',argv}]))
  }
  for (const selector of ['../...','./../...','./pkg//...','./pkg/./...','./.git/...','./node_modules/...',
    './pkg\\...','/pkg/...','./pkg/.../more','./secrets/...','./pkg./...']) {
    assert.throws(() => normalizeChecks([{argv:['go','test',selector]}]),selector)
  }
})

test('Go root and subtree selectors reach the offline runner through check',t => {
  const source = 'package example\nimport "testing"\nfunc TestLocal(t *testing.T) { if 2+2 != 4 { t.Fatal() } }\n'
  const f = project(t,{'go.mod':'module example\n\ngo 1.20\n','local_test.go':source,'pkg/sub/local_test.go':source})
  if (spawnSync('go',['version'],{cwd:f.tmp,env:{...f.env,GOTOOLCHAIN:'local',GOENV:'off'}}).status !== 0) return t.skip('Go unavailable')
  const {checks} = f.call('check',{checks:[{argv:['go','test','.','./pkg/...'],timeoutMs:120000}]})
  assert.equal(checks[0].result.status,'passed',JSON.stringify(checks[0]))
  assert.equal(checks[0].result.tests,2)
})
