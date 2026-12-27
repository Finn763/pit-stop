import { spawnSync } from 'node:child_process'
import { linkSync, lstatSync, readFileSync, realpathSync, statfsSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { scratch } from './git.mjs'
import { flushDir, hash, inside, privateDir, requireThat, stat, Stop } from './storage.mjs'
import { resolveFile } from './workspace.mjs'

const windows = process.platform === 'win32'
const unsafe = 'file metadata could not be preserved'
const unavailable = 'original retention requires hard links on the same volume'

function file(path, id) {
  const info = lstatSync(path, { bigint:true })
  requireThat(info.isFile() && info.dev + ':' + info.ino === id, 'file identity changed')
  return info
}

function archive(store, volume) {
  requireThat(stat(store.dir)?.isDirectory() && realpathSync.native(store.dir) === store.dir &&
    !inside(store.root,store.dir), 'unsafe archive location')
  const dir = privateDir(store.dir,'originals')
  requireThat(lstatSync(dir,{ bigint:true }).dev === volume, unavailable)
  if (!windows) requireThat(!(stat(dir).mode & 0o077), 'unsafe archive permissions')
  return dir
}

export function originalKey(edit) {
  // store.dir/originals/<baseline SHA-256>-<SHA-256 of decimal "dev:ino">.
  // The first digest identifies the baseline even if a late writer changes the live inode.
  requireThat(/^[a-f0-9]{64}$/.test(edit.previous),unsafe)
  return edit.previous + '-' + hash(edit.original)
}

const destination = (dir,edit) => join(dir,originalKey(edit))

// Missing OS inspectors fail closed. Use native Windows PowerShell with Add-Type,
// isolated system Python with listxattr on Linux, or BSD ls on macOS.
function inspect(store, pairs) {
  const input = JSON.stringify(pairs)
  const options = { input, timeout:30_000, windowsHide:true, cwd:'/', env:{ LC_ALL:'C' } }
  let result
  if (windows) {
    const system = process.env.SystemRoot
    requireThat(/^[a-z]:\\Windows$/i.test(system), unsafe)
    const bin = join(system,'System32','WindowsPowerShell','v1.0')
    requireThat(!inside(store.root,bin), unsafe)
    const script = readFileSync(new URL('./metadata-windows.ps1',import.meta.url),'utf8')
    result = scratch(store, tmp => spawnSync(join(bin,'powershell.exe'),
      ['-NoLogo','-NoProfile','-NonInteractive','-Command',script], {
        ...options, cwd:bin, env:{
          SystemRoot:system, WINDIR:system, PATH:join(system,'System32'), PSModulePath:join(bin,'Modules'),
          TEMP:tmp, TMP:tmp, USERPROFILE:tmp, LOCALAPPDATA:tmp, APPDATA:tmp,
          PSModuleAnalysisCachePath:join(tmp,'cache'),
        },
      }))
    requireThat(result.stdout?.toString() === String(pairs.length),unsafe)
  } else if (process.platform === 'linux') {
    // DrvFS through WSL 9P does not expose NTFS streams through listxattr.
    for (const [path] of pairs) requireThat(statfsSync(path).type !== 0x01021997, unsafe)
    result = spawnSync('/usr/bin/python3',['-ISB','-c',`
import json, os, sys
for pair in json.load(sys.stdin.buffer):
    for path in pair:
        if os.listxattr(path, follow_symlinks=False):
            sys.exit(1)
`],options)
  } else if (process.platform === 'darwin') {
    // BSD ls marks ACLs with +, extended attributes with @, and lists file flags with -O.
    for (const path of pairs.flat()) {
      result = spawnSync('/bin/ls',['-ldnO',path],{ ...options, input:undefined })
      requireThat(result.status === 0 && /^-[rwx-]{9}\s+1\s+\d+\s+\d+\s+-\s/.test(result.stdout),unsafe)
    }
    return
  }
  requireThat(result && !result.error && result.status === 0, unsafe)
}

// Called after preparation and again, if desired, after installing the staged files.
export function guardMetadata(store, edits) {
  const changes = edits.filter(edit => edit.previous)
  if (!changes.length) return
  try {
    const volume = lstatSync(store.dir,{ bigint:true }).dev
    const probes = []
    const pairs = changes.map(edit => {
      const target = resolveFile(store.root,edit.path)
      const stage = resolveFile(store.root,edit.stage)
      const old = join(stage,'old')
      const moved = !!stat(old)
      const original = moved ? old : target
      const fresh = moved ? target : join(stage,'new')
      const a = file(original,edit.original)
      const b = file(fresh,edit.staged)
      requireThat(a.dev === volume && b.dev === volume,unavailable)
      requireThat(a.nlink === 1n && b.nlink === 1n && a.uid === b.uid && a.gid === b.gid &&
        a.mode === b.mode && (a.mode & 0o7777n) === BigInt(edit.mode),unsafe)
      if (!moved) probes.push(fresh)
      return [original,fresh]
    })
    const dir = archive(store,volume)
    for (const edit of changes) requireThat(!stat(destination(dir,edit)), 'original archive collision')
    inspect(store,pairs)
    // Matching device IDs alone don't guarantee link support across mounts.
    // Probe only staged files, never change the original's link count.
    if (probes.length) scratch({dir}, tmp => {
      const probe = join(tmp,'probe')
      for (const fresh of probes) {
        try { linkSync(fresh,probe) }
        catch { throw new Stop(unavailable) }
        unlinkSync(probe)
      }
    })
  } catch (error) {
    if (error instanceof Stop) throw error
    throw new Stop(unsafe)
  }
}

// A still-open writer follows the inode. A content-only backup misses its next write.
export function retainOriginal(store, edit, slot = 'old') {
  if (!edit.previous) return
  try {
    requireThat(slot === 'old' || slot === 'undo',unsafe)
    const old = join(resolveFile(store.root,edit.stage),slot)
    const original = file(old,edit.original)
    const dir = archive(store,original.dev)
    const saved = destination(dir,edit)
    try { linkSync(old,saved) }
    catch (error) { if (error.code !== 'EEXIST') throw error }
    // Recovery may repeat this step after linking but before unlinking old.
    file(saved,edit.original)
    flushDir(dir)
    flushDir(store.dir)
  } catch {
    throw new Stop('original retention failed')
  }
}
