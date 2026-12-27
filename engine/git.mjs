import { spawnSync } from 'node:child_process'
import { join, dirname, isAbsolute, delimiter } from 'node:path'
import { lstatSync, readdirSync, realpathSync, mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { inside, readRegular, requireThat, stat, Stop } from './storage.mjs'

export function scratch(store, task) {
  const dir = mkdtempSync(join(store.dir, 'scratch-'))
  try { return task(dir) }
  finally { rmSync(dir, { recursive:true, force:true, maxRetries:3 }) }
}

function executable(store) {
  const name = process.platform === 'win32' ? 'git.exe' : 'git'
  for (const parent of (process.env.PATH || '').split(delimiter)) {
    if (!isAbsolute(parent)) continue
    try {
      const path = realpathSync.native(join(parent,name))
      if (!inside(store.root,path) && stat(path).isFile()) return path
    } catch { /* unavailable PATH entry */ }
  }
  throw new Stop('trusted Git executable unavailable')
}

export function gitProbe(target) {
  try {
    const git = executable({root:realpathSync.native(target)})
    const result = spawnSync(git,['--version'],{
      cwd:dirname(git), windowsHide:true, timeout:5000, encoding:'utf8',
      env:process.platform === 'win32' ? {SystemRoot:process.env.SystemRoot} : {},
    })
    const version = /^git version ([0-9][a-zA-Z0-9.\-]*)/.exec(result.stdout)?.[1]
    if (version && result.status === 0) return {available:true,version}
  } catch { /* A capability probe must remain useful when Git is missing. */ }
  return {available:false,reason:'trusted Git unavailable for this target'}
}

// Never discover a Git directory from the project. The synthetic repository
// has no config, hooks, remotes, attribute drivers, includes or alternates.
export function plumbing(store, dir) {
  const git = executable(store)
  const meta = join(dir,'meta')
  mkdirSync(meta)
  mkdirSync(join(meta,'objects'))
  mkdirSync(join(meta,'refs'))
  writeFileSync(join(meta,'HEAD'), 'ref: refs/heads/main\n')
  const env = {
    GIT_CONFIG_NOSYSTEM:'1', GIT_CONFIG_GLOBAL:join(meta,'empty'),
    GIT_ATTR_NOSYSTEM:'1', GIT_OPTIONAL_LOCKS:'0', GIT_TERMINAL_PROMPT:'0',
    GIT_ALLOW_PROTOCOL:'', GIT_NO_LAZY_FETCH:'1', GIT_DIR:meta,
    GIT_NO_REPLACE_OBJECTS:'1', HOME:dir, LC_ALL:'C', TMPDIR:dir,
    ...(process.platform === 'win32' ? { SystemRoot:process.env.SystemRoot, TEMP:dir, TMP:dir } : {}),
  }
  function run(args, { tree = dir, allowed = [0], input, objects, ignoreCase = false } = {}) {
    const result = spawnSync(git, ['--no-pager','-c','core.autocrlf=false','-c','core.fsmonitor=false',
      '-c','core.ignorecase=' + ignoreCase, ...args], {
      env:{ ...env, GIT_WORK_TREE:tree, ...(objects && {GIT_OBJECT_DIRECTORY:objects}) }, cwd:dir, windowsHide:true,
      timeout:30_000, maxBuffer:64 * 1024 * 1024, input,
    })
    requireThat(!result.error && allowed.includes(result.status), 'Git plumbing failed: ' + args[0])
    return result.stdout
  }
  return { run, meta }
}

// Probe existing names only. Never create a case probe in the user's tree.
export function ignoresCase(root) {
  const lookup = name => lstatSync(join(root,name),{bigint:true,throwIfNoEntry:false})
  for (const name of ['.git','.gitignore']) {
    const entry = lookup(name)
    if (!entry) continue
    const upper = lookup(name.toUpperCase())
    return upper?.dev === entry.dev && upper.ino === entry.ino
  }
  return process.platform === 'win32' || process.platform === 'darwin'
}

function metadata(git,name) {
  let path = git
  for (const part of name.split('/')) {
    path = join(path,part)
    const info = stat(path)
    if (!info) return null
    requireThat(!info.isSymbolicLink(),'linked Git metadata')
  }
  return readRegular(path,8_388_608).data.toString().trim()
}

// Resolve the tip as data only. Never run Git against the original GIT_DIR.
function tip(root) {
  const git = join(root,'.git')
  if (!stat(git)) return null
  requireThat(stat(git).isDirectory(),'unsafe Git metadata')
  let head = metadata(git,'HEAD')
  if (head?.startsWith('ref: refs/heads/')) {
    const ref = head.slice(5)
    requireThat(!/[\s\\:~^?*\[\x00-\x1f\ufffd]/.test(ref) && !ref.includes('..') &&
      ref.split('/').every(p => p && !p.startsWith('.') && !p.endsWith('.')), 'unsafe Git ref')
    head = metadata(git,ref)
    if (head === null) {
      const packed = metadata(git,'packed-refs')
      const line = packed?.split(/\r?\n/).find(line => line.endsWith(' ' + ref))
      if (!line) return null // unborn branch
      head = line.split(' ')[0]
    }
  }
  requireThat(/^[a-f0-9]{40}$/.test(head),'unsupported Git HEAD')
  const objects = join(git,'objects')
  requireThat(stat(objects)?.isDirectory(),'unsafe Git objects')
  // Git follows object links and alternates even with a private config.
  for (const item of readdirSync(objects,{withFileTypes:true})) {
    requireThat(!item.isSymbolicLink(),'linked Git objects')
    if (!item.isDirectory() || !/^(?:info|pack|[0-9a-f]{2})$/i.test(item.name)) continue
    const dir = join(objects,item.name)
    for (const child of readdirSync(dir,{withFileTypes:true})) {
      if (child.isDirectory() && /^(?:commit-graphs|multi-pack-index\.d)$/i.test(child.name)) {
        requireThat(readdirSync(join(dir,child.name),{withFileTypes:true}).every(f => f.isFile()),'linked Git objects')
      } else requireThat(child.isFile() && !/^alternates$/i.test(child.name),'external Git objects')
    }
  }
  return {head,objects}
}

export function stagedDeletions(root,run) {
  const current = tip(root)
  if (!current) return []
  const bytes = run(['diff-index','--cached','--no-renames','--no-ext-diff','--no-textconv',
    '--diff-filter=D','--name-only','-z',current.head,'--'],{objects:current.objects})
  return bytes.toString().split('\0').filter(Boolean)
}

// Optional history returns counts for current inventory paths alone.
export function churn(store, files) {
  try {
    const current = tip(store.root)
    if (!current) return null
    const {head,objects} = current
    return scratch(store,dir => {
      const {run,meta} = plumbing(store,dir)
      const shallow = metadata(join(store.root,'.git'),'shallow')
      if (shallow && shallow.split('\n').every(line => /^[0-9a-f]{40}$/.test(line))) writeFileSync(join(meta,'shallow'),shallow + '\n')
      const bytes = run(['log','--max-count=30','--format=','--name-only','-z','--no-ext-diff','--no-renames','--no-textconv',head,'--'],{objects})
      const counts = Object.create(null)
      for (const name of bytes.toString().split('\0')) if (files.has(name)) counts[name] = (counts[name] || 0) + 1
      return counts
    })
  } catch { return null }
}
