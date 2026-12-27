#!/usr/bin/env node
import { isAbsolute } from 'node:path'
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { gitProbe } from '../engine/git.mjs'
import { markdown } from '../engine/records.mjs'
import { manageInstall } from '../engine/install.mjs'
import { operate } from '../engine/main.mjs'
import { capabilities } from '../engine/runner.mjs'
import { requireThat, Stop } from '../engine/storage.mjs'

const {version} = JSON.parse(readFileSync(new URL('../package.json',import.meta.url)))
const protocol = { name:'pit-stop', version, protocol:1 }
const help = [
  'pit-stop ' + version + '  |  Local agent protocol 1',
  '  install | update | uninstall [--skills-dir ABSOLUTE_PATH]',
  '  protocol | doctor | help | list | recover RUN',
  '  start [PROJECT] [--audit | --repair | --intent TEXT] [--scope PATH] [--forbidden PATH]',
  '                  [--agents N] [--max-rounds N] [--no-isolation]',
  '  resume RUN [--agents N] [--forbidden PATH]',
  '  status | record | check | charge | open | capture | cancel-draft | submit RUN',
  '  verify | deliver | close | report RUN',
  '  show | packet | review | patch | recheck | apply | drop RUN GROUP',
  '  Options include --project PATH, --data-home PATH, --stdin (one JSON object), --json TEXT, --summary, --markdown,',
  '  --grant trusted,execute,write,restricted,build,install,offline,network and --independent (review).',
  'Only grant permissions already authorized by the user and host. See references/engine.md.',
].join('\n')

const boolean = {type:'boolean'}
const string = {type:'string'}
const repeated = {...string,multiple:true}
const grants = new Set(['trusted','execute','write','restricted','build','install','offline','network'])

function parse() {
  try {
    return parseArgs({allowPositionals:true,options:{
      project:string,'data-home':string,intent:string,scope:repeated,forbidden:repeated,agents:string,'max-rounds':string,
      'skills-dir':string,grant:repeated,stdin:boolean,json:string,summary:boolean,markdown:boolean,audit:boolean,
      repair:boolean,independent:boolean,'no-isolation':boolean,help:boolean,version:boolean,
    }})
  } catch { throw new Stop('invalid arguments, see pit-stop help') }
}

function payload(flags) {
  if (flags.json === undefined && !flags.stdin) return {}
  requireThat(!(flags.json !== undefined && flags.stdin),'choose one JSON input')
  try {
    const raw = flags.stdin ? readFileSync(0,'utf8') : flags.json
    const data = raw.length <= 8_388_608 && JSON.parse(raw.replace(/^\uFEFF/,''))
    if (data && typeof data === 'object' && !Array.isArray(data)) return data
  } catch { /* input may contain private content */ }
  throw new Stop('expected one JSON object up to 8 MiB')
}

async function main() {
  const {positionals:[action,first,group,...rest],values:f} = parse()
  if (f.version) return version
  if (!action || f.help || action === 'help') return help
  requireThat(Number(process.versions.node.split('.')[0]) >= 22,'Node.js 22 or newer required')
  if (action === 'protocol') return protocol
  if (action === 'doctor') {
    const git = gitProbe(f.project || process.cwd())
    return {...protocol,node:process.version,platform:process.platform,git,sandbox:await capabilities(),
      workspace:git.available ? 'requires-start' : 'unavailable',review:'host-provided',enforcedAgentIsolation:false}
  }
  if (['install','update','uninstall'].includes(action)) {
    requireThat(first === undefined && Object.keys(f).every(key => key === 'skills-dir'),
      'installation commands accept only --skills-dir')
    try { return manageInstall(action,{skillsDir:f['skills-dir']}) }
    catch (error) {
      throw new Stop(error.code ? 'installation filesystem error, inspect the destination' : error.message)
    }
  }
  requireThat(f['skills-dir'] === undefined,'--skills-dir is only for installation commands')
  const grouped = ['show','patch','packet','review','recheck','apply','drop'].includes(action)
  requireThat(grouped === Boolean(group),'unexpected or missing group ID')
  requireThat(!f.markdown || (action === 'report' && !f.summary),'use report RUN --markdown without --summary')
  requireThat(!rest.length && !(action === 'start' && (group || first && f.project)), 'unexpected arguments')
  requireThat([f.audit,f.repair,f.intent !== undefined].filter(Boolean).length <= 1,'choose one intent')
  requireThat(f.agents === undefined || (['start','resume'].includes(action) && /^\d+$/.test(f.agents)),
    'pass a nonnegative agent count at start or resume')
  requireThat(action === 'start' || ![f.audit,f.repair,f.intent,f.scope,f['max-rounds'],f['no-isolation']].some(Boolean),
    'start options cannot change an existing run')
  const observed = (f.grant || []).flatMap(value => value.split(','))
  requireThat(observed.every(g => grants.has(g)),'unknown permission')
  if (f['data-home'] !== undefined) requireThat(isAbsolute(f['data-home']),'data home must be an existing absolute directory')
  const output = await operate(action,{
    home:f['data-home'],
    project:action === 'start' ? first ?? f.project : f.project,
    run:action === 'start' ? undefined : first, group, data:payload(f),
    grants:Object.fromEntries(observed.map(k => [k,true])),
    independent:f.independent, intent:f.audit ? 'audit' : f.repair ? 'repair' : f.intent,
    agents:f.agents === undefined ? undefined : Number(f.agents), maxRounds:Number(f['max-rounds'] ?? 3),
    scope:f.scope,forbidden:f.forbidden,isolation:!f['no-isolation'],
  })
  if (f.markdown) return markdown(output)
  if (f.summary && output.summary) return {run:output.run,mode:output.mode,summary:output.summary}
  return output
}

try {
  const result = await main()
  if (typeof result === 'string') process.stdout.write(result + (result.endsWith('\n') ? '' : '\n'))
  else console.log(JSON.stringify(result))
} catch (err) {
  const reason = err instanceof Stop ? err.message : 'operation failed, check permissions and run integrity'
  console.error(JSON.stringify({error:reason}))
  process.exitCode = 2
}
