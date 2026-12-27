import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { fixture } from './support.mjs'

for (const ext of ['cjs','mjs']) {
  test('local '+ext+' imports stay inside the verified input even with ambient packages',t=>{
    const f = fixture(t)
    f.put('node_modules/ambient-example/index.js','module.exports = 42',f.tmp)
    f.put('local.cjs','module.exports = 42')
    const file = 'lookup.'+ext
    const body = value => ext === 'cjs'
      ? "require('assert').equal(require('"+value+"'),42)"
      : "import assert from 'node:assert'; import n from '"+value+"'; assert.equal(n,42)"
    const exec = () => spawnSync(process.execPath,['--no-global-search-paths','--require',
      fileURLToPath(new URL('../engine/boundary.cjs',import.meta.url)),file],
      {env:f.env,cwd:f.root,encoding:'utf8',timeout:12000,windowsHide:true})
    f.put(file,body('ambient-example'))
    const ambient = exec()
    assert.equal(ambient.status,1,ambient.stderr)
    assert.match(ambient.stderr,/outside verification input|MODULE_NOT_FOUND/)
    f.put(file,body('./local.cjs'))
    const local = exec()
    assert.equal(local.status,0,local.stderr)
  })
}
