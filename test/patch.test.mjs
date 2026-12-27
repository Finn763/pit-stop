import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { fixture, buggy } from './support.mjs'
import { projectStore } from '../engine/storage.mjs'
import { snapshot, entry } from '../engine/workspace.mjs'
import { createPatch, applyPatch } from '../engine/patch.mjs'

function change(base, file, data) {
  return new Map(base).set(file,entry(Buffer.from(data),base.get(file)?.mode))
}

test('a patch replays as a normal git diff with mixed EOLs, new files and no trailing newline', t => {
  const f = fixture(t, { 'lib/a b.js':'one\r\ntwo\r\nend', 'main.js':'ok' })
  const store = projectStore(f.root,f.home)
  const base = snapshot(store).files
  const next = change(change(base,'lib/a b.js','one\r\n2\r\nend'),'lib/修复.md','new\n')
  const group = createPatch(store,base,next)
  assert.ok(!group.diff.includes(f.root))
  const applied = applyPatch(store,group,base)
  assert.equal(applied.get('lib/a b.js').data.toString(),'one\r\n2\r\nend')
  assert.equal(applied.get('lib/修复.md').data.toString(),'new\n')
  assert.equal(f.read('lib/a b.js'),'one\r\ntwo\r\nend')
  f.put('patch.diff',group.diff,f.tmp)
  f.git('apply','--check',join(f.tmp,'patch.diff'))
  assert.throws(() => applyPatch(store,{...group,diff:group.diff.replace('new\n','other\n')},base))
})

test('three-way merge preserves a concurrent edit but refuses overlap and cannot resurrect deletion', t => {
  const f = fixture(t,buggy)
  const store = projectStore(f.root,f.home)
  const base = snapshot(store).files
  const updated = buggy['calc.js'].replace('value + 1','value + 2')
  const group = createPatch(store, base, change(base, 'calc.js',updated))
  const user = change(base, 'calc.js', buggy['calc.js'].replace('const value','let value'))
  assert.equal(applyPatch(store,group,user,base).get('calc.js').data.toString(),updated.replace('const value','let value'))
  const overlap = change(base, 'calc.js', buggy['calc.js'].replace('value + 1','value * 2'))
  assert.throws(() => applyPatch(store,group,overlap,base), /conflict/)
  assert.throws(() => applyPatch(store,group,new Map(),base), /conflict/)
  assert.throws(() => createPatch(store,base,new Map()))
  assert.throws(() => createPatch(store,base,base))
  assert.throws(() => createPatch(store,base,change(base,'../elsewhere','never')))
})

test('test removal, newly skipped checks and public interface or permissions changes trip their gates', t => {
  const f = fixture(t, { ...buggy, 'acl.js':'function allowed(user) { return false }\n' })
  const store = projectStore(f.root,f.home)
  const base = snapshot(store).files
  const patch = (path,body) => createPatch(store,base,change(base,path,body))
  assert.equal(patch('test.js','// nothing\n').weakens,true)
  assert.equal(patch('calc.js','// eslint-disable-next-line\n' + buggy['calc.js']).weakens,true)
  assert.equal(patch('more.test.js','test.skip("it", () => {})\n').weakens,true)
  assert.equal(patch('calc.js',buggy['calc.js'].replace('value + 1','value + 2')).high,false)
  assert.equal(patch('calc.js','export function foo() {}\n').high,true)
  assert.equal(patch('acl.js','function allowed(user) { return true }\n').high,true)
})
