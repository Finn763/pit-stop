import test from 'node:test'
import assert from 'node:assert/strict'
import { mapProject } from '../engine/map.mjs'

const inspect=files=>mapProject(Object.keys(files),{read:name=>files[name]}).modules
const total=(modules,key)=>modules.reduce((sum,m)=>sum+m[key],0)

test('external imports never crowd a later local caller or test out of the scan',()=>{
  const imports=Array.from({length:1000},(_,i)=>'m'+i)
  const modules=inspect({
    'test_main.py':[...imports,'local'].map(n=>'import '+n).join('\n'),
    'local.py':'',
    'app.mjs':[...imports,'./cart.mjs'].map(n=>"import '"+n+"'").join('\n'),
    'cart.mjs':'',
  })
  assert.equal(total(modules,'linkedSources'),1)
  assert.equal(total(modules,'callers'),1)
})

test('JavaScript comments and strings do not invent callers or test coverage',()=>{
  const files={
    'module.mjs':"/* import './unused.js' */\nconst example = \"require('./demo')\"\n// import './skip.js'\n",
    'unused.js':'','demo.js':'','skip.js':'',
    'example.test.mjs':"/*\nimport {example} from './unused.js'\n*/",
  }
  const empty=inspect(files)
  assert.equal(total(empty,'callers'),0)
  assert.equal(total(empty,'linkedSources'),0)
  files['module.mjs']+="const url = 'https://example.invalid'\nimport /* as data */ './unused.js'\n"
  assert.equal(total(inspect(files),'callers'),1)
})

test('a directory request resolves its index, never a sibling with the same stem',()=>{
  const modules=inspect({'entry.cjs':"const lib = require('./sub/')",'sub/index.js':'','sub.js':''})
  assert.equal(modules.find(m=>m.path==='sub').callers,1)
  assert.equal(total(modules,'callers'),1)
})

test('JavaScript extension fallback never resolves to a Python module or vice versa',()=>{
  for (const specifier of ['./foo.js','./foo']) {
    const modules=inspect({'main.js':"import '"+specifier+"'", 'foo.py':''})
    assert.equal(total(modules,'callers'),0)
  }
  assert.equal(total(inspect({'pkg/tool.py':'from . import helper','pkg/helper.js':''}),'callers'),0)
  assert.equal(total(inspect({'app.js':"import './foo.js'", 'foo.ts':''}),'callers'),1)
})

test('mirrored test paths cannot supply coverage across explicit package boundaries',()=>{
  const shadow={'src/cart.js':'','tests/cart.test.js':''}
  assert.equal(total(inspect(shadow),'linkedSources'),1)
  for(const owner of ['tests','src']) {
    assert.equal(total(inspect({...shadow,[owner+'/package.json']:'{}'}),'linkedSources'),0)
  }
  const ambiguous={'package.json':'{}','src/cart.js':'','components/cart.js':'','tests/cart.test.js':''}
  assert.equal(total(inspect(ambiguous),'linkedSources'),0)
  assert.equal(total(inspect({...ambiguous,'tests/cart.test.js':"import '../src/cart.js'"}),'linkedSources'),1)
})

test('quoted specifiers with spaces refer to real callers, never substrings of a longer path',()=>{
  const files={'entry.js':"import './line item.js'\nimport './missing details.js'",
    'line item.js':'', 'missing.js':'','entry.test.js':"import './line item.js'"}
  const modules=inspect(files)
  assert.equal(total(modules,'callers'),1)
  assert.equal(total(modules,'linkedSources'),1)
})

test('Python absolute package imports resolve from the project or src root without a local manifest',()=>{
  for (const prefix of ['','src/']) {
    const modules=inspect({
      [prefix+'shop/__init__.py']:'',
      [prefix+'shop/cart.py']:'',
      [prefix+'shop/report.py']:'import shop.cart',
      [prefix+'shop/tests/test_report.py']:'from shop.cart import total',
    })
    assert.equal(total(modules,'callers'),1)
    assert.equal(total(modules,'linkedSources'),1)
  }
  assert.equal(total(inspect({'tool/main.py':'import service','service.js':''}),'callers'),0)
})

test('public package subpaths identify concrete entries without importing private or absent files',()=>{
  const files={
    'lib/package.json':JSON.stringify({name:'store',exports:{
      './cart':'./cart.js','./prices':{import:'./prices.mjs',require:'./prices.cjs'},
      './missing':'./not-a-file.js','./escape':'../outside.js',
    }}),
    'lib/cart.js':'','lib/prices.mjs':'','lib/prices.cjs':'','outside.js':'',
    'app/main.js':"import 'store'\nimport 'store/cart'",
  }
  const modules=inspect(files)
  const lib=modules.find(m=>m.path==='lib')
  assert.deepEqual(lib.entrypoints.sort(),['lib/cart.js','lib/prices.cjs','lib/prices.mjs'])
  assert.equal(lib.callers,1)
  assert.equal(total(modules,'entrypointCount'),4)
  assert.doesNotMatch(JSON.stringify(modules),/not-a-file/)
})

test('package root and public subpaths can map to different files and distinct consumers',()=>{
  const modules=inspect({
    'lib/package.json':JSON.stringify({name:'store',exports:{'.':'./start.js','./cart':'./src/cart.js'}}),
    'lib/start.js':'','lib/src/cart.js':'',
    'app/main.js':"import 'store'\nimport 'store/cart'",
    'app/cart.test.js':"import 'store/cart'",
  })
  const lib=modules.find(m=>m.path==='lib')
  assert.equal(lib.callers,2)
  assert.deepEqual(lib.testLinks,[{test:'app/cart.test.js',source:'lib/src/cart.js'}])
})
