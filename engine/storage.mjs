import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { homedir } from 'node:os'
import {
  closeSync, constants, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readSync, readdirSync,
  realpathSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs'

export class Stop extends Error {}

export function requireThat(ok, reason) {
  if (!ok) throw new Stop(reason)
}

export const hash = data => createHash('sha256').update(data).digest('hex')
export const stat = path => lstatSync(path, { throwIfNoEntry: false })
const identity = path => lstatSync(path, { bigint:true, throwIfNoEntry:false })
export function fileIdentity(path) {
  const info = identity(path)
  return info && info.dev + ':' + info.ino
}
export function revision(path, info = identity(path)) {
  return info && [info.dev,info.ino,info.size,info.mode,info.ctimeNs,info.mtimeNs].join(':')
}
export const shortName = part => /^[^ .]{1,6}~\d+(?:\.[^ .]{1,3})?$/.test(part)

// On Windows native realpath expands short names. WSL on NTFS accepts
// the same aliases but preserves their spelling, so match the directory ID.
export function canonicalExisting(path) {
  const real = realpathSync.native(path)
  if (process.platform === 'win32' || !real.includes('~')) return real
  let parent = '/'
  for (let part of real.split('/').slice(1)) {
    if (shortName(part)) {
      const target = identity(join(parent,part))
      const matches = readdirSync(parent).filter(name => {
        const info = identity(join(parent,name))
        return info && info.dev === target.dev && info.ino === target.ino
      })
      requireThat(matches.length === 1, 'ambiguous short name')
      part = matches[0]
    }
    parent = join(parent,part)
  }
  return parent
}

// Pin a bounded, single-link input before reading any bytes. Windows file IDs
// can exceed Number.MAX_SAFE_INTEGER and O_NOFOLLOW is not portable.
export function readRegular(path, limit, observe) {
  const info = identity(path)
  requireThat(info?.isFile() && info.nlink === 1n && info.size <= limit && !(info.mode & 0o7000n), 'unsupported file')
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0))
  try {
    const unchanged = current => current?.isFile() && current.dev === info.dev && current.ino === info.ino &&
      current.ctimeNs === info.ctimeNs && current.size === info.size && current.nlink === 1n
    requireThat(unchanged(fstatSync(fd,{bigint:true})), 'file changed during open')
    const data = Buffer.alloc(Number(info.size))
    for (let offset = 0; offset < data.length;) {
      const count = readSync(fd,data,offset,data.length-offset)
      requireThat(count > 0, 'file truncated during read')
      offset += count
    }
    requireThat(unchanged(fstatSync(fd,{bigint:true})) && unchanged(identity(path)), 'file changed during read')
    observe?.(path,info)
    return {data,mode:Number(info.mode & 0o777n)}
  } finally { closeSync(fd) }
}

export function inside(parent, child) {
  const rel = relative(parent, child)
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)
}

export function privateDir(parent, name) {
  requireThat(name === basename(name) && !['', '.', '..'].includes(name), 'invalid private directory')
  const dir = join(parent, name)
  try { mkdirSync(dir, { mode: 0o700 }) }
  catch (e) { if (e.code !== 'EEXIST') throw e }
  const info = stat(dir)
  requireThat(info?.isDirectory() && !info.isSymbolicLink(), 'unsafe private directory')
  if (process.getuid) {
    requireThat(info.uid === process.getuid() && !(info.mode & 0o022), 'unsafe private directory permissions')
  }
  return dir
}

export function flushDir(dir) {
  if (process.platform === 'win32') return
  const fd = openSync(dir,'r')
  try { fsyncSync(fd) } finally { closeSync(fd) }
}

export function writeNew(file, data, mode = 0o600, onOpen) {
  const fd = openSync(file,'wx',mode)
  try {
    onOpen?.()
    writeFileSync(fd, data)
    fsyncSync(fd)
  } finally { closeSync(fd) }
}

export function atomic(file, data, replace = true) {
  const tmp = join(dirname(file),'.tmp-' + randomUUID())
  let owned = false
  try {
    writeNew(tmp, data,0o600,() => { owned = true })
    if (replace) renameSync(tmp, file)
    else linkSync(tmp, file)
    flushDir(dirname(file))
  } finally {
    try { if (owned) unlinkSync(tmp) }
    catch (e) { if (e.code !== 'ENOENT') throw e }
  }
}

// Another starter may already be cleaning up the same published link.
function reconcileSeal(path) {
  const key = identity(path)
  if (!key?.isFile() || key.size !== 32n || key.nlink !== 2n) return
  const state = dirname(path)
  for (const name of readdirSync(state)) {
    if (!/^\.tmp-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(name)) continue
    const alias = join(state,name)
    const info = identity(alias)
    if (!info?.isFile() || info.dev !== key.dev || info.ino !== key.ino || info.nlink !== 2n) continue
    try { unlinkSync(alias) }
    catch (e) { if (e.code !== 'ENOENT') throw e }
    flushDir(state)
    break
  }
}

const administrative = /^(?:\.git|git~\d+|\.hg|\.svn|\.pit-stop(?:-.*)?|\.ssh|\.gnupg|\.aws|\.azure|\.kube|\.docker|\.circleci|\.buildkite)$/i
export const gitAdmin = dir => Boolean(stat(join(dir,'HEAD')) && stat(join(dir,'objects')) && stat(join(dir,'refs')))

export function projectStore(target, home = homedir()) {
  const root = canonicalExisting(target)
  for (const path of [resolve(target),root]) {
    const parts = path.split(sep)
    requireThat(!parts.some((part,i) => administrative.test(part) ||
      (/^workflows$/i.test(part) && /^\.github$/i.test(parts[i-1]))), 'protected project root')
  }
  for (let dir = root; dir !== dirname(dir); dir = dirname(dir)) {
    requireThat(!gitAdmin(dir), 'protected Git metadata root')
  }
  const user = canonicalExisting(home)
  const project = hash(process.platform === 'win32' ? root.toLowerCase() : root)
  const base = join(user,'.pit-stop')
  requireThat(stat(root)?.isDirectory() && !inside(root, base) && !inside(base, root), 'state and target must be separate')
  const state = privateDir(privateDir(user,'.pit-stop'), 'state')
  const dir = privateDir(state,project)
  const keyPath = join(state, 'seal')
  if (!stat(keyPath)) {
    try { atomic(keyPath, randomBytes(32), false) }
    catch (e) { if (e.code !== 'EEXIST') throw e }
  }
  reconcileSeal(keyPath)
  const key = stat(keyPath)
  requireThat(key?.isFile() && key.size === 32 && key.nlink === 1, 'unsafe state key')
  const {data:secret} = readRegular(keyPath,32)
  requireThat(secret.length === 32, 'unsafe state key')
  const sign = (name, data) => createHmac('sha256', secret).update(JSON.stringify([project,name,data])).digest('hex')
  return { root, dir, project, sign }
}

function recordPath(store, name) {
  requireThat(/^[a-zA-Z0-9-]{1,90}$/.test(name), 'invalid record name')
  return join(store.dir, name + '.json')
}

const RECORD_LIMIT = 128 * 1024 * 1024

export function save(store, name, data) {
  const signature = store.sign(name, data)
  const content = JSON.stringify({data,signature})
  requireThat(Buffer.byteLength(content) < RECORD_LIMIT,'record capacity reached, previous checkpoint preserved')
  atomic(recordPath(store,name),content)
}

export function load(store, name) {
  const file = recordPath(store,name)
  const info = stat(file)
  requireThat(info?.isFile() && info.nlink === 1 && info.size < RECORD_LIMIT, 'missing or unsafe record')
  const { data, signature } = JSON.parse(readRegular(file,RECORD_LIMIT).data.toString())
  requireThat(store.sign(name,data) === signature, 'run state integrity check failed')
  return data
}

// Publish a unique claim before inspecting peers. Simultaneous contenders may
// both back off, but a late process always sees an active owner's claim.
export async function lock(store, operation) {
  const dir = privateDir(store.dir,'locks')
  const claim = process.pid + '-' + randomUUID()
  const path = join(dir,claim)
  writeFileSync(path, '', { flag:'wx', mode:0o600 })
  try {
    for (const name of readdirSync(dir)) {
      if (name === claim) continue
      const pid = Number(name.split('-')[0])
      requireThat(Number.isSafeInteger(pid) && pid > 0, 'invalid project lock')
      try { process.kill(pid,0) }
      catch (e) {
        if (e.code === 'ESRCH') {
          try { unlinkSync(join(dir,name)) }
          catch (err) { if (err.code !== 'ENOENT') throw err }
          continue
        }
        throw e
      }
      throw new Stop('project busy, retry after the active command')
    }
    return await operation()
  } finally { unlinkSync(path) }
}
