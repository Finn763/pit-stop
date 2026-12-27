import { chmodSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { isUtf8 } from 'node:buffer'
import { basename, dirname, join, relative, sep } from 'node:path'
import { canonicalExisting, fileIdentity, gitAdmin, hash, readRegular, requireThat, revision, shortName, stat } from './storage.mjs'
import { ignoresCase, plumbing, scratch, stagedDeletions } from './git.mjs'

const MAX_FILE = 4 * 1024 * 1024
const MAX_TREE = 384 * 1024 * 1024
const hidden = /^(?:\.git(?:modules|config)?|git~\d+|\.pit-stop(?:-.*)?|\.hg|\.svn|\.ssh|\.gnupg|\.aws|\.azure|\.kube|\.docker|\.npmrc|\.netrc|\.pypirc|\.envrc|\.git-credentials|\.authinfo|\.htpasswd|service[-_]account(?:\..*)?|\.yarnrc(?:\.yml)?|\.env(?:\..*)?|\.venv|node_modules|__pycache__|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|(?:credentials?|secrets?|tokens?|passwords?)(?:[.-].*)?|.*\.(?:pem|key|keystore|pfx|p12|jks|kdbx|gpg|der|sqlite3?|db))$/i
const device = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$)(?:\..*)?$/i
const credential = /(?:-----BEGIN [^-\n]*PRIVATE KEY-----|(?:gh[pousr]_|github_pat_|glpat-|npm_(?!config_)|(?<![a-z0-9])sk-|xox[baprs]-)[a-z0-9_-]{12,}|(?:AKIA|ASIA)[A-Z0-9]{16}|:\/\/[^\s/:@]{1,256}:[^\s/@]+@|\bBearer\s+[a-z\d._+/-]+|\beyJ[a-z0-9_-]{8,}\.[a-z0-9_-]+\.[a-z0-9_-]+)/i
const basic = /\b[Bb][Aa][Ss][Ii][Cc]\s+(?=[a-zA-Z0-9+/]*[A-Z0-9+/=])[a-zA-Z0-9+/]{4,}/
const assignment = /(?:password|passwd|pass[_-]?phrase|pwd|secret|(?:private|secret|access|api|signing)[_-]?key(?:[_-]?id)?|session[_-]?id|token|authorization)["'\x60]?\s*[:=](?![=>])\s*/gi
const reference = /^(?:null|true|false|undefined|string|number|boolean)(?=$|[\s,;})])|^[a-z_$][\w$]*(?:\[|\s*\()|^process\.env[.\[]/i

// Config values can be just one character. Restrict the identifier exception
// to source expressions so a short unquoted assignment still counts.
function assignedCredential(text) {
  for (const match of text.matchAll(assignment)) {
    const rhs = text.slice(match.index + match[0].length)
    const quote = rhs[0]
    if (quote === '"' || quote === "'" || quote === '\x60') {
      if (rhs[1] === quote || /^\x60\$\{process\.env\.\w+\}\x60/.test(rhs)) continue
      return true
    }
    if (reference.test(rhs)) continue
    const prefix = text.slice(Math.max(0,match.index - 96),match.index)
    if (/(?:\b(?:var|let|const)\s+|[,{]\s*|\.)[\w$]*$/.test(prefix) &&
        /^[a-z_$][\w$]*(?:\.[\w$]+)*(?=$|[\s,;})])/i.test(rhs)) continue
    if (/^[^\s"'(){}\[\],;=]/.test(rhs)) return true
  }
  return false
}
const personal = /(?:(?:[a-z]:[\\/]|\/)(?:users|home)[\\/][^/\\\s]+[\\/]|(?:^|[^\d.])(?:10|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.(?:\d{1,3}\.){1,2}\d{1,3}\b)/i
const email = /[\w.+-]{1,64}@[\w-]+(?:\.[\w-]+)+\b/
export const sensitive = value => credential.test(value) || basic.test(value) || assignedCredential(value) || personal.test(value) ||
  (value.includes('@') && email.test(value))

export function safeName(path) {
  if (typeof path !== 'string' || !path || path.length > 1024 || /[\\:*?"<>|\x00-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufffd]/.test(path)) return false
  return path.split('/').every(p => p && p !== '.' && p !== '..' && p !== '~' && !device.test(p) && !/[. ]$/.test(p))
}

const fold = name => name.normalize('NFC').toLowerCase()

export function permitted(path, forbidden = []) {
  if (!safeName(path) || sensitive(path) || path.split('/').some(p => hidden.test(p) || shortName(p))) return false
  if (/(?:^|\/)(?:\.github\/workflows|\.circleci|\.gitlab-ci\.yml|\.buildkite)(?:\/|$)/i.test(path)) return false
  const key = fold(path)
  return !forbidden.some(zone => key === fold(zone) || key.startsWith(fold(zone) + '/'))
}

function checkBoundary(path) {
  requireThat(!gitAdmin(path) && !stat(join(path,'.git')), 'invalid parent repository')
}

// Expand existing components one at a time. Native realpath of the whole
// path would follow links and lose short-name ancestors of a missing leaf.
function canonicalPath(root, file, parents) {
  requireThat(safeName(file), 'unsafe path')
  let path = root
  if (!parents?.has(root)) {
    const stamp = parents && revision(root)
    requireThat(stat(root)?.isDirectory() && realpathSync.native(root) === root, 'unsafe root directory')
    if (stamp) parents.set(root,stamp)
  } else checkRevision(root,parents.get(root))
  const parts = file.split('/')
  for (const [i,part] of parts.entries()) {
    const parent = path
    path = join(path,part)
    const directory = i < parts.length - 1
    if (directory && parents?.has(path)) {
      checkRevision(path,parents.get(path))
      checkBoundary(path)
      continue
    }
    const stamp = directory && parents && revision(path)
    const info = stat(path)
    if (!info) break
    requireThat(!info.isSymbolicLink(), 'link in path')
    if (directory) {
      requireThat(info.isDirectory(), 'invalid parent')
      checkBoundary(path)
    }
    if (process.platform === 'win32' || shortName(part)) {
      path = canonicalExisting(path)
      requireThat(dirname(path) === parent, 'ambiguous path')
      parts[i] = basename(path)
    }
    if (stamp && parts[i] === part) parents.set(path,stamp)
  }
  const canonical = parts.join('/')
  requireThat(safeName(canonical) && !parts.some(shortName), 'unsafe or ambiguous path')
  return canonical
}

export function canonicalZones(store, zones) {
  return [...new Set(zones.map(zone => {
    const path = canonicalPath(store.root,zone)
    requireThat(!sensitive(zone) && !sensitive(path), 'unsafe zone')
    return path
  }))]
}

function checkedPath(root, file, parents) {
  requireThat(fold(canonicalPath(root,file,parents)) === fold(file), 'ambiguous file path')
  return join(root,file)
}

export const resolveFile = (root,file) => checkedPath(root,file)

export function entry(data, mode = 0o644) {
  requireThat(data.length <= MAX_FILE && isUtf8(data) && !data.includes(0) && !sensitive(data.toString()), 'excluded or sensitive content')
  return { data, mode, hash:hash(data) }
}

function contents(path,observe) {
  const {data,mode} = readRegular(path,MAX_FILE,observe)
  return entry(data,mode)
}

export function readEntry(root, file) {
  const path = resolveFile(root,file)
  return stat(path) ? contents(path) : null
}

function checkRevision(path,seen) {
  requireThat(revision(path) === seen,'workspace changed during snapshot, retry from stable input')
}

// One read pass may reuse the canonical spelling of a directory. Recheck
// its identity, mode and dates at every use and at completion. Leaves and
// publication paths always receive fresh validation.
function scanReader(root) {
  const parents = new Map()
  const revisions = new Map()
  function observe(path,info) {
    if (!revisions.has(path)) revisions.set(path,revision(path,info))
  }
  return {
    observe,
    read: name => contents(checkedPath(root,name,parents),observe),
    finish() {
      for (const [path,seen] of parents) {
        checkRevision(path,seen)
        if (path !== root) checkBoundary(path)
      }
      for (const [path,seen] of revisions) checkRevision(path,seen)
    },
  }
}

export function fingerprint(files, index = '') {
  return hash(JSON.stringify([index, ...[...files.keys()].sort().map(path => [path, files.get(path).hash, files.get(path).mode])]))
}

function ignoreRules(path,observe) {
  const {data} = readRegular(path,MAX_FILE,observe)
  requireThat(isUtf8(data) && !data.includes(0), 'unsafe ignore rules')
  const rules = data.toString().replace(/^#[^\n]*/gm,'')
  requireThat(!sensitive(rules), 'sensitive ignore rules')
  return rules.trim() ? rules : ''
}

function indexCopy(root, meta, observe) {
  const dot = join(root,'.git')
  if (!stat(dot)) return ''
  requireThat(stat(dot).isDirectory(), 'external Git metadata requires basic mode')
  const infoDir = join(dot,'info')
  const ignore = join(infoDir,'exclude')
  requireThat(!stat(infoDir) || stat(infoDir).isDirectory(), 'unsafe Git info')
  observe(ignore)
  if (stat(ignore)) {
    const rules = ignoreRules(ignore,observe)
    if (rules) {
      mkdirSync(join(meta,'info'))
      writeFileSync(join(meta,'info','exclude'),rules)
    }
  }
  const index = join(dot, 'index')
  observe(index)
  observe(join(dot,'HEAD'))
  const info = stat(index)
  if (!info) return ''
  requireThat(info.isFile() && info.nlink === 1 && info.size <= 64 * 1024 * 1024, 'unsafe Git index')
  const {data:bytes} = readRegular(index,64 * 1024 * 1024)
  writeFileSync(join(meta,'index'),bytes)
  return hash(bytes)
}

const pathDigest = name => hash(fold(name))

// Give Git only private, checked ignore files. Walking one level at a time
// prunes ignored directories without asking Git to traverse project links.
function untracked({root,meta,run,forbidden,ignoreCase,tracked,excluded,additions,observe},add) {
  const tree = join(meta,'ignore-tree')
  mkdirSync(tree)
  let hasRules = Boolean(stat(join(meta,'info','exclude')))
  function ignoredPaths(paths) {
    if (!hasRules || !paths.length) return new Set()
    const ignored = run(['check-ignore','--no-index','-z','--stdin'],{
      tree,ignoreCase,allowed:[0,1],input:paths.join('\0') + '\0',
    }).toString().split('\0').filter(Boolean)
    for (const name of ignored) excluded.add(pathDigest(name.replace(/\/$/,'')))
    return new Set(ignored)
  }
  let parents = ['']
  while (parents.length) {
    const candidates = []
    for (const parent of parents) {
      const dir = parent ? resolveFile(root,parent) : root
      if (parent && (stat(join(dir,'.git')) || gitAdmin(dir))) {
        excluded.add(pathDigest(parent))
        continue
      }
      observe(dir)
      const ignore = join(dir,'.gitignore')
      if (stat(ignore)) {
        let rules
        try {
          requireThat(permitted(parent ? parent + '/.gitignore' : '.gitignore',forbidden),'excluded ignore file')
          rules = ignoreRules(ignore,observe)
        } catch {
          excluded.add(pathDigest(parent))
          continue
        }
        if (rules) {
          hasRules = true
          mkdirSync(join(tree,parent),{recursive:true})
          writeFileSync(join(tree,parent,'.gitignore'),rules,{flag:'wx'})
        }
      }
      for (const item of readdirSync(dir,{withFileTypes:true})) {
        const name = parent ? parent + '/' + item.name : item.name
        const key = pathDigest(name)
        if (tracked.has(ignoreCase ? fold(name) : name) || excluded.has(key)) continue
        if (!permitted(name,forbidden) || (!item.isFile() && !item.isDirectory())) {
          excluded.add(key)
          continue
        }
        candidates.push(item.isDirectory() ? name + '/' : name)
      }
    }
    if (!candidates.length) break
    const ignored = ignoredPaths(candidates)
    parents = []
    for (const name of candidates) {
      if (ignored.has(name)) continue
      if (name.endsWith('/')) parents.push(name.slice(0,-1))
      else add(name,false)
    }
  }
  // New filenames do not appear in the directory walk. Evaluate them
  // against the same private copy of all active ignore rules.
  ignoredPaths(additions)
}

export const publicationMarker = store => join(store.root,'.pit-stop-publishing')

export function snapshot(store, forbidden = [], {owner,additions = []} = {}) {
  if (!stat(join(store.root,'.git'))) {
    for (let path = dirname(store.root); path !== dirname(path); path = dirname(path)) {
      requireThat(!stat(join(path,'.git')), 'start at the Git root with --scope to preserve the index and ignore rules')
    }
  }
  const guard = () => requireThat(fileIdentity(publicationMarker(store)) === owner,
    'another publication may be incomplete, use its original data home for recovery')
  guard()
  forbidden = canonicalZones(store,forbidden)
  return scratch(store, dir => {
    const { root } = store
    const { run, meta } = plumbing(store,dir)
    // A writer can complete an entire publish between the two marker
    // checks. Revisit the actual file and directory revisions we observed.
    const reader = scanReader(root)
    const {observe} = reader
    observe(root)
    const index = indexCopy(root,meta,observe)
    const list = run(['ls-files','--full-name','-t','--stage','-z'])
    const files = new Map()
    const excluded = new Set(stagedDeletions(root,run).map(pathDigest))
    const seen = new Set()
    const stats = { tracked:0, untracked:0, excluded:0, bytes:0 }
    function add(name,tracked) {
      const key = pathDigest(name)
      requireThat(!seen.has(key), 'ambiguous normalized filenames')
      seen.add(key)
      let item
      try { item = reader.read(name) }
      catch { excluded.add(key); return }
      if (!item) { excluded.add(key); return }
      stats.bytes += item.data.length
      requireThat(stats.bytes <= MAX_TREE && files.size < 150_000, 'snapshot exceeds local resource limits')
      files.set(name,item)
      stats[tracked ? 'tracked' : 'untracked']++
    }
    const tracked = new Set()
    const ignoreCase = ignoresCase(root)
    for (const record of list.toString().split('\0')) {
      if (!record) continue
      const name = record.slice(record.indexOf('\t') + 1)
      tracked.add(ignoreCase ? fold(name) : name)
      if (!/^H 100(?:644|755) [0-9a-f]+ 0\t/.test(record) || !permitted(name,forbidden)) {
        excluded.add(pathDigest(name))
      } else add(name,true)
    }
    untracked({root,meta,run,forbidden,ignoreCase,tracked,excluded,additions,observe},add)
    reader.finish()
    guard()
    stats.excluded = excluded.size
    return { files, index, stats, digest:fingerprint(files,index), excluded }
  })
}

export function inventory(dir, forbidden = []) {
  const files = new Map()
  let size = 0
  function walk(parent) {
    reader.observe(parent)
    for (const child of readdirSync(parent,{withFileTypes:true})) {
      const path = join(parent,child.name)
      const name = relative(dir,path).split(sep).join('/')
      requireThat(permitted(name,forbidden) && !child.isSymbolicLink(), 'unsafe file in isolated workspace')
      if (child.isDirectory()) walk(path)
      else {
        const item = reader.read(name)
        requireThat(item && (size += item.data.length) <= MAX_TREE, 'invalid isolated workspace')
        files.set(name,item)
      }
    }
  }
  requireThat(stat(dir)?.isDirectory(), 'missing isolated workspace')
  dir = realpathSync.native(dir)
  const reader = scanReader(dir)
  walk(dir)
  reader.finish()
  return files
}

export function materialize(files, dir) {
  mkdirSync(dir,{mode:0o700})
  for (const [file,item] of files) {
    requireThat(permitted(file), 'unsafe source path')
    const path = join(dir,file)
    mkdirSync(dirname(path), { recursive:true, mode:0o700 })
    writeFileSync(path, item.data, { flag:'wx', mode:item.mode })
    chmodSync(path,item.mode)
  }
}

export function excludedPath(snap, path) {
  // An excluded parent reserves the subtree, even after a later deletion.
  for (;;) {
    if (snap.excluded.has(pathDigest(path))) return true
    if (!path) return false
    path = path.slice(0,Math.max(0,path.lastIndexOf('/')))
  }
}
