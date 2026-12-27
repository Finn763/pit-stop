import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { fixture, buggy } from './support.mjs'
import { operate } from '../engine/main.mjs'

const grants = {trusted:true,execute:true,network:true,write:true}

test('CLI data home enables a private same-volume location without trusting project settings',t => {
  const f = fixture(t,buggy)
  const folder = join(f.tmp,'external data')
  mkdirSync(folder)
  const exec = (...args) => spawnSync(process.execPath,[fileURLToPath(new URL('../bin/pit-stop.mjs',import.meta.url)),...args],
    {env:f.env,encoding:'utf8',cwd:f.root})
  const a = exec('start','--audit','--data-home',folder)
  assert.equal(a.status,0,a.stderr)
  assert.equal(JSON.parse(a.stdout).mode,'audit')
  assert.ok(existsSync(join(folder,'.pit-stop','state')))
  assert.ok(!existsSync(join(f.home,'.pit-stop')))
  assert.equal(exec('start','--data-home',f.root).status,2)
  assert.ok(!existsSync(join(f.root,'.pit-stop')))
})

test('a private dependency outside the snapshot cannot supply missing program code',async t => {
  const f = fixture(t,{'check.js':"require('assert').equal(require('hidden-library'),42)"})
  f.put('node_modules/hidden-library/index.js','module.exports = 42',f.home)
  const options = {home:f.home,project:f.root,intent:'audit'}
  const {run} = await operate('start',options)
  const response = await operate('check',{...options,run,grants,data:{checks:[{argv:['node','check.js']}]}})
  assert.ok(['blocked','error'].includes(response.checks[0].result.status))
})

test('parent package type and import maps cannot change standalone Node behavior',async t => {
  const f = fixture(t,{'check.js':"require('assert').equal(1,1)",'import.cjs':"require('assert').equal(require('#outside'),42)"})
  const opts = {home:f.home,project:f.root,intent:'audit',grants}
  const {run} = await operate('start',opts)
  f.put('package.json',JSON.stringify({type:'module',imports:{'#outside':'./outside.cjs'}}),f.home)
  f.put('outside.cjs','module.exports = 42',f.home)
  const checks = ['check.js','import.cjs'].map(file=>({argv:['node',file]}))
  const result = await operate('check',{...opts,run,data:{checks}})
  assert.deepEqual(result.checks.map(c=>c.result.status),['passed','error'])
})

test('dependency-composed preimages survive partial delivery and a later unrelated user edit',async t => {
  const original = 'const a = 0\n// one\n// two\n// three\n// four\nconst b = 0\nmodule.exports = {a,b}\n'
  const f = fixture(t,{'lib.js':original,
    'test-a.js':"require('assert').equal(require('./lib').a,1)",
    'test-b.js':"require('assert').equal(require('./lib').b,1)"})
  const options = {home:f.home,project:f.root}
  const {run} = await operate('start',options)
  const act = (action,data={},group) => operate(action,{...options,run,data,group,grants})
  const check = id => ({argv:['node','test-'+id+'.js'],scope:'callers'})
  for (const id of ['a','b']) await act('submit',{id,kind:'bug',reason:'Use one.',selfReview:'Checked default values.',
    depends:id==='b'?['a']:[],finding:{path:'lib.js',line:id==='a'?1:6,issue:'Wrong value '+id},
    edits:[{path:'lib.js',before:id+' = 0',after:id+' = 1'}],checks:id==='a'?[check(id)]:[]})
  const partial = await act('deliver')
  assert.deepEqual(partial.summary.delivered,['a'],JSON.stringify(partial.summary))
  const user = f.read('lib.js') + '// added by user\n'
  f.put('lib.js',user)
  const final = await act('apply',{checks:[check('b')]},'b')
  assert.deepEqual(final.summary.delivered,['a','b'],JSON.stringify(final.summary.blockers))
  assert.equal(f.read('lib.js'),user.replace('b = 0','b = 1'))
  const dir = join(f.home,'.pit-stop','state',final.project,run)
  assert.deepEqual(readdirSync(dir).filter(file=>file.endsWith('.ancestor')),[])
})
