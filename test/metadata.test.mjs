import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync,
  rmSync, statSync, symlinkSync, unlinkSync, writeFileSync, writeSync,
} from 'node:fs'
import { isAbsolute, join, parse } from 'node:path'
import test from 'node:test'
import { guardMetadata, retainOriginal } from '../engine/metadata.mjs'
import { hash, projectStore } from '../engine/storage.mjs'
import { publish, recover } from '../engine/transaction.mjs'
import { entry, snapshot } from '../engine/workspace.mjs'
import { fixture } from './support.mjs'

const windows = process.platform === 'win32'
const linux = process.platform === 'linux'
const id = path => {
  const { dev, ino } = statSync(path, { bigint:true })
  return dev + ':' + ino
}

function publication(t) {
  const f = fixture(t, { one:'before', two:'before', untouched:'before' })
  const store = projectStore(f.root, f.home)
  const before = snapshot(store)
  const after = new Map(before.files)
  for (const path of ['one','two','added']) after.set(path, entry(Buffer.from('after'), before.files.get('one').mode))
  const deliver = () => publish(store, before, after, { run:'demo', groups:['fix'] })
  return { ...f, store, deliver, archive:join(store.dir,'originals') }
}

test('only replaced inodes survive cleanup, including late writes through a pre-publication handle', t => {
  const f = publication(t)
  const one = join(f.root,'one')
  const original = id(one)
  const second = id(join(f.root,'two'))
  const fd = openSync(one,'a')
  try {
    f.deliver()
    assert.equal(recover(f.store, () => {}).action,'delivered')
    writeSync(fd,' late')
  } finally { closeSync(fd) }
  assert.equal(f.read('one'),'after')
  assert.deepEqual(readdirSync(f.root).sort(), ['.git','added','one','two','untouched'])
  const retained = readdirSync(f.archive).map(name => join(f.archive,name))
  assert.deepEqual(retained.map(id).sort(),[original,second].sort())
  assert.equal(readFileSync(retained.find(path => id(path) === original),'utf8'),'before late')
})

test('publication refuses an NTFS stream or Linux xattr before moving any original',
  { skip:!windows && !linux }, t => {
    const f = publication(t)
    const path = join(f.root,'two')
    if (windows) writeFileSync(path + ':private','stream value')
    else execFileSync('/usr/bin/python3',['-IS','-c',
      'import os,sys; os.setxattr(sys.argv[1],"user.example",b"stream value")',path])
    const original = id(path)
    assert.throws(f.deliver)
    assert.equal(id(path),original)
    assert.equal(f.read('one'),'before')
    assert.deepEqual(readdirSync(f.root).sort(),['.git','one','two','untouched'])
    if (windows) assert.equal(f.read('two:private'),'stream value')
  })

function staged(t, mode = 0o644) {
  const path = "a [测试] ' $file"
  const stage = '.pit-stop-stage'
  const f = fixture(t,{ [path]:'before' })
  const store = projectStore(f.root,f.home)
  const target = join(store.root,path)
  const fresh = join(store.root,stage,'new')
  const old = join(store.root,stage,'old')
  mkdirSync(join(store.root,stage),{ mode:0o700 })
  writeFileSync(fresh,'after',{ mode })
  const edit = {
    path, stage, previous:hash('before'), next:hash('after'), original:id(target),
    staged:id(fresh), mode:statSync(target).mode & 0o777,
  }
  const install = () => {
    renameSync(target,old)
    renameSync(fresh,target)
  }
  return { ...f, store, target, fresh, old, edit, install, archive:join(store.dir,'originals') }
}

test('Windows inspects ordinary files without scanning for PowerShell modules', { skip:!windows }, t => {
  const f = staged(t)
  const bin = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0')
  const script = readFileSync(new URL('../engine/metadata-windows.ps1', import.meta.url), 'utf8')
  // A fresh private profile has no module analysis cache. Make accidental
  // discovery deterministic instead of asserting a machine-specific duration.
  const count = execFileSync(join(bin,'powershell.exe'), [
    '-NoLogo','-NoProfile','-NonInteractive','-Command',"$PSModuleAutoLoadingPreference = 'None'\n" + script,
  ], {
    cwd:bin, windowsHide:true, encoding:'utf8', timeout:30_000,
    input:JSON.stringify([[f.target,f.fresh]]),
    env:{ ...f.env, PSModulePath:join(bin,'Modules'), PSModuleAnalysisCachePath:join(f.tmp,'cache') },
  })
  assert.equal(count,'1')
})

test('both layouts accept ordinary files and cleanup retries require the exact archived inode', t => {
  const f = staged(t)
  guardMetadata(f.store,[f.edit])
  f.install()
  guardMetadata(f.store,[f.edit])
  retainOriginal(f.store,f.edit)
  retainOriginal(f.store,f.edit)
  const names = readdirSync(f.archive)
  assert.equal(names.length,1)
  assert.ok(names[0].includes(f.edit.previous))
  const saved = join(f.archive,names[0])
  assert.equal(id(saved),f.edit.original)
  unlinkSync(saved)
  writeFileSync(saved,'before')
  assert.throws(() => retainOriginal(f.store,f.edit))
  assert.notEqual(id(saved),id(f.old))
  renameSync(f.target,f.fresh)
  renameSync(f.old,f.target)
  assert.throws(() => guardMetadata(f.store,[f.edit]))
})

test('an archive redirection is refused during preflight and cleanup', t => {
  const f = staged(t)
  const other = join(f.tmp,'outside')
  mkdirSync(other)
  symlinkSync(other,f.archive,'junction')
  assert.throws(() => guardMetadata(f.store,[f.edit]))
  f.install()
  assert.throws(() => retainOriginal(f.store,f.edit))
  assert.deepEqual(readdirSync(other),[])
})

test('replacing the store directory with a link cannot redirect private data', t => {
  const f = staged(t)
  const other = join(f.tmp,'other')
  mkdirSync(other)
  renameSync(f.store.dir,join(f.tmp,'moved'))
  symlinkSync(other,f.store.dir,'junction')
  assert.throws(() => guardMetadata(f.store,[f.edit]))
  f.install()
  assert.throws(() => retainOriginal(f.store,f.edit))
  assert.deepEqual(readdirSync(other),[])
})

test('cross-volume replacement stops before the move', t => {
  const f = staged(t)
  const volume = windows ? process.env.PIT_STOP_TEST_OTHER_TMP : '/dev/shm'
  if (!volume || !isAbsolute(volume) || parse(volume).root === volume ||
      !existsSync(volume) || statSync(volume).dev === statSync(f.target).dev) return t.skip('no second temporary directory')
  let dir
  try { dir = mkdtempSync(join(volume,'pit-stop-test-')) }
  catch (error) {
    if (error.code === 'EACCES' || error.code === 'EPERM') return t.skip('second volume read-only')
    throw error
  }
  t.after(() => rmSync(dir,{ recursive:true, force:true }))
  assert.throws(() => guardMetadata({ ...f.store,dir },[f.edit]), /volume|retention/)
  assert.deepEqual(readdirSync(dir),[])
  assert.equal(id(f.target),f.edit.original)
  assert.equal(statSync(f.target).nlink,1)
  assert.ok(!existsSync(f.old))
})

test('a change to group access in staging blocks replacement', { skip:windows }, t => {
  const f = staged(t,0o604)
  if (!(f.edit.mode & 0o040)) return t.skip('umask excludes group read')
  assert.throws(() => guardMetadata(f.store,[f.edit]))
})

test('Linux access ACL with unchanged mode bits blocks replacement', { skip:!linux }, t => {
  const f = staged(t)
  execFileSync('/usr/bin/python3',['-IS','-c',`
import os, struct, sys
p = sys.argv[1]
m = os.stat(p).st_mode
none = 0xffffffff
entries = [(1,m>>6&7,none),(2,m>>6&7,os.getuid()),(4,m>>3&7,none),(16,m>>3&7,none),(32,m&7,none)]
acl = struct.pack('<I',2) + b''.join(struct.pack('<HHI',*entry) for entry in entries)
os.setxattr(p,'system.posix_acl_access',acl)
`,f.target])
  assert.equal(statSync(f.target).mode & 0o777,f.edit.mode)
  assert.throws(() => guardMetadata(f.store,[f.edit]))
})

test('a stream added to the moved original is caught before commit', { skip:!windows }, t => {
  const f = staged(t)
  f.install()
  writeFileSync(f.old + ':late','')
  assert.throws(() => guardMetadata(f.store,[f.edit]), error => !error.message.includes(f.root))
})

test('Windows hidden attribute blocks replacement', { skip:!windows }, t => {
  const f = staged(t)
  execFileSync(join(process.env.SystemRoot,'System32','attrib.exe'),['+h',f.target])
  assert.throws(() => guardMetadata(f.store,[f.edit]))
})

test('an NTFS file created with explicit access rules blocks replacement', { skip:!windows }, t => {
  const f = staged(t)
  // Create a disposable file with the same rights expressed explicitly.
  unlinkSync(f.target)
  execFileSync(join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
    ['-NoProfile','-NonInteractive','-Command',`
      $ErrorActionPreference = 'Stop'
      $acl = [IO.File]::GetAccessControl($env:SOURCE)
      $acl.SetAccessRuleProtection($true,$true)
      $file = [IO.File]::Create($env:TARGET,4096,'None',$acl)
      $file.Dispose()
    `], { env:{ ...f.env, SOURCE:f.fresh, TARGET:f.target },windowsHide:true })
  writeFileSync(f.target,'before')
  f.edit.original = id(f.target)
  assert.throws(() => guardMetadata(f.store,[f.edit]))
})
