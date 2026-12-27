import assert from 'node:assert/strict'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { join } from 'node:path'
import test from 'node:test'
import { projectStore } from '../engine/storage.mjs'
import { inventory, snapshot } from '../engine/workspace.mjs'
import { fixture } from './support.mjs'

for (const change of ['coarse timestamps','in-place edits']) {
  test('draft inventory stops on ' + change + ' across reads',t=>{
    const f=fixture(t)
    const draft=fs.realpathSync.native(f.home)
    const folder=join(draft,'src')
    f.put('src/a.js','old A',draft)
    f.put('src/b.js','old B',draft)
    const {openSync,closeSync,lstatSync}=fs
    const old=lstatSync(folder,{bigint:true})
    let changed=false,first,openedAfter=false
    fs.lstatSync=(path,options)=>{
      // Model a filesystem whose directory metadata cannot distinguish two
      // close updates. The files and the new Git boundary are real.
      if (change==='coarse timestamps' && path===folder && options?.bigint) return old
      return lstatSync(path,options)
    }
    fs.openSync=(path,...args)=>{
      const fd=openSync(path,...args)
      if (path===join(folder,'a.js') || path===join(folder,'b.js')) {
        if (changed) openedAfter=true
        else first=fd
      }
      return fd
    }
    fs.closeSync=fd=>{
      closeSync(fd)
      if (changed || first!==fd) return
      changed=true
      if (change==='coarse timestamps') fs.mkdirSync(join(folder,'.git'))
      else {
        fs.writeFileSync(join(folder,'a.js'),'new version A')
        fs.writeFileSync(join(folder,'b.js'),'new version B')
      }
    }
    syncBuiltinESMExports()
    try {
      assert.throws(()=>inventory(draft),/changed|invalid parent|repository/)
      assert.ok(changed)
      if (change==='coarse timestamps') assert.equal(openedAfter,false)
    } finally {
      Object.assign(fs,{openSync,closeSync,lstatSync})
      syncBuiltinESMExports()
    }
  })
}

// Trigger an ordinary concurrent change immediately after the first read.
// Instrument only this test file's process, while a synchronous scan runs.
for (const tracked of [false,true]) for (const boundary of ['redirected parent','new repository','linked sibling']) {
  test((tracked ? 'tracked' : 'untracked') + ' scan rejects a ' + boundary + ' between sibling reads',t=>{
    const f=fixture(t,{'src/lib/a.js':'original A','src/lib/b.js':'original B'})
    if (tracked) f.git('add','src')
    f.put('outside/b.js','other B',f.home)
    f.put('outside/a.js','other A',f.home)
    const store=projectStore(f.root,f.home)
    const folder=join(store.root,'src','lib')
    const {openSync,closeSync}=fs
    let first,changed=false,unexpected=false
    fs.openSync=(path,...args)=>{
      const candidate=path===join(folder,'a.js') || path===join(folder,'b.js')
      if (candidate && changed) unexpected=true
      const fd=openSync(path,...args)
      if (candidate && !changed) first={fd,path}
      return fd
    }
    fs.closeSync=fd=>{
      closeSync(fd)
      if (changed || first?.fd!==fd) return
      changed=true
      if (boundary==='redirected parent') {
        fs.renameSync(folder,join(f.tmp,'previous'))
        fs.symlinkSync(join(f.home,'outside'),folder,'junction')
      } else if (boundary==='new repository') {
        fs.mkdirSync(join(folder,'.git'))
      } else {
        const name=first.path.endsWith('a.js')?'b.js':'a.js'
        fs.unlinkSync(join(folder,name))
        fs.linkSync(join(f.home,'outside',name),join(folder,name))
      }
    }
    syncBuiltinESMExports()
    try {
      assert.throws(()=>snapshot(store),/changed|link|invalid parent/)
      assert.ok(changed)
      assert.equal(unexpected,false,'the scanner opened an input beyond its original boundary')
    } finally {
      fs.openSync=openSync
      fs.closeSync=closeSync
      syncBuiltinESMExports()
    }
  })
}
