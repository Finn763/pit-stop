import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readdirSync,readFileSync,existsSync,lstatSync} from 'node:fs'
import {join,relative} from 'node:path'
import {fileURLToPath} from 'node:url'
import {fixture} from '../test/support.mjs'
let close
const f=fixture({after:op=>close=op})
const cli=fileURLToPath(new URL('../bin/pit-stop.mjs',import.meta.url))
const execute=(action,args,data)=>{
  const result=spawnSync(process.execPath,[cli,action,...args,'--project',f.root,...(data?['--stdin']:[])],
    {cwd:f.tmp,env:f.env,encoding:'utf8',timeout:300000,maxBuffer:8*1024*1024,input:data && JSON.stringify(data)})
  assert.equal(result.status,0,result.stderr||result.error?.message)
  return JSON.parse(result.stdout)
}
function whole(){
  const digest=createHash('sha256')
  const paths=readdirSync(f.root,{recursive:true,withFileTypes:true})
  for (const item of paths.filter(e=>e.isFile()).map(e=>join(e.parentPath,e.name)).sort()) {
    const st=lstatSync(item,{bigint:true})
    digest.update(JSON.stringify([relative(f.root,item),st.mode.toString(),st.mtimeNs.toString()]))
    digest.update(readFileSync(item))
  }
  return digest.digest('hex')
}
try{
  const count=120,each=100, staged=[]
  f.put('.gitignore','generated/\n')
  f.put('generated/bundle.js','ignored\n')
  for(let p=0;p<count;p++){
    const folder='packages/pkg'+p+'/'
    const js=!(p%2)
    const files=js?{
      'package.json':JSON.stringify({name:'pkg'+p,dependencies:{['pkg'+(p+2)%count]:'*'}}),
      'index.js':"import './billing.js';\n","billing.js":"export const add = (a,b) => a+b;\n",
      'billing.test.js':"import './billing.js';\n"}:{
      'pyproject.toml':'[project]\nname = "pkg'+p+'"\n', 'main.py':'from payment import add\n',
      'payment.py':'def add(a,b): return a+b\n','test_payment.py':'from payment import add\n'}
    for(const [file,contents] of Object.entries(files))f.put(folder+file,contents)
    staged.push(folder+(js?'index.js':'main.py'))
    for(let i=4;i<each;i++)f.put(folder+'feature'+i+(js?'.js':'.py'),js?'const n = '+i+'\n':'n = '+i+'\n')
  }
  f.git('add','--',...staged)
  f.put(staged[0],"// user edit\nimport './billing.js';\n")
  const before=whole()
  const started=performance.now()
  const first=execute('start',['--audit','--agents','4'])
  const elapsed=Math.round(performance.now()-started)
  assert.equal(first.mode,'audit',first.reason)
  assert.equal(first.map.coverage.total,count*each+1)
  assert.equal(first.map.coverage.scanned,2048)
  assert.equal(first.map.modules.length,64)
  assert.ok(first.map.coverage.omittedModules>=56)
  assert.ok(first.map.parallelism<=2)
  assert.ok(first.map.modules.some(mod=>mod.callers&&mod.linkedSources))
  // Exercise the coverage ledger on two checked paths. Registration
  // tests bookkeeping, not autonomous semantic review.
  assert.equal(f.read(staged[0]),"// user edit\nimport './billing.js';\n")
  assert.equal(f.read(staged[1]),'from payment import add\n')
  const visit=execute('record',[first.run],{deep:staged.slice(0,2)})
  assert.equal(visit.map.coverage.deep,2)
  const done=execute('close',[first.run])
  assert.equal(done.summary.coverage.deep,2)
  assert.equal(done.summary.delivered.length,0)
  assert.equal(done.summary.cost.status,'unavailable')
  assert.ok(!existsSync(join(f.root,'.pit-stop')))
  assert.equal(whole(),before)
  console.log(JSON.stringify({platform:process.platform,version:process.version,eligible:first.map.coverage.total,
    tracked:first.baseline.stats.tracked,untracked:first.baseline.stats.untracked,scanned:first.map.coverage.scanned,
    displayed:first.map.modules.length,omitted:first.map.coverage.omittedModules,registered:done.map.coverage.deep,
    readers:first.map.parallelism,startMs:elapsed,unchangedFiles:true},null,2))
}finally{close()}
