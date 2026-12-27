import fs from 'node:fs'
import { basename, dirname } from 'node:path'
import { syncBuiltinESMExports } from 'node:module'
import { projectStore } from '../engine/storage.mjs'
import { snapshot, entry } from '../engine/workspace.mjs'
import { publish } from '../engine/transaction.mjs'
import { operate } from '../engine/main.mjs'

// Kill this process at an actual filesystem boundary. No production fault flags.
const [root,home,when,run] = process.argv.slice(2)
if (!when) throw Error('Expected temporary root, temporary home and interruption point')
const store = projectStore(root,home)
const before = snapshot(store)
const after = new Map(before.files)
for (const path of ['one','two']) after.set(path, entry(Buffer.from('changed'),after.get(path).mode))
const link = fs.linkSync
const move = fs.renameSync
const close = fs.closeSync
let stageFd
const open = fs.openSync
fs.openSync = (path, ...args) => {
  const fd = open(path,...args)
  if (typeof path === 'string' && basename(path)==='new' && basename(dirname(path)).startsWith('.pit-stop-')) stageFd=fd
  return fd
}
const write = fs.writeFileSync
fs.writeFileSync = (file,bytes,...options) => {
  if (when === 'partial' && typeof file === 'number' && file === stageFd) {
    write(file,bytes.subarray(0,2),...options)
    process.exit(83)
  }
  return write(file,bytes,...options)
}
fs.closeSync = fd => {
  const done = close(fd)
  if (stageFd===fd && when==='prepared') process.exit(83)
  return done
}
fs.renameSync = (a,b) => {
  const done = move(a,b)
  if (basename(b) === 'old' && basename(a) === 'two') {
    if (when === 'moved') process.exit(83)
    if (when === 'error' || when === 'undo') throw new Error('simulated I/O error after move')
    if (when === 'racing') fs.writeFileSync(a,'concurrent', {flag:'wx'})
  }
  if (basename(b) === 'undo' && when === 'undo') process.exit(83)
  if (basename(b) === 'transaction.json' && JSON.parse(fs.readFileSync(b,'utf8')).data.committed && when === 'committed') process.exit(83)
  return done
}
fs.linkSync = (a,b) => {
  const done = link(a,b)
  if (basename(b) === 'one' && basename(dirname(a)).startsWith('.pit-stop-') && when === 'linked') process.exit(83)
  return done
}
syncBuiltinESMExports()
try {
  if (run) await operate('deliver',{project:root,home,run,grants:{trusted:true,execute:true,network:true,write:true}})
  else publish(store,before,after,{run:'demo',groups:['fix']})
}
catch { process.exitCode = 42 }
