import { guardMetadata, originalKey, retainOriginal } from './metadata.mjs'
import { randomUUID } from 'node:crypto'
import {
  chmodSync, linkSync, mkdirSync, readFileSync, renameSync, rmdirSync, unlinkSync,
} from 'node:fs'
import { basename, dirname, join, posix } from 'node:path'
import { Stop, fileIdentity as identity, flushDir, hash, load, requireThat, save, stat, writeNew } from './storage.mjs'
import { excludedPath, fingerprint, permitted, publicationMarker, readEntry, resolveFile, snapshot } from './workspace.mjs'

const journal = store => join(store.dir, 'transaction.json')
const matches = (path, id, digest) => {
  const info = stat(path)
  return info?.isFile() && info.size <= 4 * 1024 * 1024 && identity(path) === id && hash(readFileSync(path)) === digest
}

function plan(store, before, after, meta) {
  for (const name of before.files.keys()) requireThat(after.has(name), 'delivery cannot delete files')
  const edits = []
  for (const [path,item] of after) {
    const old = before.files.get(path)
    if (old?.hash === item.hash) continue
    requireThat(permitted(path,meta.forbidden) && (old || !excludedPath(before,path)), 'excluded delivery path')
    const target = resolveFile(store.root,path)
    const current = stat(target)
    if (old) {
      requireThat(current?.isFile() && current.nlink === 1 && item.mode === old.mode &&
        (current.mode & 0o200) && (!process.getuid || current.uid === process.getuid()), 'unsafe delivery target')
    } else requireThat(!current, 'new path exists')
    const stage = posix.join(posix.dirname(path),'.pit-stop-' + randomUUID())
    edits.push({path,stage,previous:old?.hash,original:identity(target),next:item.hash,mode:item.mode})
  }
  requireThat(edits.length, 'no publication changes')
  return { ...meta, edits, dirs:[], phase:'preparing', committed:false }
}

function prepare(store, txn, edit, data) {
  const root = store.root
  let dir = ''
  for (const part of edit.path.split('/').slice(0,-1)) {
    dir = posix.join(dir,part)
    const parent = resolveFile(root,dir)
    if (!stat(parent)) {
      mkdirSync(parent,{mode:0o755})
      txn.dirs.push({dir,id:identity(parent)})
      save(store,'transaction',txn)
    }
  }
  const stage = resolveFile(root,edit.stage)
  mkdirSync(stage,{mode:0o700})
  edit.stageId = identity(stage)
  save(store,'transaction',txn)
  const tmp = join(stage,'new')
  writeNew(tmp,data,edit.mode,() => {
    edit.staged = identity(tmp)
    save(store,'transaction',txn)
  })
  chmodSync(tmp,edit.mode)
  flushDir(stage)
  flushDir(dirname(stage))
}


function install(store, txn, edit) {
  const path = resolveFile(store.root,edit.path)
  const stage = resolveFile(store.root,edit.stage)
  const fresh = join(stage,'new')
  const old = join(stage,'old')
  requireThat(identity(stage) === edit.stageId && matches(fresh,edit.staged,edit.next), 'staging changed')
  if (edit.previous) {
    requireThat(identity(path) === edit.original && readEntry(store.root,edit.path)?.hash === edit.previous, 'target changed')
    requireThat(!stat(old), 'backup collision')
    edit.started = true
    save(store,'transaction',txn)
    renameSync(path,old)
    flushDir(stage)
    flushDir(dirname(path))
    requireThat(matches(old,edit.original,edit.previous) && (stat(old).mode & 0o777) === edit.mode,'concurrent edit')
  }
  // An editor recreating the name wins. A replacing rename would lose it.
  edit.started = true
  edit.linkAttempted = true
  save(store,'transaction',txn)
  linkSync(fresh,path)
  flushDir(dirname(path))
  edit.installed = true
  save(store,'transaction',txn)
  unlinkSync(fresh)
  flushDir(stage)
}

// Data homes may differ. Pin one empty, exclusive marker in the authorized
// project only during publication. Journal its identity before exposing it.
function reserve(store,txn) {
  const claim = join(store.dir,'writer-' + randomUUID())
  writeNew(claim,'')
  try {
    txn.writer = identity(claim)
    save(store,'transaction',txn)
    try { linkSync(claim,publicationMarker(store)) }
    catch (e) {
      throw new Stop(e.code === 'EEXIST' ? 'publication already active' :
        'publication requires hard links and private data on the same volume')
    }
    flushDir(store.root)
  } finally { unlinkSync(claim) }
}

function release(store,txn) {
  const marker = publicationMarker(store)
  if (!txn.writer || identity(marker) !== txn.writer) return
  requireThat(stat(marker)?.isFile() && stat(marker).size === 0,'publication marker changed')
  unlinkSync(marker)
  flushDir(store.root)
}

export function publish(store, before, after, meta, checkpoint) {
  requireThat(!stat(journal(store)), 'pending transaction')
  const txn = plan(store,before,after,meta)
  requireThat(snapshot(store,meta.forbidden).digest === before.digest, 'workspace changed after verification')
  save(store,'transaction',txn)
  try {
    reserve(store,txn)
    const additions = txn.edits.filter(e => !e.previous).map(e => e.path)
    const pinned = snapshot(store,meta.forbidden,{owner:txn.writer,additions})
    requireThat(pinned.digest === before.digest && additions.every(path => !excludedPath(pinned,path)),
      'workspace or ignore rules changed before publication')
    for (const edit of txn.edits) prepare(store,txn,edit,after.get(edit.path).data)
    guardMetadata(store,txn.edits)
    txn.phase = 'installing'
    save(store,'transaction',txn)
    for (const edit of txn.edits) install(store,txn,edit)
    guardMetadata(store,txn.edits)
    const actual = snapshot(store,meta.forbidden,{owner:txn.writer})
    requireThat(actual.digest === fingerprint(after,before.index), 'workspace changed during delivery')
    txn.committed = true
    save(store,'transaction',txn)
  } catch (err) {
    // The durable decision, not the in-memory flag, decides whether to undo.
    if (!load(store,'transaction').committed) err.recovery = recover(store,undefined,checkpoint)
    throw err
  }
}

function restore(store, path, old, undo, fresh, edit) {
  const original = edit.previous && matches(old,edit.original,edit.previous)
  const restored = edit.previous && identity(path) === edit.original
  const installed = matches(path,edit.staged,edit.next)
  const undoing = matches(undo,edit.staged,edit.next)
  if (stat(old) && !original) return false
  if (stat(undo) && !undoing) return false
  if (edit.previous && !original && !restored) return false
  // A missing installed path with no undo record may be an intentional user
  // deletion. Only fill a gap attributable to the move or our own rollback.
  requireThat(stat(path) || undoing || (!edit.linkAttempted && stat(fresh)),
    'target absent after a possible installation, preserve the deletion')
  if (stat(path) && !installed && !restored) return false
  if (installed) {
    if (undoing || (edit.previous && !original)) return false
    renameSync(path,undo)
    flushDir(dirname(undo))
    if (!matches(undo,edit.staged,edit.next)) {
      linkSync(undo,path)
      return false
    }
  }
  if (original) {
    if (!stat(path)) linkSync(old,path)
    if (identity(path) !== edit.original) return false
    flushDir(dirname(path))
  }
  if (original || restored) releaseBackup(store,old,edit,() => identity(path) === edit.original)
  return true
}

// Older Windows runtimes defer removing an open filename until the last
// handle closes. Retire that link in private storage so an editor cannot
// pin the target's staging directory. The retained original is separate.
function archived(store,edit) {
  const dir = join(store.dir,'originals')
  return stat(dir)?.isDirectory() && identity(join(dir,originalKey(edit))) === edit.original
}
const retiring = (edit,slot) => 'retiring-' + hash(edit.stage + '/' + slot)

function releaseBackup(store,old,edit,retained = () => archived(store,edit)) {
  requireThat(retained(),'retained original is missing or changed')
  if (stat(old)) requireThat(identity(old) === edit.original,'retirement identity changed')
  if (process.platform !== 'win32') {
    if (stat(old)) unlinkSync(old)
    return
  }
  const pending = join(store.dir,retiring(edit,basename(old)))
  if (stat(old)) {
    requireThat(!stat(pending),'retirement path occupied')
    renameSync(old,pending)
  }
  if (stat(pending)) {
    requireThat(identity(pending) === edit.original && retained(),'retirement identity changed')
    unlinkSync(pending)
  }
}

function cleanEdit(store, txn, edit) {
  const stage = resolveFile(store.root,edit.stage)
  if (!stat(stage)) {
    requireThat(edit.cleaned || !edit.stageId, 'staging directory missing')
    return true
  }
  if (identity(stage) !== edit.stageId) return false
  const path = resolveFile(store.root,edit.path)
  const old = join(stage,'old')
  const undo = join(stage,'undo')
  const fresh = join(stage,'new')
  const preparing = txn.phase === 'preparing'
  if (!edit.cleaned) {
    if (preparing || !edit.started) {
      if (stat(old) || stat(undo)) return false
    } else if (!txn.committed) {
      if (!restore(store,path,old,undo,fresh,edit)) return false
      if (stat(undo)) {
        // The proposed inode was visible. An editor may still hold it.
        const exposed = {stage:edit.stage,original:edit.staged,previous:edit.next}
        retainOriginal(store,exposed,'undo')
        edit.rolledBack = 'originals/' + originalKey(exposed)
        save(store,'transaction',txn)
      }
    } else if (edit.previous) {
      if (stat(old)) {
        if (!matches(old,edit.original,edit.previous)) return false
        retainOriginal(store,edit)
        edit.archived = true
        save(store,'transaction',txn)
      } else if (!edit.archived) return false
      releaseBackup(store,old,edit)
    }
    // Once this is durable a second crash during cleanup can only leave
    // engine-owned files, never a restoration decision to make again.
    edit.cleaned = true
    save(store,'transaction',txn)
  }
  for (const slot of [fresh,undo]) {
    const info = stat(slot)
    if (!info && !edit.rolledBack) continue
    const partial = preparing && slot === fresh && info?.isFile() &&
      (edit.staged ? identity(slot) === edit.staged : info.size === 0)
    if (info && !partial && !matches(slot,edit.staged,edit.next)) return false
    if (edit.rolledBack) {
      const exposed = {stage:edit.stage,original:edit.staged,previous:edit.next}
      releaseBackup(store,slot,exposed)
    } else unlinkSync(slot)
  }
  rmdirSync(stage)
  flushDir(dirname(stage))
  return true
}

export function recover(store, finish, checkpoint) {
  if (!stat(journal(store))) return { action:'none' }
  const txn = load(store,'transaction')
  const marker = identity(publicationMarker(store))
  if (txn.writer && marker !== txn.writer && txn.edits.some(e => e.stageId && !e.cleaned)) {
    return {action:'manual',run:txn.run,retained:[],issues:[{path:'.pit-stop-publishing',
      reason:'publication marker missing or replaced',locations:stat(publicationMarker(store))?.isFile() ? ['.pit-stop-publishing'] : []}]}
  }
  if (txn.committed) {
    requireThat(finish,'delivery receipt required')
    finish(txn)
  }
  const retained = [], issues = []
  for (const edit of [...txn.edits].reverse()) {
    try {
      requireThat(cleanEdit(store,txn,edit),'file ownership or backup cannot be verified')
    } catch (error) {
      const locations = []
      const reason = error instanceof Stop ? error.message : 'file unavailable during recovery'
      try {
        if (stat(resolveFile(store.root,edit.stage))?.isDirectory()) retained.push(edit.stage)
        for (const name of [edit.path,...['old','new','undo'].map(s => edit.stage + '/' + s)]) {
          if (stat(resolveFile(store.root,name))?.isFile()) locations.push(name)
        }
        if (edit.previous && archived(store,edit)) locations.push('originals/' + originalKey(edit))
        if (edit.rolledBack && stat(join(store.dir,edit.rolledBack))?.isFile()) locations.push(edit.rolledBack)
        for (const slot of ['old','new','undo']) {
          const pending = retiring(edit,slot)
          if (stat(join(store.dir,pending))?.isFile()) locations.push(pending)
        }
      } catch { /* inaccessible slots are not confirmed locations */ }
      issues.push({path:edit.path,reason,locations})
    }
  }
  const originals = txn.edits.filter(e => e.rolledBack).map(e => ({path:e.path,archive:e.rolledBack,digest:e.next}))
  if (issues.length) return { action:'manual', retained, issues, originals, run:txn.run }
  if (!txn.committed) for (const {dir,id} of [...txn.dirs].reverse()) {
    try {
      const path = resolveFile(store.root,dir)
      if (identity(path) === id) rmdirSync(path)
    } catch { /* a concurrent addition owns this directory */ }
  }
  const status = {action:txn.committed ? 'delivered' : 'rolled-back', run:txn.run, originals}
  // A second process interruption must never orphan a retained inode.
  // Persist the rollback receipt while the journal can still be replayed.
  if (!txn.committed) checkpoint?.(status)
  try { release(store,txn) }
  catch { return {action:'manual',run:txn.run,retained,originals,issues:[{path:'.pit-stop-publishing',
    reason:'publication marker cleanup failed',locations:stat(publicationMarker(store))?.isFile() ? ['.pit-stop-publishing'] : []}]} }
  unlinkSync(journal(store))
  flushDir(store.dir)
  return status
}
