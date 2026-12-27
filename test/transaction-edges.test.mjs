import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  closeSync, existsSync, fsyncSync, openSync, readdirSync, renameSync, statSync, unlinkSync, writeSync,
} from 'node:fs'
import { isAbsolute, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { load, projectStore } from '../engine/storage.mjs'
import { recover } from '../engine/transaction.mjs'
import { fixture } from './support.mjs'

function project(t) {
  const f = fixture(t,{one:'one',two:'two'})
  return {...f,store:projectStore(f.root,f.home)}
}

function run(f,when) {
  const helper = ['moved','linked'].includes(when) ? './crash-child.mjs' : './transaction-edges-child.mjs'
  const child = spawnSync(process.execPath,[fileURLToPath(new URL(helper,import.meta.url)),f.root,f.home,when],
    {env:f.env,encoding:'utf8'})
  assert.equal(child.status,['editor','journal'].includes(when) ? 0 : 83,child.stderr)
}

function originals(f) {
  const dir = join(f.store.dir,'originals')
  return existsSync(dir) ? readdirSync(dir).filter(name => statSync(join(dir,name)).isFile())
    .map(name => 'originals/' + name) : []
}

function manual(f,result,path) {
  assert.equal(result.action,'manual')
  assert.equal(result.run,'demo')
  assert.ok(Array.isArray(result.issues),'manual recovery must explain the affected files')
  assert.deepEqual(result.issues.map(item => item.path),[path])
  const [issue] = result.issues
  assert.equal(typeof issue.reason,'string')
  assert.ok(issue.reason.trim())
  assert.ok(Array.isArray(issue.locations))
  for (const location of issue.locations) {
    assert.equal(typeof location,'string')
    assert.ok(location && !isAbsolute(location) && !location.split(/[\\/]/).includes('..'))
    assert.ok([f.root,f.store.dir].some(dir => statSync(join(dir,location),{throwIfNoEntry:false})?.isFile()),
      'reported location must be an existing file: ' + location)
  }
  return issue.locations.map(name => name.replaceAll('\\','/')).sort()
}

test('an editor opened on the installed version can still save after rollback',t => {
  const f = project(t)
  run(f,'moved')
  assert.equal(f.read('one'),'changed')
  const fd = openSync(join(f.root,'one'),'a')
  try {
    assert.equal(recover(f.store).action,'rolled-back')
    writeSync(fd,' late save')
    fsyncSync(fd)
  } finally { closeSync(fd) }
  assert.equal(f.read('one'),'one')
  assert.equal(f.read('two'),'two')
  assert.equal(recover(f.store).action,'none')
  assert.ok(originals(f).some(name => f.read(name,f.store.dir) === 'changed late save'),
    'the rolled-back inode must remain reachable under originals/')
})

for (const boundary of ['linked','moved']) {
  test('open handles to both file generations survive rollback at ' + boundary, t => {
    const f = project(t)
    const target = join(f.root,'one')
    const previous = openSync(target,'a')
    try {
      run(f,boundary)
      const installed = openSync(target,'a')
      try {
        const status = recover(f.store)
        assert.equal(status.action,'rolled-back',JSON.stringify(status.issues))
        writeSync(previous,' saved original')
        writeSync(installed,' saved proposal')
      } finally { closeSync(installed) }
    } finally { closeSync(previous) }
    assert.equal(f.read('one'),'one saved original')
    assert.ok(originals(f).some(name => f.read(name,f.store.dir) === 'changed saved proposal'))
    assert.deepEqual(readdirSync(f.root).sort(),['.git','one','two'])
    assert.deepEqual(readdirSync(f.store.dir).filter(n => n.startsWith('retiring-')),[])
  })
}

test('Windows revalidates the archive before releasing a retiring original',
  {skip:process.platform !== 'win32'},t => {
    const f = project(t)
    const fd = openSync(join(f.root,'two'),'a')
    let pending
    try {
      run(f,'retiring')
      pending = readdirSync(f.store.dir).find(name => name.startsWith('retiring-'))
      assert.ok(pending)
      assert.equal(f.read(pending,f.store.dir),'two')
      const saved = originals(f).find(name => f.read(name,f.store.dir) === 'two')
      assert.ok(saved)
      unlinkSync(join(f.store.dir,saved))
      writeSync(fd,' late save')
      fsyncSync(fd)
    } finally { closeSync(fd) }
    assert.equal(f.read(pending,f.store.dir),'two late save')
    const result = recover(f.store,() => {})
    assert.equal(f.read('two'),'changed')
    const archived = originals(f).some(name => f.read(name,f.store.dir) === 'two late save')
    if (result.action === 'manual') {
      const locations = manual(f,result,'two')
      assert.ok(locations.some(name => [f.store.dir,f.root].some(dir =>
        existsSync(join(dir,name)) && f.read(name,dir) === 'two late save')))
    } else {
      assert.equal(result.action,'delivered')
      assert.ok(archived,'cleanup removed the only surviving original')
    }
  })

test('deletion after linking but before the installed receipt is never undone',t => {
  const f = project(t)
  run(f,'linked')
  const [one] = load(f.store,'transaction').edits
  assert.equal(f.read('one'),'changed')
  unlinkSync(join(f.root,'one'))
  const result = recover(f.store)
  assert.ok(!existsSync(join(f.root,'one')),'recovery resurrected the deleted file')
  assert.equal(f.read('two'),'two')
  if (result.action === 'manual') {
    const locations = manual(f,result,'one')
    assert.ok(locations.some(name => name === one.stage + '/old' ? f.read(name) === 'one' :
      originals(f).includes(name) && f.read(name,f.store.dir) === 'one'))
  } else {
    assert.equal(result.action,'rolled-back')
    assert.ok(originals(f).some(name => f.read(name,f.store.dir) === 'one'))
  }
})

test('an atomic editor save on the untouched second target does not strand the transaction',t => {
  const f = project(t)
  run(f,'editor')
  assert.equal(f.read('one'),'one')
  assert.equal(f.read('two'),'editor saved two')
  assert.ok(['none','rolled-back'].includes(recover(f.store).action))
  assert.equal(recover(f.store).action,'none')
  assert.deepEqual(readdirSync(f.root).sort(),['.git','one','two'])
})

for (const scenario of ['missing backup','missing stage','editor save']) {
  test('manual recovery reports extant files after ' + scenario,t => {
    const f = project(t)
    run(f,'moved')
    const [one,two] = load(f.store,'transaction').edits
    const old = one.stage + '/old'
    if (scenario === 'missing backup') unlinkSync(join(f.root,old))
    if (scenario === 'missing stage') renameSync(join(f.root,two.stage),join(f.tmp,'set-aside'))
    if (scenario === 'editor save') f.put('one','editor saved one')
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = recover(f.store)
      if (scenario === 'missing stage') {
        assert.equal(f.read('one'),'one')
        assert.ok(!existsSync(join(f.root,'two')))
        assert.deepEqual(manual(f,result,'two'),[])
      } else {
        assert.equal(f.read('two'),'two')
        assert.equal(f.read('one'),scenario === 'editor save' ? 'editor saved one' : 'changed')
        if (scenario === 'editor save') assert.equal(f.read(old),'one')
        assert.deepEqual(manual(f,result,'one'),scenario === 'editor save' ? [old,'one'].sort() : ['one'])
      }
    }
  })
}

test('a partial journal write during staging leaves no temporary record or blocked project',t => {
  const f = project(t)
  run(f,'journal')
  assert.equal(f.read('one'),'one')
  assert.equal(f.read('two'),'two')
  assert.deepEqual(readdirSync(f.store.dir).filter(name => name.startsWith('.tmp-')),[])
  assert.ok(['none','rolled-back'].includes(recover(f.store).action))
  assert.equal(recover(f.store).action,'none')
  assert.deepEqual(readdirSync(f.root).sort(),['.git','one','two'])
})
