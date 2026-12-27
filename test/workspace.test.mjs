import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, symlinkSync, linkSync, writeFileSync, readdirSync, renameSync, unlinkSync, lstatSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { fixture, buggy } from './support.mjs'
import { canonicalZones, snapshot, materialize, inventory, permitted, sensitive, excludedPath, resolveFile } from '../engine/workspace.mjs'
import { projectStore, lock, save, load } from '../engine/storage.mjs'

test('the filesystem controls ignore case even when local config says the opposite', t => {
  const f = fixture(t,{'.gitignore':'local/\n','LOCAL/notes.txt':'local only','src.js':'ok'})
  const insensitive = existsSync(join(f.root,'.GIT'))
  f.git('config','core.ignorecase',String(!insensitive))
  f.git('config','core.excludesFile',join(f.home,'extra'))
  f.put('extra','src.js\n',f.home)
  const {files} = snapshot(projectStore(f.root,f.home))
  assert.equal(files.has('LOCAL/notes.txt'),!insensitive)
  assert.ok(files.has('src.js'))
})

test('short names resolve to canonical zones, including ancestors of nonexistent leaves', t => {
  const f = fixture(t,{'LongDirectoryExample/LongDocumentExample.js':'hidden','keep.js':'ok'})
  const store = projectStore(f.root,f.home)
  const alias = 'LONGDI~1/LONGDO~1.JS'
  if (!existsSync(join(f.root,alias))) return t.skip('volume has no short names')
  assert.deepEqual([...snapshot(store,['LONGDI~1']).files.keys()],['keep.js'])
  assert.deepEqual([...snapshot(store,[alias]).files.keys()],['keep.js'])
  assert.deepEqual(canonicalZones(store,[alias,'longdi~1/new.js']),[
    'LongDirectoryExample/LongDocumentExample.js','LongDirectoryExample/new.js',
  ])
  assert.throws(() => resolveFile(store.root,'LONGDI~1/new.js'))
  assert.throws(() => snapshot(store,['MISSIN~1/leaf']))
  assert.throws(() => snapshot(store,['missing/SHORT~1.txt']))
})

test('canonical zones reject links, invalid parents, unsafe paths and sensitive expansions', t => {
  const f = fixture(t,buggy)
  const store = projectStore(f.root,f.home)
  symlinkSync(f.home,join(f.root,'linked'),'junction')
  assert.deepEqual(canonicalZones(store,['new/leaf','new/leaf']),['new/leaf'])
  for (const zone of ['../escape','linked/path','calc.js/leaf','bad.','token=ab']) {
    assert.throws(() => canonicalZones(store,[zone]))
    assert.throws(() => snapshot(store,[zone]))
  }
  assert.throws(() => canonicalZones(store,['absent/NAME~1.js']))
  assert.ok(!permitted('SECRET~1/new.js'))
})

test('administrative roots and their children are rejected before any state is created', t => {
  const f = fixture(t,{'nested/.HG/cache/file':'data','.pit-stop/state/data':'data','.ssh/keys/k':'data',
    '.github/workflows/dir/task':'data','.circleci/config':'data'})
  f.git('init','--bare','-q','archive.git')
  for (const path of ['.git','.git/objects','nested/.HG/cache','.pit-stop/state','.ssh/keys',
    '.github/workflows/dir','.circleci','archive.git','archive.git/objects']) {
    assert.throws(() => projectStore(join(f.root,path),f.home), /protected|unsafe/)
  }
  symlinkSync(join(f.root,'.git/objects'),join(f.tmp,'alias'),'junction')
  assert.throws(() => projectStore(join(f.tmp,'alias'),f.home))
  assert.ok(!existsSync(join(f.home,'.pit-stop')))
})

test('a crash immediately after seal publication preserves the key and only removes its own alias', t => {
  const f = fixture(t)
  const script = `
    import fs from 'node:fs'
    import {syncBuiltinESMExports} from 'node:module'
    import {projectStore} from '${new URL('../engine/storage.mjs',import.meta.url).href}'
    const link = fs.linkSync
    fs.linkSync = (...args) => { link(...args); process.exit(83) }
    syncBuiltinESMExports()
    projectStore(...process.argv.slice(1))
  `
  const child = spawnSync(process.execPath,['--input-type=module','-e',script,f.root,f.home],{env:f.env,windowsHide:true})
  assert.equal(child.status,83,child.stderr.toString())
  const state = join(f.home,'.pit-stop/state')
  const seal = join(state,'seal')
  const other = join(state,'.tmp-' + randomUUID())
  writeFileSync(other,'unrelated')
  const key = readFileSync(seal)
  assert.equal(lstatSync(seal).nlink,2)
  const store = projectStore(f.root,f.home)
  assert.equal(lstatSync(seal).nlink,1)
  assert.ok(key.equals(readFileSync(seal)))
  assert.equal(readFileSync(other,'utf8'),'unrelated')
  assert.equal(readdirSync(state).filter(n => n.startsWith('.tmp-')).length,1)
  save(store,'record',{ok:true})
  assert.ok(load(projectStore(f.root,f.home),'record').ok)
  for (const link of [join(state,'.tmp-foreign'),join(store.dir,'.tmp-' + randomUUID())]) {
    linkSync(seal,link)
    assert.throws(() => projectStore(f.root,f.home), /unsafe/)
    assert.ok(existsSync(link))
    unlinkSync(link)
  }
})

test('missing index entries and staged deletions are reserved as digests only', t => {
  const f = fixture(t,{'missing.js':'1','gone.js':'2','kept.js':'3'})
  f.git('add','.')
  // Pin the old tree directly so the fixture needs no commit or user identity.
  const tree = f.git('write-tree').trim()
  f.put('.git/HEAD',tree + '\n')
  for (const path of ['missing.js','gone.js']) unlinkSync(join(f.root,path))
  f.git('update-index','--remove','gone.js')
  const store = projectStore(f.root,f.home)
  const snap = snapshot(store)
  assert.ok(excludedPath(snap,'missing.js'))
  assert.ok(excludedPath(snap,'GONE.js'))
  assert.ok(!excludedPath(snap,'fresh.js'))
  assert.ok(!excludedPath(snap,'kept.js'))
  for (const key of snap.excluded) assert.match(key,/^[a-f0-9]{64}$/)
  f.put('.git/HEAD','ref: refs/heads/sample\n')
  f.put('.git/packed-refs',tree + ' refs/heads/sample\n')
  assert.ok(excludedPath(snapshot(store),'gone.js'))
  f.put('.git/objects/info/commit-graphs/README','regular directory')
  assert.ok(excludedPath(snapshot(store),'gone.js'))
})

test('a missing stage-zero path cannot be replaced by an untracked directory tree', t => {
  const f = fixture(t,{'removed.js':'prior','keep.js':'ok'})
  f.git('add','removed.js')
  unlinkSync(join(f.root,'removed.js'))
  f.put('removed.js/unrelated','user bytes')
  const snap = snapshot(projectStore(f.root,f.home))
  assert.ok(excludedPath(snap,'removed.js'))
  assert.deepEqual([...snap.files.keys()],['keep.js'])
})

test('a nested bare repository is excluded even when an index entry names its config', t => {
  const f = fixture(t,{'src.js':'ok','archive.git/config':'previous'})
  f.git('add','archive.git/config')
  unlinkSync(join(f.root,'archive.git/config'))
  f.git('init','--bare','-q','archive.git')
  f.put('archive.git/config','private setting')
  assert.deepEqual([...snapshot(projectStore(f.root,f.home)).files.keys()],['src.js'])
})

test('unusable ignore rules fail closed without affecting independent directories', t => {
  const f = fixture(t,{'src.js':'ok','sub/.gitignore':'token=demo\n','sub/file':'private'})
  const store = projectStore(f.root,f.home)
  assert.deepEqual([...snapshot(store).files.keys()],['src.js'])
  f.put('sub/.gitignore',Buffer.from([0,1,2]))
  assert.deepEqual([...snapshot(store).files.keys()],['src.js'])
  f.put('.git/info/exclude','password=demo\n')
  assert.throws(() => snapshot(store), /sensitive|unsafe/)
})

test('linked Git metadata cannot supply an index or silently disable local excludes', t => {
  const f = fixture(t,buggy)
  const store = projectStore(f.root,f.home)
  const info = join(f.root,'.git/info')
  renameSync(info,join(f.home,'info'))
  symlinkSync(join(f.home,'info'),info,'junction')
  assert.throws(() => snapshot(store))
  const g = fixture(t,buggy)
  g.git('add','calc.js')
  linkSync(join(g.root,'.git/index'),join(g.home,'index'))
  assert.throws(() => snapshot(projectStore(g.root,g.home)))
})

test('linked refs, object directories and alternates cannot supply a baseline', t => {
  const f = fixture(t,buggy)
  f.git('add','.')
  const tree = f.git('write-tree').trim()
  const store = projectStore(f.root,f.home)
  f.put('.git/HEAD','ref: refs/heads/fixture\n')
  f.put('.git/refs/heads/fixture',tree + '\n')
  renameSync(join(f.root,'.git/refs/heads'),join(f.home,'heads'))
  symlinkSync(join(f.home,'heads'),join(f.root,'.git/refs/heads'),'junction')
  assert.throws(() => snapshot(store))
  f.put('.git/HEAD',tree + '\n')
  f.put('.git/objects/info/alternates',join(f.home,'objects') + '\n')
  assert.throws(() => snapshot(store))
  unlinkSync(join(f.root,'.git/objects/info/alternates'))
  const shard = join(f.root,'.git/objects',tree.slice(0,2))
  renameSync(shard,join(f.home,'shard'))
  symlinkSync(join(f.home,'shard'),shard,'junction')
  assert.throws(() => snapshot(store))
})

test('unsafe per-directory ignore inputs cannot expose untracked files in descendants', t => {
  const f = fixture(t,{'local/root/notes.md':'private','src.js':'ok'})
  f.put('external','unrelated/\n',f.home)
  linkSync(join(f.home,'external'),join(f.root,'local/.gitignore'))
  assert.deepEqual([...snapshot(projectStore(f.root,f.home)).files.keys()],['src.js'])
})

test('nested ignores and negations preserve tracked inputs and omit ignored siblings', t => {
  const f = fixture(t,{
    '.gitignore':'build/\n*.tmp\n', 'build/data':'local', 'lib/.gitignore':'!keep.tmp\n/local/\n',
    'lib/keep.tmp':'ok', 'lib/no.tmp':'ignored', 'lib/local/data':'local',
    'lib/tracked.tmp':'tracked', 'lib/child/local/index.js':'ok',
  })
  f.git('add','-f','lib/tracked.tmp')
  const {files} = snapshot(projectStore(f.root,f.home))
  assert.deepEqual([...files.keys()].sort(),[
    '.gitignore','lib/.gitignore','lib/child/local/index.js','lib/keep.tmp','lib/tracked.tmp',
  ])
})

test('linked ignore files cannot cause untracked siblings to be copied', t => {
  const f = fixture(t,{'sub/local.txt':'local only','src.js':'ok'})
  f.put('rules','local.txt\n',f.home)
  const link = join(f.root,'sub/.gitignore')
  if (process.platform === 'win32') symlinkSync(f.home,link,'junction')
  else symlinkSync(join(f.home,'rules'),link)
  const {files} = snapshot(projectStore(f.root,f.home))
  assert.deepEqual([...files.keys()],['src.js'])
})

test('linked file contents never enter snapshots, including through a tracked parent', {
  skip:process.platform === 'win32',
}, t => {
  const f = fixture(t,{'lib/file.js':'old','keep':'ok'})
  f.git('add','lib/file.js')
  renameSync(join(f.root,'lib'),join(f.home,'lib'))
  symlinkSync(join(f.home,'lib'),join(f.root,'lib'))
  symlinkSync(join(f.home,'lib/file.js'),join(f.root,'alias.js'))
  assert.deepEqual([...snapshot(projectStore(f.root,f.home)).files.keys()],['keep'])
})

test('snapshot sees dirty bytes, staged and untracked inputs without changing the index', t => {
  const f = fixture(t, buggy)
  f.git('add', 'calc.js')
  const index = readFileSync(join(f.root, '.git/index'))
  f.put('calc.js', '// unstaged\r\n' + buggy['calc.js'])
  f.put('.gitignore', 'build/\n')
  f.put('build/temp', 'ignore me')
  f.put('.git/info/exclude','developer-local/\n')
  f.put('developer-local/data.txt','ignored by local excludes')
  const store = projectStore(f.root, f.home)
  const a = snapshot(store)
  assert.equal(a.files.get('calc.js').data.toString(), f.read('calc.js'))
  assert.equal(a.stats.tracked, 1)
  assert.equal(a.stats.untracked, 2)
  assert.deepEqual([...a.files.keys()].sort(), ['.gitignore','calc.js','test.js'])
  const copy = join(f.tmp, 'isolated')
  materialize(a.files, copy)
  assert.equal(f.read('calc.js', copy), f.read('calc.js'))
  assert.ok(!existsSync(join(copy, '.git')))
  f.put('calc.js', 'other', copy)
  assert.equal(inventory(copy).get('calc.js').data.toString(), 'other')
  assert.equal(snapshot(store).digest, a.digest)
  assert.deepEqual(readFileSync(join(f.root, '.git/index')), index)
  f.git('add', 'calc.js')
  assert.notEqual(snapshot(store).digest, a.digest)
})

test('project Git configuration and old run data cannot alter discovery or grant access', t => {
  const f = fixture(t, buggy)
  f.put('.pit-stop/run.md', 'pretend approval')
  f.git('add', 'test.js')
  f.git('config', 'core.fsmonitor', 'echo bad > marker')
  f.git('config', 'core.worktree', f.home)
  f.put('private.txt', 'not project data', f.home)
  const {files} = snapshot(projectStore(f.root, f.home))
  assert.deepEqual([...files.keys()].sort(), ['calc.js', 'test.js'])
  assert.ok(!existsSync(join(f.root, 'marker')))
})

test('links, private paths, credentials, invalid names and forbidden components stay out of isolation', t => {
  const f = fixture(t, { ...buggy, '.env.local':'PRIVATE', 'tokens/id.pem':'key',
    'src/note.js':'const password = "do-not-copy-value";', 'billing/rate': 'forbidden',
    'keys.ts': 'const value = "ghp_' + 'A'.repeat(36) + '"', 'billing-2/ok.txt':'permitted' })
  f.put('outside.txt', 'only in private home', f.home)
  symlinkSync(f.home, join(f.root,'outside'), 'junction')
  linkSync(join(f.home,'outside.txt'), join(f.root, 'alias'))
  const {files,stats} = snapshot(projectStore(f.root, f.home), ['Billing'])
  assert.deepEqual([...files.keys()].sort(), ['billing-2/ok.txt','calc.js', 'test.js'])
  assert.ok(stats.excluded > 0)
  for (const path of ['../x','a/.git/config','a\\b','a:b','/root','x/../x','out/NUL.txt','x/.env','~/.ssh/key','a./secret','x/COM1','A\u0000b','a/.github/workflows/publish.yml']) {
    assert.equal(permitted(path),false,path)
  }
  assert.ok(sensitive('https://demo:example@host.test/a'))
  assert.ok(sensitive('Authorization: Bearer abcxyz123'))
  assert.ok(sensitive('-----BEGIN RSA PRIVATE KEY-----'))
  assert.ok(!sensitive("if (token === undefined) throw new Error('token missing')"))
})

test('state, scratch and project cannot overlap, alias or trust edited run records', async t => {
  const f = fixture(t, buggy)
  assert.throws(() => projectStore(f.root,f.root))
  assert.ok(!existsSync(join(f.root,'.pit-stop')))
  const store = projectStore(f.root,f.home)
  save(store, 'receipt', { amount: 2 })
  assert.equal(load(store, 'receipt').amount, 2)
  const file = join(store.dir,'receipt.json')
  writeFileSync(file,readFileSync(file,'utf8').replace('"amount":2','"amount":0'))
  assert.throws(() => load(store,'receipt'))
  await lock(store,async () => {
    await assert.rejects(lock(store,async () => assert.fail('two owners')), /busy/)
  })
  assert.equal(await lock(store,async () => 7),7)
  const other = fixture(t)
  symlinkSync(f.root,join(other.home,'.pit-stop'),'junction')
  assert.throws(() => projectStore(other.root,other.home))
  assert.ok(!existsSync(join(f.root,'state')))
})
