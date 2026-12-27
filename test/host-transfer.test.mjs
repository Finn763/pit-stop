import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { fixture } from './support.mjs'

const bin = fileURLToPath(new URL('../bin/pit-stop.mjs',import.meta.url))

test('a single-agent candidate can obtain independent review on a capable host without a new run or budget',t=>{
  const f = fixture(t,{
    'public.js':'exports.size = () => 0\n',
    'test.js':"require('node:test')('size',()=>require('node:assert').equal(require('./public').size(),1))",
  })
  const cli = (args,data,exit=0) => {
    const result=spawnSync(process.execPath,[bin,...args,'--project',f.root,...(data?['--stdin']:[])],{
      cwd:f.tmp,env:f.env,encoding:'utf8',timeout:60000,input:data&&JSON.stringify(data),
    })
    assert.equal(result.status,exit,result.stderr)
    return JSON.parse(exit ? result.stderr : result.stdout)
  }
  const {run}=cli(['start','--repair','--agents','0'])
  cli(['charge',run],{phase:'review',event:'first',usd:3})
  cli(['submit',run],{
    id:'size',finding:{path:'public.js',line:1,issue:'Size must equal one.'},kind:'bug',reason:'Return the expected size.',
    edits:[{path:'public.js',before:'=> 0',after:'=> 1'}],
    checks:[{argv:['node','test.js'],scope:'callers'},{argv:['node','--test'],scope:'suite'}],
  })
  const candidate=cli(['deliver',run,'--grant','trusted,execute,network,write'])
  assert.deepEqual(candidate.summary.candidates,['size'])
  const {ticket}=cli(['packet',run,'size'])
  const approval={ticket,verdict:'approve',note:'Checked the caller and the complete suite.'}
  const approve=['review',run,'size','--independent']
  assert.match(cli(approve,approval,2).error,/independent/)
  const resumed=cli(['resume',run,'--agents','1'])
  assert.ok(resumed.reviewAvailable)
  assert.equal(resumed.summary.cost.phases.fix,3)
  assert.equal(resumed.attempts.length,1)
  assert.equal(resumed.groups[0].ticket,ticket)
  assert.equal(cli(['resume',run,'--agents','0']).reviewAvailable,false)
  assert.match(cli(approve,approval,2).error,/independent/)
  cli(['resume',run,'--agents','1'])
  cli(approve,approval)
  const done=cli(['apply',run,'size','--grant','trusted,execute,network,write'])
  assert.deepEqual(done.summary.delivered,['size'])
  assert.equal(done.attempts.length,1)
  assert.equal(done.summary.cost.phases.fix,3)
  assert.equal(f.read('public.js'),'exports.size = () => 1\n')
  cli(['resume',run,'--agents','-1'],null,2)
  cli(['apply',run,'size','--agents','2'],null,2)
})
