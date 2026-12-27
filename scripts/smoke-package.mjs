import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'

const packageRoot = resolve(import.meta.dirname,'..')
const npm = process.env.npm_execpath
assert.ok(npm && existsSync(npm),'Run with npm run smoke:package')
const temp = realpathSync.native(mkdtempSync(join(tmpdir(),'pit-stop package ')))
const home = join(temp,'user')
const base = join(home,'.pit-stop')
const cache = join(temp,'cache')
const env = {
  PATH:process.env.PATH, HOME:home, USERPROFILE:home, APPDATA:home, LOCALAPPDATA:home,
  SystemRoot:process.env.SystemRoot, TEMP:temp, TMP:temp, TMPDIR:temp, CI:'1',
  npm_config_cache:cache, npm_config_offline:'true', npm_config_ignore_scripts:'true',
  npm_config_audit:'false',npm_config_fund:'false',npm_config_update_notifier:'false',
  GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:join(temp,'empty-config'),
}
function invoke(entry,args,cwd=temp,body) {
  const output = execFileSync(process.execPath,[entry,...args,...(body?['--stdin']:[])],{
    env,cwd,encoding:'utf8',windowsHide:true,timeout:60000,input:body && JSON.stringify(body),
  })
  return args[0] === 'patch' || args.includes('--markdown') ? output : JSON.parse(output)
}

function exercise(installed,backend) {
  const project = join(temp,backend)
  mkdirSync(project)
  const locator = join(installed.skill,'scripts/locate.mjs')
  const probe = invoke(locator,[project])
  assert.equal(probe.mode,'enhanced',probe.reason)
  assert.equal(probe.engine,installed.engine)
  assert.equal(probe.version,installed.version)
  assert.equal(probe.protocol,1)
  const run = (args,body) => invoke(probe.engine,[...args,'--project',project],temp,body)
  const file = join(project,'calc.js')
  const git = (...args) => execFileSync('git',args,{cwd:project,env,windowsHide:true})
  git('init','-q','--template=')
  const staged = 'exports.sum = (a, b) => a - b\n'
  writeFileSync(file,staged)
  git('add','--','calc.js')
  const index = join(project,'.git/index')
  const saved = readFileSync(index)
  const original = '// user edit\n' + staged
  writeFileSync(file,original)
  writeFileSync(join(project,'notes.txt'),'untracked\n')
  function intact(expected) {
    assert.deepEqual(readFileSync(index),saved)
    assert.equal(readFileSync(file,'utf8'),expected)
    assert.equal(readFileSync(join(project,'notes.txt'),'utf8'),'untracked\n')
    assert.deepEqual(readdirSync(project).sort(),['.git','calc.js','notes.txt'])
  }
  const restricted = backend === 'rootless-runc'
  if (restricted) {
    const {sandbox} = run(['doctor'])
    assert.equal(sandbox.restricted,true,sandbox.reason)
  }

  const proposal = {
    id:'sum',kind:'bug',finding:{path:'calc.js',line:2,issue:'Adding two positive numbers subtracts the second operand.'},
    reason:'Add the operands to match the caller contract.',
    edits:[{path:'calc.js',before:'a - b',after:'a + b'}],
    fixtures:[{path:'test_sum.js',source:"const assert = require('node:assert/strict'); assert.equal(require('./calc.js').sum(2, 3), 5);"}],
    checks:[{argv:['node','test_sum.js'],scope:'callers'}],
    selfReview:'Checked the public signature and the caller result.',
  }
  function submit() {
    const start = run(['start','--repair'])
    assert.equal(start.mode,'repair',start.reason)
    run(['submit',start.run],proposal)
    intact(original)
    return start.run
  }

  const denied = submit()
  const blocked = run(['deliver',denied])
  assert.deepEqual(blocked.summary.delivered,[])
  assert.deepEqual(blocked.summary.candidates,['sum'])
  assert.equal(run(['resume',denied]).closed,true)
  const {group} = run(['show',denied,'sum'])
  assert.equal(group.status,'candidate')
  const [check] = group.evidence.checks
  for (const receipt of [check.before,check.after]) {
    assert.equal(receipt.status,'blocked')
    assert.match(receipt.reason,/authorization/i)
  }
  assert.match(run(['patch',denied,'sum']),/^\+exports\.sum .*a \+ b/m)
  assert.match(run(['report',denied,'--markdown']),/Candidates sum/)
  intact(original)
  assert.deepEqual(run(['drop',denied,'sum']).summary.candidates,[])
  assert.equal(run(['status',denied]).groups[0].status,'discarded')
  intact(original)

  const id = submit()
  assert.equal(run(['resume',id]).groups.length,1)
  // The bundled local arithmetic test does no I/O beyond loading its input.
  // Offline npm settings do not enforce network isolation for local children.
  const grants = restricted ? 'restricted,execute,write' : 'trusted,execute,network,write'
  const report = run(['deliver',id,'--grant',grants])
  assert.deepEqual(report.summary.delivered,['sum'],JSON.stringify(report.summary.blockers))
  const combined = report.combinations.at(-1)
  assert.equal(combined.ok,true)
  for (const evidence of [report.groups[0].evidence,combined.results[0]]) {
    assert.equal(evidence.reproduced,true)
    const [{before,after}] = evidence.checks
    assert.deepEqual([before.status,after.status],['failed','passed'])
    assert.deepEqual([before.backend,after.backend],[backend,backend])
    assert.ok(after.assertions > 0)
  }
  const markdown = run(['report',id,'--markdown'])
  assert.match(markdown,/Delivered sum/)
  assert.match(markdown,/node test_sum\.js .*failed.*passed/)
  intact('// user edit\nexports.sum = (a, b) => a + b\n')
  assert.equal(git('show',':calc.js').toString(),staged)
  return {project,probe,report,markdown,backend,denied}
}

try {
  mkdirSync(home)
  const [archive] = Object.values(invoke(npm,['pack','--json','--pack-destination',temp],packageRoot))
  const paths = archive.files.map(f => f.path)
  for (const path of ['.pi/extensions/pit-stop.ts','.pi/pit-stop.mjs','bin/pit-stop.mjs','engine/main.mjs',
    'skills/pit-stop/SKILL.md','skills/pit-stop/scripts/locate.mjs','hooks/block-destructive.mjs']) {
    assert.ok(paths.includes(path),'missing ' + path)
  }
  assert.equal(paths.some(p => /^(?:output|test|benchmark|node_modules|\.git)\//.test(p)),false)
  const install = action => invoke(npm,['exec','--yes','--package='+join(temp,archive.filename),'--','pit-stop',action])
  const installed = install('install')
  assert.equal(installed.changed,true)
  assert.equal(install('update').changed,false)
  assert.equal(installed.version,archive.version)
  assert.equal(installed.skill,join(home,'.agents/skills/pit-stop'))
  assert.equal(installed.engine,join(base,'engine/bin/pit-stop.mjs'))
  rmSync(cache,{recursive:true,force:true,maxRetries:3})
  const runs = [exercise(installed,'trusted-local')]
  if (process.env.PIT_STOP_REQUIRE_RESTRICTED === '1') runs.push(exercise(installed,'rootless-runc'))
  const {project,probe,report} = runs[0]
  const copy = join(temp,'copy')
  cpSync(installed.skill,copy,{recursive:true})
  const locate = () => invoke(join(copy,'scripts/locate.mjs'),[project])
  assert.equal(locate().engine,probe.engine)
  assert.equal(invoke(probe.engine,['uninstall']).changed,true)
  for (const path of [join(base,'engine'),join(base,'install.json'),installed.skill]) assert.ok(!existsSync(path))
  assert.equal(locate().mode,'basic')
  for (const {report,markdown,denied} of runs) {
    const dir = join(base,'state',report.project,report.run)
    assert.ok(existsSync(dir+'.json'))
    assert.ok(existsSync(join(base,'state',report.project,denied+'.json')))
    assert.equal(readFileSync(join(dir,'report.md'),'utf8'),markdown)
    assert.deepEqual(JSON.parse(readFileSync(join(dir,'report.json'),'utf8')).summary,report.summary)
  }
  console.log(JSON.stringify({package:archive.name,version:archive.version,files:paths.length,
    mode:probe.mode,protocol:probe.protocol,checks:runs.reduce((n,r)=>n+r.report.summary.resources.checks,0),
    delivered:report.summary.delivered,backends:runs.map(r=>r.backend),uninstalled:true},null,2))
} finally {
  rmSync(temp,{recursive:true,force:true,maxRetries:4})
}
