import { removeFixtures } from './fixtures.mjs'
import { churn } from './git.mjs'
import { randomUUID } from 'node:crypto'
import { readdirSync, rmSync } from 'node:fs'
import { availableParallelism, freemem } from 'node:os'
import { basename, join } from 'node:path'
import { extendChecks, normalizeChecks, runIsolated } from './acceptance.mjs'
import { finalize, packet, review, validate } from './delivery.mjs'
import { classifyIntent, mapProject, readerLimit } from './map.mjs'
import { charge, costs, validateZones } from './policy.mjs'
import { cancelDraft, invalidateChildren, openDraft, propose, record, tighten } from './proposals.mjs'
import { closeRun, copyPath, detail, pruneSources, getGroup, getRun, refreshOriginals, patchPath, persist, report, runDir, saveRollback, summarize, trackRecovery, withPatch } from './records.mjs'
import { fileIdentity, load, lock, projectStore, requireThat, stat, Stop } from './storage.mjs'
import { recover } from './transaction.mjs'
import { canonicalZones, materialize, permitted, snapshot } from './workspace.mjs'

function investigationBudget(state) {
  if (state.stopped) return 0
  const audit = state.usage.filter(event => event.phase === 'audit')
  return !audit.length || audit.some(event => event.microUsd === null) ? null : 20 - costs(state).phases.audit
}

function projectMap(state,files) {
  const remainingUsd = investigationBudget(state)
  return mapProject([...files.keys()],{
    read:path => files.get(path)?.data.toString() ?? null,
    churn:state.churn || {}, scope:state.scope, deep:state.deep, agents:state.agents, remainingUsd,
  })
}

function hostCapacity(agents) {
  requireThat(Number.isSafeInteger(agents) && agents >= 0,'invalid agent count')
  return {reviewAvailable:agents > 0,readers:Math.min(agents,4),
    agents:Math.min(agents,4,Math.max(0,availableParallelism()-1),Math.floor(freemem()/536870912))}
}

function start(store,options) {
  const forbidden = canonicalZones(store,validateZones(options.forbidden || []))
  const scope = canonicalZones(store,validateZones((options.scope || []).filter(zone => zone !== '.')))
  const {maxRounds=3,agents=0} = options
  requireThat(Number.isInteger(maxRounds) && maxRounds >= 1 && maxRounds <= 10,'expected 1 to 10 rounds')
  const capacity = hostCapacity(agents)
  const mode = classifyIntent(options.intent ?? 'pit-stop')
  let input
  try { input = snapshot(store,forbidden) }
  catch (e) { return {mode:'basic',intent:mode,reason:e instanceof Stop ? e.message : 'snapshot unavailable'} }
  const {files,digest,index,stats} = input
  const state = {
    protocol:1, run:'run-' + randomUUID(), project:store.project, mode, created:new Date().toISOString(),
    phase:'investigate', closed:false, churn:options.grants?.trusted === true ? churn(store,files) : null, baseline:{digest,index,stats}, maxRounds, forbidden, scope,
    ...capacity,
    findings:[], deep:[], ideas:[], groups:[], usage:[], attempts:[], audit:[], combinations:[],
    excluded:[...input.excluded], reviews:[],verifications:[],
    originals:[],resources:{checks:0,ms:0,reused:0,blocked:0},
  }
  state.map = projectMap(state,files)
  if (mode === 'repair') materialize(files,copyPath(store,state))
  persist(store,state)
  return report(state)
}

function restore(store,grants,run,forbidden = []) {
  if (!stat(join(store.dir,'transaction.json'))) return {action:'none'}
  const txn = load(store,'transaction')
  requireThat(txn.run === run, 'recovery requires the interrupted repair run ID')
  const owner = getRun(store,run)
  requireThat(owner.mode === 'repair','an audit cannot recover a publication')
  const zones = canonicalZones(store,validateZones([...owner.forbidden,...forbidden]))
  requireThat(txn.edits.every(edit => permitted(edit.path,zones)), 'recovery intersects a forbidden path, manual resolution required')
  requireThat(grants.write === true,'authorize recovery before modifying the project')
  if (forbidden.length) tighten(store,owner,zones)
  const status = recover(store,txn => finalize(store,txn),receipt => saveRollback(store,owner,receipt))
  if (status.run) {
    const state = getRun(store,status.run)
    trackRecovery(state,status)
    if (status.action === 'delivered') closeRun(store,state)
    else summarize(store,state)
  }
  return status
}

// A process can disappear inside a long test. Debit the actual invocation
// before launching it. Only clean a directory named in the signed checkpoint.
function checkBudget(store,state,limit) {
  return {
    remaining:Math.max(0,Math.min(limit,2048 - state.resources.checks)),
    totals:state.resources,
    begin(dir,check) {
      state.activeCheck = {name:basename(dir),identity:fileIdentity(dir),check,at:new Date().toISOString()}
      persist(store,state)
    },
    end() { delete state.activeCheck },
  }
}

function interruptedCheck(store,state) {
  if (!state.activeCheck) return
  const {name,identity,check,at} = state.activeCheck
  requireThat(/^check-[A-Za-z0-9]{6}$/.test(name),'unexpected check directory')
  const path = join(store.dir,name)
  if (stat(path)) {
    requireThat(stat(path).isDirectory() && fileIdentity(path) === identity,'check directory changed, inspect private state')
    rmSync(path,{recursive:true,force:true,maxRetries:3})
  }
  delete state.activeCheck
  state.interruptions ??= []
  state.interruptions.push({check,at})
  state.resources.interrupted = state.interruptions.length
  persist(store,state)
}

async function execute(store,action,options) {
  const {run,group:key,data={},grants={}} = options
  if (action === 'recover') return restore(store,grants,run,options.forbidden)
  if (action === 'list') return readdirSync(store.dir).filter(f => /^run-[a-f0-9-]{36}\.json$/.test(f)).map(name => {
    const {run,mode,phase,closed,updated} = getRun(store,name.slice(0,-5))
    return {run,mode,phase,closed,updated}
  }).sort((a,b) => b.updated.localeCompare(a.updated))
  const pending = stat(join(store.dir,'transaction.json'))
  if (pending && action === 'resume' && grants.write === true) {
    const recovered = restore(store,grants,run,options.forbidden)
    if (recovered.action === 'manual') return recovered
  } else requireThat(!pending || ['status','report','patch'].includes(action), 'interrupted publication, run recover with write authorization')
  if (action === 'start') return start(store,options)
  const state = getRun(store,run)
  interruptedCheck(store,state)
  if (!pending && state.phase === 'delivered' && !state.closed) closeRun(store,state)
  if (pending && !['resume','patch'].includes(action) && state.recovery?.action !== 'manual') {
    const txn = load(store,'transaction')
    if (txn.run === state.run) state.recovery = {action:'required',run:state.run}
  }
  if (options.forbidden?.length) {
    tighten(store,state,canonicalZones(store,validateZones(options.forbidden)))
    if (state.closed) pruneSources(store,state)
  }
  refreshOriginals(store,state)
  const group = () => getGroup(state,key)
  if (action === 'status') return report(state)
  if (action === 'show') return detail(state,group())
  if (action === 'report') return summarize(store,state)
  if (action === 'patch') return withPatch(store,state,group()).diff
  if (action === 'charge') {
    const result = charge(state,data)
    const limit = readerLimit({agents:state.agents,remainingUsd:investigationBudget(state)})
    state.map.tasks = state.map.tasks.slice(0,limit)
    state.map.parallelism = state.map.tasks.length
    persist(store,state)
    return result
  }
  if (action === 'resume') {
    Object.assign(state,hostCapacity(options.agents ?? state.readers ?? state.agents))
    const live = snapshot(store,state.forbidden)
    const drift = live.digest !== state.baseline.digest
    state.deep = state.deep.filter(path => live.files.has(path) && live.files.get(path).hash === state.deepHashes?.[path])
    for (const g of state.groups) if (g.ticket && g.evidence.workspace !== live.digest) {
      delete g.ticket
      if (g.status === 'verified') {
        g.status = 'candidate'
        g.reasons = ['workspace changed, recheck required']
      }
    }
    state.map = projectMap(state,live.files)
    persist(store,state)
    return {...report(state),drift,...(state.draft ? {workspace:join(runDir(store,state),state.draft.name)} : {})}
  }
  if (action === 'close') return closeRun(store,state)
  if (action === 'cancel-draft') {
    cancelDraft(store,state)
    return {cancelled:true}
  }
  if (action === 'drop') {
    const g = group()
    requireThat(g.status !== 'delivered','a delivered patch cannot be discarded')
    invalidateChildren(state,g.id)
    g.status = 'discarded'
    g.reasons = ['discarded']
    delete g.ticket
    persist(store,state)
    if (state.closed) pruneSources(store,state)
    removeFixtures(store,state,g)
    rmSync(patchPath(store,state,g),{force:true})
    return summarize(store,state)
  }
  requireThat(!state.stopped || (action === 'capture' && state.draft),'phase cost limit reached, inspect saved candidates')
  if (['open','capture','submit','record','check'].includes(action)) requireThat(!state.closed,'run closed')
  if (action === 'record') {
    const files = snapshot(store,state.forbidden).files
    state.deep = state.deep.filter(path => files.get(path)?.hash === state.deepHashes?.[path])
    record(state,files,data)
    state.deepHashes = Object.fromEntries(state.deep.map(path => [path,files.get(path)?.hash]))
    state.map = projectMap(state,files)
    persist(store,state)
    return report(state)
  }
  if (action === 'check') {
    const live = snapshot(store,state.forbidden)
    const budget = checkBudget(store,state,24)
    const checks = []
    for (const check of normalizeChecks(data.checks)) {
      const result = await runIsolated(store,live.files,check,grants,budget)
      const receipt = {check,digest:live.digest,result}
      state.audit.push(receipt)
      checks.push(receipt)
    }
    persist(store,state)
    return {checks}
  }

  requireThat(state.mode === 'repair','read-only run')
  if (action === 'open') return openDraft(store,state,data)
  if (['capture','submit'].includes(action)) return propose(store,state,data,action === 'capture')
  if (action === 'packet') return packet(store,state,group())
  if (action === 'review') {
    const result = review(state,group(),data,options.independent === true)
    persist(store,state)
    return result
  }
  requireThat(['verify','recheck','deliver','apply'].includes(action),'unknown command')
  requireThat(!state.draft, 'capture the draft before verification')
  const deliver = ['deliver','apply'].includes(action)
  if (['recheck','apply'].includes(action)) {
    const g = group()
    requireThat(!['discarded','delivered'].includes(g.status),'group no longer pending')
    if (data.checks) {
      g.checks = extendChecks(g.checks,data.checks)
      delete g.ticket
    }
  }
  const budget = checkBudget(store,state,512)
  await validate(store,state,key,grants,budget,deliver,action === 'recheck')
  return deliver && state.recovery?.action !== 'manual' ? closeRun(store,state) : summarize(store,state)
}

export async function operate(action,options = {}) {
  if (action === 'start' && options.isolation === false) return {
    mode:'basic', intent:classifyIntent(options.intent ?? 'pit-stop'),reason:'no separate workspace available',
  }
  const store = projectStore(options.project ?? process.cwd(),options.home)
  return lock(store,() => execute(store,action,options))
}
