import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fixture, buggy } from './support.mjs'
import { operate } from '../engine/main.mjs'

const grants = {trusted:true,network:true,execute:true,write:true}

async function run(f) {
  const location = {project:f.root,home:f.home}
  const {run} = await operate('start',location)
  return (action,data={},group) => operate(action,{...location,run,group,data,grants})
}

test('30 confirmed findings, 15 fixes, 10 delivered and 5 individual candidates',async t => {
  const f = fixture(t)
  const findings = []
  for(let i=0;i<30;i++) {
    const path = 'values/item-' + i + '.js'
    f.put(path,'const value = 0\nmodule.exports = value\n')
    findings.push({id:'item-'+i,path,line:1,issue:'Item '+i+' has the wrong initial value.'})
  }
  f.git('add','values/item-0.js')
  const index = readFileSync(join(f.root,'.git/index'))
  const action = await run(f)
  await action('record',{findings,deep:findings.map(f=>f.path)})
  for (let i=0;i<15;i++) {
    const {path,id} = findings[i]
    const spec = 'test_item_'+i+'.js'
    await action('submit',{id,kind:'bug',reason:'Initialize the item to its intended value.',
      selfReview:'Reviewed the value and its consumers.',
      edits:[{path,before:'value = 0',after:'value = '+(i+1)}],
      fixtures:i<10?[{path:spec,source:"require('assert').equal(require('./"+path+"'),"+(i+1)+")"}]:[],
      checks:i<10?[{argv:['node',spec],scope:'callers'}]:[],
    })
  }
  const result = await action('deliver')
  assert.equal(result.summary.findings,30)
  assert.equal(result.summary.proposed,15)
  assert.deepEqual(result.summary.delivered,findings.slice(0,10).map(f=>f.id))
  assert.deepEqual(result.summary.candidates,findings.slice(10,15).map(f=>f.id))
  assert.equal(result.combinations.at(-1).results.length,10)
  assert.deepEqual(readFileSync(join(f.root,'.git/index')),index)
  for (const [i,{id,path}] of findings.entries()) {
    const value = i < 10 ? i + 1 : 0
    assert.equal(f.read(path),'const value = '+value+'\nmodule.exports = value\n')
    if (i >= 10 && i<15) assert.match(await action('patch',{},id),/^\+const value = \d+/m)
  }
  const details = await action('show',{},'item-2')
  assert.equal(details.finding.line,1)
  assert.equal(details.group.status,'delivered')
  assert.equal(details.combinations.at(-1).ok,true)
  assert.ok(details.group.evidence.checks[0].before.digest)
  assert.equal((await action('show',{},'item-11')).group.status,'candidate')
  assert.deepEqual(readdirSync(f.root).sort(),['.git','values'])
})

test('a pending patch on the same file can be revalidated after delivery and later unrelated edits',async t => {
  const f = fixture(t,{'lib.js':'const a = 0\n// one\n// two\n// three\n// four\nconst b = 0\nmodule.exports = {a,b}\n'})
  const action = await run(f)
  for(const id of ['a','b']) {
    await action('submit',{id,kind:'bug',reason:'Enable the documented value.',selfReview:'Consumer tested.',
      finding:{path:'lib.js',line:id==='a'?1:6,issue:'Wrong default for '+id},
      edits:[{path:'lib.js',before:id+' = 0',after:id+' = 1'}],
      fixtures:[{path:'test_'+id+'.js',source:"require('assert').equal(require('./lib')."+id+",1)"}],
      checks:id==='a'?[{argv:['node','test_a.js'],scope:'callers'}]:[],
    })
  }
  const partial = await action('deliver')
  assert.deepEqual(partial.summary.delivered,['a'])
  assert.deepEqual(partial.summary.candidates,['b'])
  const base = f.read('lib.js')
  f.put('lib.js','// user change\n'+base)
  const done = await action('apply',{checks:[{argv:['node','test_b.js'],scope:'callers'}]},'b')
  assert.deepEqual(done.summary.delivered,['a','b'], JSON.stringify(done.summary))
  assert.equal(f.read('lib.js'),'// user change\n'+base.replace('b = 0','b = 1'))
})

test('concurrent runs keep different IDs and the second cannot overwrite a delivered fix or claim duplicate credit',async t => {
  const f = fixture(t,buggy)
  const a = await run(f)
  const b = await run(f)
  const sample = {id:'offset',kind:'bug',reason:'Change the offset.',selfReview:'Caller verified.',
    finding:{path:'calc.js',line:5,issue:'Bad result.'},
    edits:[{path:'calc.js',before:'value + 1',after:'value + 2'}],
    checks:[{argv:['node','test.js'],scope:'callers'}]}
  await a('submit',sample)
  await b('submit',sample)
  const result = await a('deliver')
  const other = await b('deliver')
  assert.notEqual(result.run,other.run)
  assert.deepEqual(result.summary.delivered,['offset'])
  assert.deepEqual(other.summary.delivered,[])
  assert.equal(f.read('calc.js'),buggy['calc.js'].replace('+ 1','+ 2'))
  assert.ok(!existsSync(join(f.root,'.pit-stop')))
})
