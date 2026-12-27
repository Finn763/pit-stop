import { saveFixtures, removeFixtures } from './fixtures.mjs'
import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { atomic, requireThat } from './storage.mjs'
import { applyPatch, createPatch } from './patch.mjs'
import { choice, finding, id, prose, registerAttempt } from './policy.mjs'
import { ancestorsFor, copyPath, getGroup, originalFiles, patchPath, persist, runDir, withPatch } from './records.mjs'
import { entry, excludedPath, fingerprint, inventory, materialize, permitted } from './workspace.mjs'
import { extendChecks } from './acceptance.mjs'

export function selected(state,path) {
  return permitted(path,state.forbidden) && (!state.scope.length || state.scope.some(p => path === p || path.startsWith(p + '/')))
}

export function invalidateChildren(state,key) {
  for (const group of state.groups) {
    if (['discarded','delivered'].includes(group.status)) continue
    if (!ordered(state,group.depends).some(p => p.id === key)) continue
    group.status = 'candidate'
    group.reasons = ['dependency changed, recheck required']
    delete group.ticket
  }
}

export function record(state,files,data) {
  for (const item of data.findings || []) {
    const facts = finding(files,item)
    requireThat(selected(state,facts.path), 'outside investigation scope')
    const prior = state.findings.find(f => f.id === facts.id || (f.path === facts.path && f.anchor === facts.anchor && f.issue === facts.issue))
    if (!prior) state.findings.push(facts)
    else {
      requireThat(prior.issue === facts.issue && prior.path === facts.path && prior.anchor === facts.anchor, 'conflicting root cause')
      if (item.confidence && prior.confidence !== facts.confidence) {
        prior.confidence = facts.confidence
        const change = state.groups.find(g => g.id === prior.id)
        if (change && !['discarded','delivered'].includes(change.status)) {
          change.status = 'candidate'
          change.reasons = ['finding confidence changed']
          delete change.ticket
          delete change.review
          invalidateChildren(state,prior.id)
        }
      }
      if (facts.risk === 'high') {
        prior.risk = 'high'
        const group = state.groups.find(g => g.id === prior.id)
        if (group && group.risk !== 'high' && !['discarded','delivered'].includes(group.status)) {
          group.risk = 'high'
          group.status = 'candidate'
          group.reasons = ['risk escalated, independent review required']
          delete group.review
          delete group.ticket
          invalidateChildren(state,prior.id)
        }
      }
    }
  }
  for (const path of data.deep || []) {
    requireThat(files.has(path) && selected(state,path), 'invalid investigation path')
    if (!state.deep.includes(path)) state.deep.push(path)
  }
  for (const idea of data.ideas || []) {
    requireThat(state.ideas.length < 3 && state.findings.some(f => f.path === idea.path && f.line === idea.line), 'idea needs a finding anchor')
    state.ideas.push({path:idea.path,line:idea.line,idea:prose(idea.idea),probe:prose(idea.probe)})
  }
}

export function ordered(state,roots) {
  const visited = new Set()
  const result = []
  function visit(group) {
    if (visited.has(group.id)) return
    visited.add(group.id)
    for (const parent of group.depends) visit(getGroup(state,parent))
    result.push(group)
  }
  for (const key of roots) visit(getGroup(state,key))
  return result
}

export function inputs(store,state,depends) {
  const original = originalFiles(store,state)
  let files = original
  for (const group of ordered(state,depends)) {
    requireThat(group.status !== 'discarded','discarded dependency')
    files = applyPatch(store,withPatch(store,state,group),files,ancestorsFor(store,state,group,original))
  }
  return files
}

function dependencies(raw = []) {
  requireThat(Array.isArray(raw) && raw.length <= 64,'invalid dependencies')
  return [...new Set(raw.map(id))]
}

export function openDraft(store,state,data) {
  requireThat(!state.draft,'draft in progress')
  const depends = dependencies(data.depends)
  const files = inputs(store,state,depends)
  const name = 'draft-' + randomUUID()
  const workspace = join(runDir(store,state),name)
  materialize(files,workspace)
  state.draft = {name,depends,digest:fingerprint(files)}
  persist(store,state)
  return {run:state.run, workspace, depends}
}

// Revoking access changes the authorized projection. Switch both private
// trees together in the signed record, then remove the obsolete copies.
export function tighten(store,state,zones) {
  const fresh = zones.filter(zone => !state.forbidden.includes(zone))
  if (!fresh.length) return
  const active = state.mode === 'repair' && !state.closed
  const oldSource = active && copyPath(store,state)
  const oldDraft = state.draft && join(runDir(store,state),state.draft.name)
  const draft = oldDraft && inventory(oldDraft)
  state.forbidden.push(...fresh)
  if (oldSource) {
    const source = originalFiles(store,state)
    state.copyName = 'source-' + randomUUID()
    state.copyDigest = fingerprint(source,state.baseline.index)
    materialize(source,copyPath(store,state))
  }
  if (draft) {
    for (const path of draft.keys()) if (!permitted(path,state.forbidden)) draft.delete(path)
    state.draft.name = 'draft-' + randomUUID()
    materialize(draft,join(runDir(store,state),state.draft.name))
    const depends = ordered(state,state.draft.depends)
    const blocked = depends.some(g => g.changes.some(c => !permitted(c.path,state.forbidden)))
    state.draft.digest = blocked ? null : fingerprint(inputs(store,state,state.draft.depends))
    if (blocked) state.draft.reason = 'a draft prerequisite is now excluded'
  }
  for (const g of state.groups) if (!['discarded','delivered'].includes(g.status)) {
    delete g.ticket
    g.status = 'candidate'
    g.reasons = ['scope changed, recheck required']
  }
  state.deep = state.deep.filter(path => permitted(path,state.forbidden))
  persist(store,state)
  for (const dir of [oldSource,oldDraft]) if (dir) rmSync(dir,{recursive:true,force:true,maxRetries:3})
}

export function cancelDraft(store,state) {
  requireThat(state.draft,'no draft')
  const path = join(runDir(store,state),state.draft.name)
  delete state.draft
  persist(store,state)
  rmSync(path,{recursive:true,force:true,maxRetries:3})
}

function editFiles(base,edits) {
  requireThat(Array.isArray(edits) && edits.length <= 1000,'exact replacements required')
  const next = new Map(base)
  for (const {path,before,after} of edits) {
    requireThat(permitted(path) && typeof after === 'string','invalid edit')
    const old = next.get(path)
    if (before === null) {
      requireThat(!old,'new file already exists')
      next.set(path,entry(Buffer.from(after),process.platform === 'win32' ? 0o666 : 0o644))
      continue
    }
    requireThat(old && typeof before === 'string' && before,'missing source or original text')
    const source = old.data.toString()
    const at = source.indexOf(before)
    requireThat(at >= 0 && source.lastIndexOf(before) === at, 'original text must match exactly once')
    next.set(path,entry(Buffer.from(source.slice(0,at) + after + source.slice(at + before.length)),old.mode))
  }
  return next
}

export function propose(store,state,data,capture) {
  requireThat(Boolean(state.draft) === capture, capture ? 'open a draft first' : 'capture the active draft first')
  const key = id(data.id)
  const prior = state.groups.find(g => g.id === key)
  requireThat(!prior || prior.status === 'candidate','this group is already resolved')
  const depends = capture ? state.draft.depends : dependencies(data.depends)
  requireThat(!ordered(state,depends).some(g => g.id === key),'cyclic dependency')
  const base = inputs(store,state,depends)
  if (capture) requireThat(fingerprint(base) === state.draft.digest,'draft inputs changed')
  if (data.finding) record(state,base,{findings:[{...data.finding,id:key}]})
  const fact = state.findings.find(f => f.id === key)
  requireThat(fact?.confidence === 'confirmed','only confirmed findings qualify for repair')
  const edited = capture ? inventory(join(runDir(store,state),state.draft.name),state.forbidden) : editFiles(base,data.edits)
  const {diff,changes,digest,high,weakens} = createPatch(store,base,edited)
  if (capture) {
    requireThat(Array.isArray(data.paths) && data.paths.length === changes.length &&
      changes.every(c => data.paths.includes(c.path)),'declare exactly the draft paths changed')
  }
  requireThat(changes.every(c => selected(state,c.path)),'patch outside allowed scope')
  const startup = {excluded:new Set(state.excluded)}
  requireThat(changes.every(c => c.before || !excludedPath(startup,c.path)),'addition was excluded at startup')
  const risk = choice(data.risk ?? 'low',['low','high'])
  const group = {
    id:key,reason:prose(data.reason),kind:choice(data.kind,['bug','refactor','performance']),
    risk:high || fact.risk === 'high' || prior?.risk === 'high' ? 'high' : risk, impact:prior?.impact === 'unknown' ? 'unknown' : choice(data.impact ?? 'bounded',['bounded','unknown']),
    depends, dependencies:depends.map(k => getGroup(state,k).digest),
    baseline:fingerprint(base),digest,changes,weakens,checks:extendChecks(prior?.checks,data.checks),
    status:'candidate',reasons:['verification pending'],
  }
  if (data.noRepro) group.noRepro = prose(data.noRepro)
  if (data.selfReview && group.risk === 'low') group.review = {kind:'self',verdict:'approve',note:prose(data.selfReview)}
  registerAttempt(state,key,digest)
  if (depends.length) for (const item of changes) {
    if (item.before) atomic(join(runDir(store,state),item.before + '.ancestor'),base.get(item.path).data)
  }
  if (state.stopped) group.reasons = ['unverified at phase limit']
  group.fixtures = saveFixtures(store,state,group,edited,data.fixtures,prior?.fixtures)
  atomic(patchPath(store,state,group),diff)
  if (prior) {
    state.groups.splice(state.groups.indexOf(prior),1,group)
    invalidateChildren(state,key)
  }
  else state.groups.push(group)
  state.phase = 'fix'
  if (capture) cancelDraft(store,state)
  else persist(store,state)
  if (prior) {
    removeFixtures(store,state,prior,group.fixtures)
    rmSync(patchPath(store,state,prior),{force:true})
  }
  return group
}
