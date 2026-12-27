import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { operate } from '../engine/main.mjs'
import { fixture } from './support.mjs'

test('discovery in one language cannot certify a cross-language repair with unknown impact',async t=>{
  const python=process.platform==='win32'?'python':'python3'
  const f=fixture(t,{
    'web.js':'const rate = 0\nmodule.exports = rate\n',
    'web.test.js':"require('node:test')('rate',()=>require('assert').equal(require('./web'),1))\n",
    'batch.py':'rate = 0\n',
    'test_batch.py':'import batch, unittest\nclass TestBatch(unittest.TestCase):\n    def test_rate(self): self.assertEqual(batch.rate,1)\n',
  })
  if (spawnSync(python,['-ISB','--version'],{cwd:f.tmp,env:f.env}).status!==0) return t.skip('Python unavailable')
  const options={home:f.home,project:f.root}
  const {run}=await operate('start',options)
  const grants={trusted:true,execute:true,network:true,write:true}
  const call=(action,data,group)=>operate(action,{...options,run,data,group,grants})
  await call('submit',{
    id:'rates',kind:'bug',finding:{path:'web.js',line:1,issue:'Batch and web defaults must both be one.'},
    impact:'unknown',reason:'Update both delivery paths.',selfReview:'Checked both defaults.',
    edits:['web.js','batch.py'].map(path=>({path,before:'rate = 0',after:'rate = 1'})),
    checks:[{argv:['node','--test'],scope:'suite'}],
  })
  const first=await call('deliver')
  assert.deepEqual(first.summary.delivered,[])
  assert.equal(first.groups[0].evidence.suite,false)
  assert.match(first.summary.blockers[0].reasons.join(),/python/i)
  assert.match(f.read('web.js'),/rate = 0/)
  assert.match(f.read('batch.py'),/rate = 0/)
  const next=await call('apply',{checks:[{argv:[python,'-m','unittest'],scope:'suite'}]},'rates')
  assert.deepEqual(next.summary.delivered,['rates'],JSON.stringify(next.summary.blockers))
  assert.equal(next.groups[0].evidence.suite,true)
  assert.equal(next.combinations.at(-1).results[0].checks.length,2)
  assert.match(f.read('web.js'),/rate = 1/)
  assert.match(f.read('batch.py'),/rate = 1/)
})
