import assert from 'node:assert/strict'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { basename, dirname, join } from 'node:path'
import { projectStore } from '../engine/storage.mjs'
import { publish, recover } from '../engine/transaction.mjs'
import { entry, snapshot } from '../engine/workspace.mjs'

// Keep filesystem interception in the disposable fixture's child process.
const [root,home,when] = process.argv.slice(2)
assert.ok(root && home && ['retiring','editor','journal'].includes(when))
const store = projectStore(root,home)
const before = snapshot(store)
const after = new Map(before.files)
for (const path of ['one','two']) after.set(path,entry(Buffer.from('changed'),after.get(path).mode))

const { renameSync, linkSync, openSync, writeFileSync } = fs
let injected = false
if (when === 'retiring') {
  fs.renameSync = (from,to) => {
    const result = renameSync(from,to)
    if (basename(from) === 'old' && dirname(to) === store.dir && basename(to).startsWith('retiring-')) process.exit(83)
    return result
  }
} else if (when === 'editor') {
  fs.linkSync = (from,to) => {
    const result = linkSync(from,to)
    if (!injected && to === join(store.root,'one')) {
      injected = true
      const tmp = join(root,'editor.tmp')
      writeFileSync(tmp,'editor saved two',{flag:'wx'})
      renameSync(tmp,join(root,'two'))
    }
    return result
  }
} else {
  // Fail the first journal write after opening a stage file, before moving any target.
  let staging = false
  fs.openSync = (path,...args) => {
    const fd = openSync(path,...args)
    if (typeof path === 'string' && basename(path) === 'new' && basename(dirname(path)).startsWith('.pit-stop-')) staging = true
    return fd
  }
  fs.writeFileSync = (fd,data,...args) => {
    if (staging && !injected && typeof fd === 'number' && typeof data === 'string' && data.includes('"edits"')) {
      injected = true
      writeFileSync(fd,data.slice(0,2),...args)
      throw Object.assign(new Error('interrupted journal write'),{code:'EIO'})
    }
    return writeFileSync(fd,data,...args)
  }
}
syncBuiltinESMExports()
const deliver = () => publish(store,before,after,{run:'demo',groups:['fix']})
if (when === 'retiring') {
  deliver()
  recover(store,() => {})
  assert.fail('retirement was not reached')
} else {
  assert.throws(deliver,when === 'journal' ? {code:'EIO'} : undefined)
  assert.ok(injected,'fault boundary was not reached')
}
