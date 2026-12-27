import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fixture, buggy } from './support.mjs'
import { operate } from '../engine/main.mjs'

const sample = {id:'bounds',kind:'bug',finding:{path:'calc.js',line:5,issue:'Offset is too small.'},
  reason:'Use a two-unit offset.',selfReview:'Inspected callers and checked boundaries.',
  edits:[{path:'calc.js',before:'value + 1',after:'value + 2'}],
  fixtures:[{path:'test_offset.js',source:buggy['test.js']}],
  checks:[{argv:['node','test_offset.js'],scope:'callers'}]}
const grants = {trusted:true,network:true,execute:true,write:true}

test('independent, inspection-ready regression fixtures survive restart and never ship in the project patch',async t => {
  const f = fixture(t,{'calc.js':buggy['calc.js']})
  const opts = {project:f.root,home:f.home}
  const {run} = await operate('start',opts)
  const call = (action,data={}) => operate(action,{...opts,run,data,grants})
  await call('submit',sample)
  const result = await call('deliver')
  assert.deepEqual(result.summary.delivered,['bounds'])
  assert.ok(result.groups[0].evidence.reproduced)
  assert.ok(!JSON.stringify(result).includes('assert.equal('))
  assert.ok(!existsSync(join(f.root,'test_offset.js')))
  const diff = await operate('patch',{...opts,run,group:'bounds'})
  assert.ok(!diff.includes('test_offset.js'))
})

test('verification fixtures cannot overwrite files, carry sensitive text, escape or bypass forbidden paths',async t => {
  const f = fixture(t,buggy)
  const opts = {project:f.root,home:f.home,forbidden:['test_denied.js']}
  const {run} = await operate('start',opts)
  for (const file of ['test.js','../test.js','test_denied.js','calc.js','node_modules/test.js','.env']) {
    const data = {...sample,fixtures:[{path:file,source:'throw Error()'}]}
    await assert.rejects(operate('submit',{...opts,run,data}))
  }
  const data = {...sample,fixtures:[{path:'test_private.js',source:'const password="abcdefg"'}]}
  await assert.rejects(operate('submit',{...opts,run,data}))
  assert.equal(f.read('test.js'),buggy['test.js'])
})

test('changed or missing fixtures invalidate acceptance instead of using a target-supplied replacement', async t => {
  const f = fixture(t,{'calc.js':buggy['calc.js']})
  const opts = {project:f.root,home:f.home}
  const {run} = await operate('start',opts)
  await operate('submit',{...opts,run,data:sample})
  f.put('test_offset.js',buggy['test.js'])
  const result = await operate('deliver',{...opts,run,grants})
  assert.deepEqual(result.summary.delivered,[])
  assert.equal(f.read('calc.js'),buggy['calc.js'])
})
