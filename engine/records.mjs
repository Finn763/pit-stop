import { rmSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { costs, id } from './policy.mjs'
import { atomic, hash, load, privateDir, readRegular, requireThat, save, stat } from './storage.mjs'
import { fingerprint, inventory, permitted, readEntry } from './workspace.mjs'

export function getRun(store, run) {
  requireThat(typeof run === 'string' && /^run-[a-f0-9-]{36}$/.test(run), 'invalid run identifier')
  const state = load(store,run)
  requireThat(state.protocol === 1 && state.project === store.project && state.run === run, 'incompatible run record')
  return state
}

export const runDir = (store, state) => privateDir(store.dir,state.run)
export const copyPath = (store,state) => join(runDir(store,state),state.copyName || 'source')
export const patchPath = (store,state,group) => join(runDir(store,state),id(group.id) + '-' + group.digest + '.patch')

export function originalFiles(store,state) {
  const dir = copyPath(store,state)
  if (!stat(dir) && state.closed) return new Map()
  const files = inventory(dir)
  requireThat(fingerprint(files,state.baseline.index) === (state.copyDigest || state.baseline.digest), 'baseline copy changed')
  for (const name of files.keys()) if (!permitted(name,state.forbidden)) files.delete(name)
  return files
}

export function ancestorsFor(store,state,group,original) {
  const files = new Map()
  for (const item of group.changes) {
    if (!item.before || !permitted(item.path,state.forbidden)) continue
    const ancestor = original.get(item.path)?.hash === item.before ? original.get(item.path)
      : readEntry(runDir(store,state),item.before + '.ancestor')
    if (ancestor?.hash === item.before) files.set(item.path,{...ancestor,mode:item.mode})
  }
  return files
}

export function getGroup(state,key) {
  const group = state.groups.find(g => g.id === id(key))
  requireThat(group,'unknown group')
  return group
}

export function withPatch(store,state,group) {
  requireThat(group.status !== 'discarded' && group.changes.every(c => permitted(c.path,state.forbidden)), 'patch restricted')
  const file = patchPath(store,state,group)
  const info = stat(file)
  requireThat(info?.isFile() && info.nlink === 1 && info.size <= 32 * 1024 * 1024, 'missing or unsafe patch')
  const diff = readFileSync(file,'utf8')
  requireThat(hash(diff) === group.digest,'patch integrity failure')
  return {...group,diff}
}

export function trackRecovery(state,status) {
  state.recovery = status
  for (const item of status.originals || []) {
    if (!state.originals.some(o => o.archive === item.archive)) {
      state.originals.push({...item,origin:'rollback',status:'pending'})
    }
  }
}

export function saveRollback(store,state,status) {
  trackRecovery(state,status)
  for (const group of state.groups) if (group.status === 'verified') {
    group.status = 'candidate'
    group.reasons = ['transaction rolled back, recheck required']
    delete group.ticket
  }
  state.phase = 'verify'
  persist(store,state)
}

export function refreshOriginals(store,state) {
  const dir = join(store.dir,'originals')
  for (const item of state.originals) {
    item.status = 'unavailable'
    if (!permitted(item.path,state.forbidden) || !stat(dir)?.isDirectory()) continue
    try {
      const archived = readRegular(join(store.dir,item.archive),4 * 1024 * 1024)
      item.status = hash(archived.data) === item.digest ? 'unchanged' : 'changed'
    } catch { /* Missing, ambiguous or oversized originals need inspection. */ }
  }
}

export function report(state) {
  const delivered = state.groups.filter(g => g.status === 'delivered').map(g => g.id)
  const pending = state.groups.filter(g => !['delivered','discarded'].includes(g.status))
  const blockers = pending.map(g => ({id:g.id,reasons:g.reasons}))
  const originalsChanged = state.originals.filter(o => o.status !== 'unchanged').length
  const next = state.recovery?.action === 'required' ? 'Recover the interrupted publication using its run ID and original data home.' :
    state.recovery?.action === 'manual' ? 'Resolve retained originals before publishing any further changes.' :
    originalsChanged ? 'Inspect the retained originals before committing. A previous editor may still have written to them.' :
    state.stopped ? 'Review saved candidates after the phase limit.' :
    pending.length ? 'Resolve ' + pending[0].id + ': ' + pending[0].reasons.join(', ') :
    delivered.length ? 'Review the delivered diff before committing.' :
    state.findings.length ? 'Review the highest-impact finding.' : 'Decide whether to inspect uncovered paths.'
  const checks = [...state.audit, ...state.verifications.flatMap(v => v.checks),
    ...state.combinations.flatMap(c => c.results.flatMap(r => r.checks))]
  const issues = checks.filter(c => (c.result?.status || c.status) !== 'passed')
    .map(c => ({argv:c.check.argv,status:c.result?.status || c.status}))
  for (const {check} of state.interruptions || []) issues.push({argv:check.argv,status:'interrupted'})
  const summary = {
    coverage:state.map.coverage, excluded:state.baseline.stats.excluded,
    findings:state.findings.filter(f => f.confidence === 'confirmed').length,
    speculative:state.findings.filter(f => f.confidence === 'speculative').length,
    proposed:state.groups.length, delivered, candidates:pending.map(g => g.id), blockers,
    checksNeedingAttention:issues.length, risks:state.groups.filter(g => g.risk === 'high').map(g => g.id),
    next, originalsChanged, recovery:state.recovery || null, cost:costs(state), resources:state.resources,
  }
  const {excluded,deepHashes,churn,copyName,copyDigest,...visible} = state
  return {summary,...visible,issues}
}

function receipt(result) {
  const details = [result.status]
  if (result.code !== null) details.push('exit ' + result.code)
  if (result.tests !== undefined) details.push(result.tests + ' tests')
  if (result.assertions !== undefined) details.push(result.assertions + ' assertions')
  if (result.reused) details.push('shared receipt')
  if (result.reason) details.push(result.reason)
  return details.join(', ')
}

function commandLine(c) {
  const label = c.check.argv.join(' ') + ' (' + c.check.scope + ')'
  if (c.result) return '    ' + label + ' → ' + receipt(c.result)
  const stats = c.measurement ? ' · ' + c.measurement.before.join(', ') + ' → ' +
    c.measurement.after.join(', ') + ' ' + c.measurement.unit : ''
  return '    ' + label + ' · ' + c.status + ' · ' + receipt(c.before) + ' → ' + receipt(c.after) + stats
}

export function markdown(output) {
  const {summary:s, groups, run, mode, findings, combinations, audit, ideas} = output
  const list = values => values.join(', ') || 'none'
  const scope = s.coverage
  const anchors = item => item.path + ':' + item.line
  const phaseCosts = Object.entries(s.cost.phases).map(([name,value]) =>
    name + ' ' + s.cost.phaseStatus[name] + (value === null ? '' : ' USD ' + value))
  return [
    '# Pit-stop · ' + mode + ' · ' + run,
    '',
    scope.scanned + ' scanned, ' + scope.deep + ' investigated, ' +
      scope.uncovered + ' uncovered, ' + s.excluded + ' excluded.',
    '',
    '- Confirmed findings ' + s.findings + ', proposed groups ' + s.proposed,
    '- Delivered ' + list(s.delivered),
    '- Candidates ' + list(s.candidates),
    '- Checks requiring attention ' + s.checksNeedingAttention,
    '- High-risk groups ' + list(s.risks),
    '- Retained originals requiring attention ' + s.originalsChanged,
    '- Cost ' + s.cost.status + (s.cost.total === null ? '' : ' USD ' + s.cost.total),
    '- Tokens ' + s.cost.tokenStatus + (s.cost.tokens === null ? '' : ' ' + s.cost.tokens),
    '- Check attempts ' + s.resources.checks + ', blocked ' + s.resources.blocked +
      ', shared receipts ' + s.resources.reused + ', ' + s.resources.ms + ' ms',
    '',
    '**Next decision**',
    '',
    s.next,
    '',
    ...(s.recovery ? ['Recovery ' + s.recovery.action,'',...(s.recovery.issues || []).map(i =>
      '    ' + i.path + ' · ' + i.reason + ' · ' + list(i.locations)),''] : []),
    ...(output.originals?.length ? ['## Retained files','',
      ...output.originals.map(o => '    ' + o.path + ' · ' + (o.origin || 'delivery') + ' · ' + o.status + ' · ' + o.archive),''] : []),
    '## Coverage and verification',
    '',
    '    Sampled     ' + list(scope.scannedPaths),
    '    Reviewed    ' + list(scope.deepPaths),
    '    Uncovered   ' + list(scope.uncoveredPaths),
    ...(phaseCosts.length ? ['    ' + list(phaseCosts)] : []),
    ...audit.map(commandLine),
    ...(output.interruptions || []).map(({check}) => '    ' + check.argv.join(' ') + ' · interrupted'),
    '',
    ...findings.flatMap(f => [
      '## ' + f.id + ' · ' + f.severity + ' · ' + f.confidence,
      '',
      '    ' + anchors(f) + ' · ' + f.issue,
      ...groups.filter(g => g.id === f.id).flatMap(g => [
        '    ' + g.status + ' · ' + g.reason,
        '    Files ' + list(g.changes.map(c => c.path)),
        '    Prerequisites ' + list(g.depends),
        '    Review ' + (g.review ? g.review.kind + ' · ' + g.review.verdict : 'unavailable'),
        ...(g.reasons.length ? ['    ' + list(g.reasons)] : []),
        ...(g.evidence?.checks || []).map(commandLine),
      ]),'',
    ]),
    ...(combinations.length ? ['## Combination checks','', ...combinations.flatMap(c => [
      '    ' + list(c.groups) + ' → ' + (c.ok ? 'passed' : c.reason || 'failed'),
      ...c.results.flatMap(r => r.checks.filter(check => check.status !== 'passed').map(commandLine)),
    ]),''] : []),
    ...(ideas.length ? ['## Optional ideas','',...ideas.map(i => '    ' + anchors(i) + ' · ' + i.idea + ' · ' + i.probe),''] : []),
    'See report.json for the evidence history, grouped checks and retained originals.',
    '',
  ].join('\n')
}

export function persist(store,state) {
  state.updated = new Date().toISOString()
  save(store,state.run,state)
}

export function summarize(store,state) {
  persist(store,state)
  refreshOriginals(store,state)
  const output = report(state)
  const dir = runDir(store,state)
  atomic(join(dir,'report.json'), JSON.stringify(output,null,2) + '\n')
  atomic(join(dir,'report.md'), markdown(output))
  return output
}

function pendingSources(state) {
  return state.groups.filter(g => !['delivered','discarded'].includes(g.status))
    .flatMap(g => g.changes).filter(c => c.before && permitted(c.path,state.forbidden))
}

// Retain only the exact preimages required for future three-way merges.
// One content-addressed copy is shared across pending fixes on the same file.
export function pruneSources(store,state) {
  const dir = runDir(store,state)
  const needed = new Set()
  const pending = pendingSources(state)
  const source = pending.length && stat(copyPath(store,state)) ? originalFiles(store,state) : new Map()
  for (const item of pending) {
    const file = item.before + '.ancestor'
    needed.add(file)
    const original = source.get(item.path)
    if (original?.hash === item.before && !stat(join(dir,file))) atomic(join(dir,file),original.data)
  }
  for (const file of readdirSync(dir)) {
    if (/^[a-f0-9]{64}\.ancestor$/.test(file) && !needed.has(file)) rmSync(join(dir,file))
  }
}

export function detail(state,group) {
  const id = group.id
  const finding = state.findings.find(f => f.id === id)
  const attempts = state.attempts.filter(a => a.group === id)
  const combinations = state.combinations.filter(c => c.groups.includes(id) || c.results.some(r => r.id === id)).map(c => ({
    ...c, results:c.results.filter(r => r.id === id || !r.ok),
  }))
  const verifications = state.verifications.filter(v => v.id === id)
  return {run:state.run,finding,group,attempts,verifications,combinations}
}

export function closeRun(store,state) {
  requireThat(!state.draft,'capture or cancel the active draft before closing')
  pruneSources(store,state)
  state.closed = true
  state.phase = state.recovery?.action === 'manual' ? 'recovery' : state.stopped ? 'stopped' : 'reported'
  const result = summarize(store,state)
  rmSync(copyPath(store,state),{recursive:true,force:true,maxRetries:3})
  return result
}
