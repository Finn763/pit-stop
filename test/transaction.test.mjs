import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, symlinkSync, statSync, renameSync, unlinkSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { load, projectStore } from '../engine/storage.mjs'
import { snapshot, entry } from '../engine/workspace.mjs'
import { publish, recover } from '../engine/transaction.mjs'
import { fixture } from './support.mjs'

function interrupted(t, stage, code = 83) {
  const f = fixture(t, {one:'one',two:'two'})
  const child = spawnSync(process.execPath, [fileURLToPath(new URL('./crash-child.mjs',import.meta.url)), f.root,f.home,stage], {env:f.env, encoding:'utf8'})
  assert.equal(child.status,code,child.stderr)
  return {...f, store:projectStore(f.root,f.home)}
}

for (const condition of ['missing backup','replaced backup','missing stage','user deletion']) {
  test('interrupted publication preserves ambiguous ownership after ' + condition,t => {
    const f = interrupted(t,'moved')
    const txn = load(f.store,'transaction')
    const [one,two] = txn.edits
    const old = join(f.root,one.stage,'old')
    if (condition === 'missing backup') unlinkSync(old)
    if (condition === 'replaced backup') {
      renameSync(old,join(f.tmp,'moved-backup'))
      f.put(one.stage+'/old','other')
    }
    if (condition === 'missing stage') renameSync(join(f.root,two.stage),join(f.tmp,'moved-stage'))
    if (condition === 'user deletion') unlinkSync(join(f.root,'one'))
    const result = recover(f.store)
    assert.equal(result.action,'manual')
    assert.equal(recover(f.store).action,'manual')
    assert.equal(load(f.store,'transaction').run,'demo')
    if (condition === 'user deletion') {
      assert.ok(!existsSync(join(f.root,'one')))
      assert.equal(f.read(one.stage+'/old'),'one')
    } else if (condition === 'missing stage') {
      assert.ok(!existsSync(join(f.root,'two')))
      assert.equal(f.read('moved-stage/old',f.tmp),'two')
    } else assert.equal(f.read('one'),'changed')
    if (condition === 'replaced backup') assert.equal(f.read(one.stage+'/old'),'other')
  })
}

for (const stage of ['partial','prepared','moved','linked','error','undo']) {
  test('rollback keeps both original files when interrupted at ' + stage, t => {
    const f = interrupted(t,stage, stage === 'error' ? 42 : 83)
    const status = recover(f.store, () => assert.fail('not committed'))
    assert.equal(f.read('one'),'one')
    assert.equal(f.read('two'),'two')
    if (stage !== 'error') assert.equal(status.action, 'rolled-back')
    assert.deepEqual(readdirSync(f.root).sort(),['.git','one','two'])
    assert.equal(recover(f.store).action,'none')
  })
}

test('a crash after commit completes the receipt exactly once without rolling back delivered changes', t => {
  const f = interrupted(t,'committed')
  const delivered = []
  const finish = record => delivered.push(...record.groups)
  assert.equal(recover(f.store,finish).action,'delivered')
  assert.equal(recover(f.store,finish).action,'none')
  assert.equal(f.read('one'),'changed')
  assert.equal(f.read('two'),'changed')
  assert.deepEqual(delivered,['fix'])
})

test('recovery preserves an edit after interruption and leaves its original separately accessible', t => {
  const f = interrupted(t,'moved')
  f.put('one','edited later')
  const result = recover(f.store)
  assert.equal(result.action, 'manual')
  assert.equal(f.read('one'),'edited later')
  assert.equal(f.read('two'),'two')
  assert.equal(f.read(result.retained[0] + '/old'),'one')
})

test('a concurrent recreation between move and link is never overwritten', t => {
  const f = interrupted(t,'racing',42)
  assert.equal(f.read('two'),'concurrent')
  assert.equal(f.read('one'),'one')
  assert.equal(recover(f.store).action,'manual')
})

test('publication rejects changed input or an alias and only writes verified paths', t => {
  const f = fixture(t,{a:'x',b:'y'})
  const store = projectStore(f.root,f.home)
  const before = snapshot(store)
  const after = new Map(before.files)
  after.set('a',entry(Buffer.from('new'),after.get('a').mode))
  const meta = { run:'demo',groups:['g'] }
  f.put('b','changed config')
  assert.throws(() => publish(store,before,after,meta))
  assert.equal(f.read('a'),'x')
  f.put('b','y')
  symlinkSync(f.home, join(f.root,'alias'),'junction')
  after.set('alias/would-escape',entry(Buffer.from('no')))
  assert.throws(() => publish(store,before,after,meta))
  assert.ok(!existsSync(join(f.home,'would-escape')))
  after.delete('alias/would-escape')
  after.set('nested/file',entry(Buffer.from('added'),statSync(join(f.root,'a')).mode & 0o777))
  publish(store,before,after,meta)
  assert.equal(recover(store,() => {}).action,'delivered')
  assert.equal(f.read('a'),'new')
  assert.equal(f.read('nested/file'),'added')
  assert.deepEqual(readdirSync(f.root).sort(),['.git','a','alias','b','nested'])
})
