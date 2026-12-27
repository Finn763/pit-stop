import assert from 'node:assert/strict'
import { existsSync, readdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { operate } from '../engine/main.mjs'
import { projectStore } from '../engine/storage.mjs'
import { excludedPath, snapshot } from '../engine/workspace.mjs'
import { buggy, fixture } from './support.mjs'

const options = f => ({project:f.root,home:f.home})
const change = (id,path) => ({
  id,kind:'bug',reason:'Provide the required file.',selfReview:'Checked the caller.',
  finding:{path:'calc.js',line:5,issue:'Missing input for '+id},
  edits:[{path,before:null,after:'shared'}],
  checks:[{argv:['node','test_'+id+'.js'],scope:'callers'}],
  fixtures:[{path:'test_'+id+'.js',source:"require('assert').ok(require('fs').existsSync('"+path+"'))"}],
})

test('a project subdirectory cannot silently lose its parent index and ignore rules',async t=>{
  const f=fixture(t,{'.gitignore':'packages/local.txt\n','packages/local.txt':'private','packages/app.js':'ok'})
  f.git('add','packages/app.js')
  const nested=await operate('start',{project:join(f.root,'packages'),home:f.home})
  assert.equal(nested.mode,'basic')
  assert.match(nested.reason,/root.*scope/i)
  const full=await operate('start',{...options(f),scope:['packages']})
  assert.equal(full.mode,'repair')
  assert.equal(full.map.coverage.inScope,1)
  assert.ok(!JSON.stringify(full).includes('local.txt'))
})

test('ignored and opaque inputs remain protected after removal, including descendants',async t=>{
  const f=fixture(t,{...buggy,'.gitignore':'generated/\nlocal.txt\n',
    'generated/mine':'private','local.txt':'private','hidden/.gitignore':Buffer.from([0,1]),'hidden/mine':'private'})
  const opts=options(f)
  const {run}=await operate('start',opts)
  for (const path of ['generated/mine','local.txt','hidden/mine']) unlinkSync(join(f.root,path))
  f.put('.gitignore','')
  f.put('hidden/.gitignore','')
  for (const path of ['generated/mine','local.txt','hidden/mine']) {
    await assert.rejects(operate('submit',{...opts,run,data:change('example',path)}),/excluded|protected/)
  }
})

test('a reserved deleted file cannot return as a parent of added files',t=>{
  const f=fixture(t,{...buggy,'pending':'old'})
  f.git('add','pending')
  unlinkSync(join(f.root,'pending'))
  assert.ok(excludedPath(snapshot(projectStore(f.root,f.home)),'pending/new.txt'))
})

test('a newly ignored addition stays pending without blocking an unrelated valid group',async t=>{
  const f=fixture(t,{...buggy,'.gitignore':'# no exclusions\n'})
  const opts=options(f)
  const {run}=await operate('start',opts)
  for (const [id,path] of [['ignored','cache/report.txt'],['normal','value.txt']]) {
    await operate('submit',{...opts,run,data:change(id,path)})
  }
  f.put('.gitignore','cache/\n')
  const r=await operate('deliver',{...opts,run,grants:{trusted:true,execute:true,write:true,network:true}})
  assert.deepEqual(r.summary.delivered,['normal'],JSON.stringify(r.summary.blockers))
  assert.deepEqual(r.summary.candidates,['ignored'])
  assert.match(r.summary.blockers[0].reasons.join(),/excluded|ignored/)
  assert.equal(f.read('value.txt'),'shared')
  assert.ok(!existsSync(join(f.root,'cache')))
  assert.ok(!readdirSync(f.root).some(name=>name.startsWith('.pit-stop')))
})

test('a nested repository is outside the parent even with a stale tracked path',t=>{
  const f=fixture(t,{...buggy,'module/app.js':'parent'})
  f.git('add','module/app.js')
  f.git('init','-q','module')
  f.put('module/app.js','nested')
  const snap=snapshot(projectStore(f.root,f.home))
  assert.ok(!snap.files.has('module/app.js'))
  assert.ok(excludedPath(snap,'module/new.js'))
})
