import assert from 'node:assert/strict'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { operate } from '../engine/main.mjs'
import { projectStore } from '../engine/storage.mjs'
import { publish, recover } from '../engine/transaction.mjs'
import { entry, snapshot } from '../engine/workspace.mjs'

const [action,project,home,other] = process.argv.slice(2)
const store=projectStore(project,home)
if (action === 'publish') {
  const before=snapshot(store)
  const after=new Map(before.files)
  for (const name of ['one','two']) after.set(name,entry(Buffer.from('other'),after.get(name).mode))
  publish(store,before,after,{run:'peer',groups:['pair']})
  assert.equal(recover(store,()=>{}).action,'delivered')
} else if (action === 'snapshot') {
  const {openSync,closeSync}=fs
  let first,changed=false
  fs.openSync=(file,...args)=>{
    const fd=openSync(file,...args)
    if (!changed && [join(store.root,'one'),join(store.root,'two')].includes(file)) first=fd
    return fd
  }
  fs.closeSync=fd=>{
    closeSync(fd)
    if (fd!==first || changed) return
    changed=true
    const result=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'publish',project,other],
      {encoding:'utf8',timeout:60000})
    assert.equal(result.status,0,result.stderr)
  }
  syncBuiltinESMExports()
  const result=await operate('start',{home,project})
  assert.ok(changed)
  const folder=join(store.dir,result.run || 'none','source')
  const pair=result.mode==='repair' && ['one','two'].map(name=>fs.readFileSync(join(folder,name),'utf8'))
  console.log(JSON.stringify({mode:result.mode,pair}))
} else if (action === 'cleanup') {
  const {unlinkSync}=fs
  fs.unlinkSync=file=>{
    const result=unlinkSync(file)
    if (file===join(store.dir,'transaction.json')) process.exit(83)
    return result
  }
  syncBuiltinESMExports()
  await operate('recover',{project,home,run:other,grants:{write:true}})
  assert.fail('did not reach journal cleanup')
} else assert.fail('invalid test boundary')
