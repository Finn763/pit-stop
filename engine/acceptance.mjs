import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runCheck } from './runner.mjs'
import { fingerprint, materialize, permitted, sensitive } from './workspace.mjs'
import { choice, prose } from './policy.mjs'
import { hash,requireThat } from './storage.mjs'

function validArgument(arg,index,argv,type) {
  if (typeof arg !== 'string' || !arg || arg.length > 512 || sensitive(arg) ||
      /[\x00-\x1f\x7f\\:;&|<>$'"=]/.test(arg) || arg.startsWith('/') || arg.split('/').includes('..')) return false
  if (index >= 2 && type === 'test' && argv[0] === 'go' && argv[1] === 'test') {
    if (arg === '.' || arg === './...') return true
    const path = arg.replace(/\/\.\.\.$/,'')
    return /^\.\/[\w-]+(?:\/[\w-]+)*$/.test(path) && permitted(path.slice(2))
  }
  return arg.startsWith('-') || permitted(arg.replace(/^\.\//,''))
}

export function normalizeChecks(input = []) {
  requireThat(Array.isArray(input) && input.length <= 24, 'expected up to 24 checks')
  return input.map(raw => {
    const type = choice(raw.type ?? 'test',['test','measure','probe','build','install'])
    const scope = choice(raw.scope ?? 'related',['related','callers','suite','unrelated','optional'])
    const argv = raw.argv
    requireThat(Array.isArray(argv) && argv.length && argv.length <= 64 &&
      argv.every((arg,i) => validArgument(arg,i,argv,type)),
    'unsafe validation arguments, use relative paths and argument arrays')
    const check = {type,scope,argv}
    if (raw.prepare !== undefined) {
      requireThat(type === 'test' || type === 'build','only tests and builds can request preparation')
      check.prepare = choice(raw.prepare,['npm-ci','npm-install'])
    }
    if (raw.network !== undefined) {
      requireThat(typeof raw.network === 'boolean','invalid network requirement')
      check.network = raw.network
    }
    if (raw.timeoutMs !== undefined) {
      requireThat(Number.isSafeInteger(raw.timeoutMs) && raw.timeoutMs > 0 && raw.timeoutMs <= 300_000, 'invalid timeout')
      check.timeoutMs = raw.timeoutMs
    }
    if (type === 'measure') {
      check.better = choice(raw.better,['higher','lower'])
      check.unit = prose(raw.unit)
    }
    return check
  })
}

// Verification obligations are cumulative. Corrections can add coverage but
// cannot erase a known regression or silently downgrade its scope.
export function extendChecks(existing = [], raw = []) {
  const checks = [...existing]
  for (const check of normalizeChecks(raw)) {
    requireThat(check.scope !== 'suite' || discovery(check),
      'suite requires discovery (node --test, python -m unittest or go test ./...). Use callers or related for standalone checks')
    if (!checks.some(c => JSON.stringify(c) === JSON.stringify(check))) checks.push(check)
  }
  requireThat(checks.length <= 24,'too many verification obligations')
  return checks
}

// Each check gets a disposable copy. Test side effects cannot turn into an
// accepted patch, contaminate later checks or change the candidate under review.
export async function runIsolated(store, files, check, grants, resources, fixture) {
  if (resources.remaining <= 0) return {status:'blocked',reason:'check budget exhausted',code:null,durationMs:0}
  resources.remaining--
  if (resources.totals) resources.totals.checks++
  const dir = mkdtempSync(join(store.dir,'check-'))
  try {
    resources.begin?.(dir,check)
    const tree = join(dir,'tree')
    // Stop package scope discovery above the disposable input. This keeps
    // a user's type or import map from changing standalone JS semantics.
    if (check.argv[0] === 'node') writeFileSync(join(dir,'package.json'),'{}',{flag:'wx',mode:0o600})
    materialize(files,tree)
    const result = await runCheck(tree,check,{...grants,projectRoot:store.root},fixture)
    if (resources.totals) {
      resources.totals.ms += result.durationMs
      if (result.status === 'blocked') resources.totals.blocked++
    }
    return result
  } finally {
    rmSync(dir,{recursive:true,force:true,maxRetries:3})
    resources.end?.()
  }
}

async function checked(files, check, fixture, run, cache, totals) {
  if (!cache || check.type !== 'test' || ['optional','unrelated'].includes(check.scope)) return run(files)
  const key = hash(JSON.stringify([fingerprint(files),check,fixture?.source]))
  if (cache.has(key)) {
    if (totals) totals.reused++
    return {...cache.get(key),reused:true}
  }
  const result = await run(files)
  if (result.status === 'passed' && (result.assertions > 0 || result.tests > 0)) cache.set(key,result)
  return result
}

function comparableFailure(a,b) {
  return a.status === 'failed' && b.status === 'failed' && a.code === b.code &&
    (a.failureDigest || a.digest) === (b.failureDigest || b.digest)
}

// Run newly published tests against the old implementation too. Explicit
// scripts need not follow discovery conventions. Private fixtures stay separate.
function regressionInputs(base, after, checks) {
  const files = new Map(base)
  const scripts = new Set()
  for (const {type,argv} of checks) {
    if (type !== 'test' || argv[0] === 'go') continue
    const unittest = argv[1] === '-m' && argv[2] === 'unittest'
    for (const arg of argv.slice(unittest ? 3 : 1)) {
      if (/\.(?:[cm]?js|py)$/.test(arg)) scripts.add(arg.replace(/^\.\//,''))
      else if (unittest && arg !== 'discover' && /^\w+(?:\.\w+)*$/.test(arg)) {
        // A unittest selector may end in a class and method name.
        const parts = arg.split('.')
        while (parts.length) {
          const module = parts.join('/') + '.py'
          if (after.has(module)) { scripts.add(module); break }
          parts.pop()
        }
      }
    }
  }
  for (const [path,item] of after) {
    if (base.has(path)) continue
    const discovered = /(?:^|\/)(?:tests?\/|test[_-]|test\.[cm]?[jt]s$|test[^/]*\.py$|[^/]*[._-](?:tests?|spec)\.)/.test(path)
    if (discovered || scripts.has(path)) files.set(path,item)
  }
  return files
}

function discovery(check) {
  return check.type === 'test' && check.argv.every(arg => !arg.includes(' ')) &&
    /^(?:node --test|python3? -m unittest(?: discover)?|go test \.\/\.\.\.)$/.test(check.argv.join(' '))
}

function changedLanguages(group) {
  const languages = new Set()
  for (const {path} of group.changes || []) {
    if (/\.[cm]?[jt]sx?$/i.test(path)) languages.add('node')
    else if (/\.py[iw]?$/i.test(path)) languages.add('python')
    else if (/\.go$/i.test(path)) languages.add('go')
  }
  return languages
}

function hasAssertions(check,result) {
  // Node can count a file as passed even when no assertion ran.
  if (check.argv[0] === 'node' || result.assertions !== undefined) return result.assertions > 0
  return result.tests > 0
}

function retainsCounts(previous,current) {
  return (!previous.assertions || current.assertions >= previous.assertions) &&
    (!previous.tests || current.tests >= previous.tests)
}

async function compare(check, run, before, after, item, previous) {
  const metrics = {before:[],after:[],unit:check.unit,better:check.better}
  item.measurement = metrics
  for (let i = 0; i < 3; i++) {
    const a = i ? await run(before) : item.before
    const b = i ? await run(after) : item.after
    if (a.status !== 'passed' || b.status !== 'passed') return false
    if (i) (item.samples ??= []).push({before:a,after:b})
    metrics.before.push(a.metric)
    metrics.after.push(b.metric)
  }
  const median = values => [...values].sort((a,b) => a - b)[1]
  const baseline = median(previous ? previous.measurement.before : metrics.before)
  const improved = values => check.better === 'lower' ? median(values) < baseline : median(values) > baseline
  return improved(metrics.after) && (!previous || improved(metrics.before))
}

export async function examine(store, base, after, group, grants, resources, fixtures = [], preserving = false) {
  const before = regressionInputs(base,after,group.checks)
  for (const item of fixtures) {
    requireThat(!before.has(item.path) && !after.has(item.path),'verification input collision')
  }
  const checks = []
  // Match the complete normalized command, including scope, preparation and metric direction.
  const delivered = preserving ? new Map(group.evidence.checks.map(item => [JSON.stringify(item.check),item])) : null
  let callers = false, suite = false, focused = false, reproduced = false, measured = false
  const reasons = new Set()
  const discovered = new Set()
  for (const check of group.checks) {
    const script = check.argv.at(-1).replace(/^\.\//,'')
    if (['test','measure'].includes(check.type) && before.has(script) && before.get(script).hash !== after.get(script)?.hash) {
      reasons.add('verification script changed')
      continue
    }
    const fixture = fixtures.find(f => f.path === script)
    const run = files => runIsolated(store,files,check,grants,resources,fixture)
    const a = await checked(before,check,fixture,run,resources.baselines,resources.totals)
    const b = await checked(after,check,fixture,run,resources.combined,resources.totals)
    const item = {check,before:a,after:b,status:'unverified',privateInput:Boolean(fixture)}
    checks.push(item)
    const previous = delivered?.get(JSON.stringify(check))
    if (preserving && (!previous || previous.privateInput !== item.privateInput)) {
      reasons.add('delivered verification input changed')
      continue
    }
    const passed = previous?.status === 'passed'
    if (passed && (a.status !== 'passed' || !retainsCounts(previous.after,a) ||
      (b.status === 'passed' && !retainsCounts(previous.after,b)))) {
      reasons.add('delivered check failed or lost coverage')
      continue
    }
    if (check.scope === 'unrelated' && comparableFailure(a,b)) {
      item.repeat = await run(before)
      if (comparableFailure(a,item.repeat) && (!previous || comparableFailure(previous.after,a))) {
        item.status = 'pre-existing'
        continue
      }
    }
    if (check.scope === 'optional' && a.status === 'blocked' && b.status === 'blocked') continue
    if (b.status !== 'passed' || !['failed','passed'].includes(a.status)) {
      item.status = b.status === 'failed' && a.status === 'passed' ? 'regression' : 'unverified'
      reasons.add(item.status === 'regression' ? 'new test failure' : 'check failed or unavailable')
      continue
    }
    if (preserving && a.status !== 'passed') {
      reasons.add('delivered prerequisite no longer passes')
      continue
    }
    if (check.type === 'measure') {
      const improved = await compare(check,run,before,after,item,passed ? previous : undefined)
      if (item.measurement.after.length !== 3) { reasons.add('measurement incomplete'); continue }
      measured = true
      if (!improved) { reasons.add('no measured improvement'); continue }
    }
    if (check.type === 'test' && !['unrelated','optional'].includes(check.scope)) {
      if (!hasAssertions(check,b) || !retainsCounts(a,b)) {
        reasons.add('no confirmed assertions or reduced test count')
        continue
      }
      if (check.scope === 'suite') {
        if (!discovery(check) || !(b.tests > 0)) { reasons.add('suite coverage unconfirmed'); continue }
        discovered.add(check.argv[0] === 'python3' ? 'python' : check.argv[0])
        suite = true
      } else {
        focused = true
        if (check.scope === 'callers') callers = true
      }
      if (a.status === 'failed') reproduced = true
      if (group.kind !== 'bug' && a.status !== 'passed') reasons.add('behavior baseline failed')
    }
    item.status = 'passed'
  }
  const languages = changedLanguages(group)
  if (languages.size > 1 && (group.risk === 'high' || group.impact === 'unknown')) {
    for (const name of languages) if (!discovered.has(name)) {
      reasons.add(name + ' suite missing for cross-language changes')
      suite = false
    }
  }
  if (!(suite || callers)) reasons.add('caller or suite coverage required')
  if ((group.risk === 'high' || group.impact === 'unknown') && !suite) reasons.add('full suite required')
  if (group.risk === 'high' && !focused) reasons.add('targeted coverage required')
  if (!preserving && group.kind === 'bug' && !reproduced && !(group.noRepro && suite && focused)) reasons.add('no bug reproduction')
  if (group.kind === 'performance' && !measured) reasons.add('measurements required')
  return {ok:!reasons.size,reasons:[...reasons],checks,reproduced,suite}
}
