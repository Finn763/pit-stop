import { originalKey } from './metadata.mjs'
import { readFixtures } from './fixtures.mjs'
import { examine } from './acceptance.mjs'
import { applyPatch } from './patch.mjs'
import { choice, prose } from './policy.mjs'
import { invalidateChildren, ordered, selected } from './proposals.mjs'
import { ancestorsFor, getGroup, getRun, originalFiles, persist, saveRollback, trackRecovery, withPatch } from './records.mjs'
import { hash, requireThat, Stop } from './storage.mjs'
import { publish, recover } from './transaction.mjs'
import { excludedPath, fingerprint, snapshot } from './workspace.mjs'

function block(group, ...reasons) {
  group.status = 'candidate'
  group.reasons = reasons
}

function priority(state, group) {
  const f = state.findings.find(f => f.id === group.id)
  return ['low','medium','high','critical'].indexOf(f.severity) * 10 +
    ['low','medium','high'].indexOf(f.benefit) + (group.risk === 'low' ? 1 : 0)
}

function sequence(state, key) {
  if (key) return ordered(state,[key])
  const all = state.groups.filter(g => g.status !== 'discarded')
  return ordered(state,all.sort((a,b) => priority(state,b) - priority(state,a)).map(g => g.id))
}

function available(state, group, accepted, rebind = false) {
  return group.depends.every((id,i) => {
    const dependency = getGroup(state,id)
    return (rebind || dependency.digest === group.dependencies[i]) &&
      (dependency.status === 'delivered' || accepted.includes(dependency))
  })
}

function reviewed(group) {
  const r = group.review
  if (r?.verdict !== 'approve') return false
  if (r.kind === 'self' && group.risk === 'low' && !r.ticket) {
    r.ticket = group.ticket
    r.verifiedAt = group.evidence.at
  }
  return r.ticket === group.ticket && (r.kind === 'independent' || group.risk === 'low')
}

function executionContext(grants) {
  return [process.platform,process.arch,process.version,
    ...['trusted','execute','restricted','offline','network','build','install'].map(key => grants[key] === true)]
}

function reviewTicket(group, result, before, after, grants) {
  // Bind the workload, units, direction and successful comparison. Wall
  // times vary on every retry. Each approval still points to its raw samples.
  const facts = r => [r.backend,r.status,r.code,r.tests,r.assertions]
  const checks = result.checks.map(c => [c.check,c.status,facts(c.before),facts(c.after),
    c.measurement && [c.measurement.before.length,c.measurement.after.length]])
  return hash(JSON.stringify([group.digest,group.dependencies,group.fixtures,group.kind,group.risk,group.impact,
    before,after,checks,executionContext(grants)]))
}

export function packet(store,state,group) {
  requireThat(group.ticket && group.evidence?.ok,'run verification before review')
  const finding = state.findings.find(f => f.id === group.id)
  const {diff} = withPatch(store,state,group)
  return {requirement:finding,paths:group.changes.map(c => c.path),diff,fixtures:readFixtures(store,state,group),evidence:group.evidence,ticket:group.ticket}
}

export function review(state,group,data,independent) {
  requireThat(group.status !== 'delivered' && group.status !== 'discarded','closed group')
  requireThat(group.ticket && data.ticket === group.ticket && group.evidence?.ok,'stale or missing review ticket')
  if (group.risk === 'high') requireThat(independent && (state.reviewAvailable ?? state.agents > 0),'independent context required')
  requireThat(group.review?.verdict !== 'reject' || group.review.ticket !== data.ticket,'rejected input must change')
  group.review = {kind:independent ? 'independent' : 'self',ticket:data.ticket,verifiedAt:group.evidence.at,
    verdict:choice(data.verdict,['approve','reject']),note:prose(data.note)}
  state.reviews.push({id:group.id,...group.review})
  if (reviewed(group)) { group.status = 'verified'; group.reasons = ['combined check pending'] }
  else {
    block(group,'review rejected')
    invalidateChildren(state,group.id)
    const attempt = state.attempts.find(a => a.digest === group.digest)
    delete group.ticket
    attempt.result = 'rejected'
    attempt.failed = [group.review.note]
  }
  return group
}

export function finalize(store, txn) {
  const state = getRun(store,txn.run)
  for (const key of txn.groups) {
    const group = getGroup(state,key)
    group.status = 'delivered'
    group.reasons = []
    group.deliveredAt = txn.timestamp
  }
  for (const edit of txn.edits.filter(e => e.previous)) {
    const archive = 'originals/' + originalKey(edit)
    if (!state.originals.some(o => o.archive === archive)) {
      state.originals.push({path:edit.path,archive,digest:edit.previous,status:'pending'})
    }
  }
  state.phase = 'delivered'
  persist(store,state)
  return state
}

// Validate in dependency order. Compose from the *current* checkout each
// time, retaining the immutable startup copy only as a merge ancestor.
export async function validate(store, state, key, grants, resources, deliver, rebind = false) {
  const plan = sequence(state,key)
  const additions = plan.flatMap(g => g.changes.filter(c => !c.before).map(c => c.path))
  const live = snapshot(store,state.forbidden,{additions})
  const original = originalFiles(store,state)
  const ancestors = group => ancestorsFor(store,state,group,original)
  const accepted = []
  const patches = new Map()
  const bases = new Map()
  const compose = groups => groups.reduce((files,g) =>
    applyPatch(store,patches.get(g),files,ancestors(g)), live.files)

  // One invocation owns this cache. No verdict crosses a restart.
  resources.baselines = new Map()
  state.phase = 'verify'
  for (const group of plan) {
    if (['delivered','discarded'].includes(group.status)) continue
    delete group.ticket
    block(group,'verification incomplete, recheck required')
    const attempt = state.attempts.find(a => a.digest === group.digest)
    try {
      requireThat(state.findings.find(f => f.id === group.id)?.confidence === 'confirmed','finding is not confirmed')
      requireThat(!group.weakens, 'possible test or check weakening')
      requireThat(group.changes.every(c => selected(state,c.path)),'forbidden or out of scope')
      requireThat(group.changes.every(c => c.before || !excludedPath(live,c.path)), 'new path ignored or excluded')
      requireThat(available(state,group,accepted,rebind),'dependency not verified or changed')
      const parents = ordered(state,group.depends).filter(g => g.status !== 'delivered')
      const base = compose(parents)
      const patch = withPatch(store,state,group)
      const after = applyPatch(store,patch,base,ancestors(group))
      const beforeKey = fingerprint(base,live.index)
      const afterKey = fingerprint(after,live.index)
      const input = hash(JSON.stringify([beforeKey,afterKey,group.checks,group.fixtures,executionContext(grants)]))
      if (attempt.result === 'rejected' && attempt.input === input) {
        block(group,'review rejected')
        continue
      }
      if (attempt.result === 'failed' && attempt.input === input && group.evidence) {
        block(group,...group.evidence.reasons)
        continue
      }
      attempt.input = input
      const evidence = await examine(store,base,after,group,grants,resources,readFixtures(store,state,group))
      group.evidence = { ...evidence,beforeKey,afterKey,workspace:live.digest,at:new Date().toISOString() }
      state.verifications.push({id:group.id,digest:group.digest,...group.evidence})
      if (!evidence.ok) {
        if (evidence.checks.some(c => c.status === 'regression' || c.after.status === 'failed' && c.status !== 'pre-existing')) {
          attempt.result = 'failed'
          attempt.failed = evidence.reasons
        } else attempt.result = 'unverified'
        block(group,...evidence.reasons)
      } else {
        if (rebind && !available(state,group,accepted)) {
          ;(group.priorDependencies ??= []).push(group.dependencies)
          group.dependencies = group.depends.map(id => getGroup(state,id).digest)
        }
        group.ticket = reviewTicket(group,evidence,beforeKey,afterKey,grants)
        if (group.review?.verdict === 'reject' && group.review.ticket === group.ticket) {
          delete group.ticket
          attempt.result = 'rejected'
          block(group,'review rejected')
          continue
        }
        delete attempt.failed
        attempt.result = 'passed'
        requireThat(reviewed(group),group.risk === 'high' ? 'independent review required' : 'review required')
        group.status = 'verified'
        group.reasons = ['combined check pending']
        patches.set(group,patch)
        bases.set(group,base)
        accepted.push(group)
      }
    } catch (error) {
      block(group,error instanceof Stop ? error.message : 'verification environment failed')
    }
    persist(store,state)
  }
  if (!deliver || !accepted.length) return
  if (grants.write !== true) {
    for (const group of accepted) block(group,'write not authorized')
    return
  }

  async function combination(groups) {
    resources.combined = new Map()
    const receipt = {groups:groups.map(g => g.id),results:[],ok:false,at:new Date().toISOString()}
    state.combinations.push(receipt)
    try {
      const tree = compose(groups)
      receipt.digest = fingerprint(tree,live.index)
      // A later candidate must preserve the contracts of every prior
      // delivery, including tests carried only by an earlier group.
      const delivered = state.groups.filter(g => g.status === 'delivered')
      for (const group of [...delivered,...groups]) {
        const preserving = group.status === 'delivered'
        const before = preserving ? live.files : bases.get(group)
        if (preserving) {
          requireThat(group.changes.every(c => selected(state,c.path) && live.files.has(c.path)
            && live.files.get(c.path).hash !== c.before), 'delivered prerequisite missing or reverted')
        }
        const fixtures = readFixtures(store,state,group)
        const result = await examine(store,before,tree,group,grants,resources,fixtures,preserving)
        receipt.results.push({id:group.id,preserving,...result})
        if (!result.ok) return null
      }
      receipt.ok = true
      return tree
    } catch (e) {
      receipt.reason = e instanceof Stop ? e.message : 'combination unavailable'
      return null
    } finally { persist(store,state) }
  }

  let survivors = accepted
  let after = await combination(survivors)
  if (!after && survivors.length > 1) {
    survivors = []
    for (const group of accepted) {
      if (!available(state,group,survivors)) { block(group,'dependency excluded from combination'); continue }
      if (resources.remaining > 0 && await combination([...survivors,group])) survivors.push(group)
      else block(group,'combined check failed or budget exhausted')
    }
    if (survivors.length) after = await combination(survivors)
  }
  if (!after) {
    for (const group of survivors) block(group,'final combined check failed')
    return
  }
  const groups = survivors.map(g => g.id)
  const record = {groups,run:state.run,forbidden:state.forbidden,timestamp:new Date().toISOString()}
  state.phase = 'publishing'
  persist(store,state)
  try {
    publish(store,live,after,record,status => saveRollback(store,state,status))
  } catch (e) {
    if (e.recovery) trackRecovery(state,e.recovery)
    if (state.recovery?.action === 'manual') state.phase = 'recovery'
    for (const group of survivors) block(group,e instanceof Stop ? e.message : 'transaction failed, check recovery')
    return
  }
  const status = recover(store,txn => Object.assign(state,finalize(store,txn)))
  if (status.action === 'manual') trackRecovery(state,status)
}
