import { hash, requireThat } from './storage.mjs'
import { permitted, safeName, sensitive } from './workspace.mjs'

export function id(value) {
  requireThat(typeof value === 'string' && /^[a-z][a-z0-9-]{0,47}$/.test(value) && !sensitive(value), 'invalid identifier')
  return value
}

export function prose(value) {
  requireThat(typeof value === 'string' && value.trim() && value.length <= 800 &&
    !/[\x00-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/.test(value) && !sensitive(value),
    'missing, sensitive or oversized description')
  return value.trim()
}

export function choice(value, allowed) {
  requireThat(allowed.includes(value), 'expected one of ' + allowed.join(', '))
  return value
}

export function validateZones(zones) {
  requireThat(Array.isArray(zones), 'expected path list')
  return [...new Set(zones.map(raw => {
    requireThat(typeof raw === 'string','expected path')
    const zone = raw.replaceAll('\\','/').replace(/^\.\/+/,'').replace(/\/+$/,'')
    requireThat(safeName(zone) && !sensitive(zone), 'unsafe zone, use a literal relative path')
    return zone
  }))]
}

export function finding(files, input) {
  const {path,line} = input
  requireThat(permitted(path) && files.has(path) && Number.isSafeInteger(line) && line > 0,'invalid evidence location')
  const item = files.get(path)
  const text = item.data.toString().split('\n')[line - 1]
  requireThat(text?.trim(), 'evidence must reference a nonempty source line')
  return {
    id:id(input.id), path, line, anchor:hash(text), source:item.hash, issue:prose(input.issue),
    severity:choice(input.severity ?? 'medium',['low','medium','high','critical']),
    confidence:choice(input.confidence ?? 'confirmed',['confirmed','likely','speculative']),
    benefit:choice(input.benefit ?? 'medium',['low','medium','high']),
    risk:choice(input.risk ?? 'low',['low','high']),
  }
}

const phases = {map:'map',audit:'audit',investigate:'audit',proposal:'audit',
  fix:'fix',repair:'fix',review:'fix',rework:'fix',verify:'verify',report:'report'}

function sum(events,key) {
  const known = events.filter(e => e[key] !== null)
  const status = !known.length ? 'unavailable' : known.length !== events.length ? 'partial' :
    key === 'microUsd' && known.some(e => e.estimated) ? 'estimated' : 'reported'
  const scale = key === 'microUsd' ? 1e6 : 1
  return {status,value:known.length ? known.reduce((total,e) => total + e[key],0) / scale : null}
}

export function costs(state) {
  const phases = {}, phaseStatus = {}
  for (const name of new Set(state.usage.map(e => e.phase))) {
    const phase = sum(state.usage.filter(e => e.phase === name),'microUsd')
    phases[name] = phase.value
    phaseStatus[name] = phase.status
  }
  const money = sum(state.usage,'microUsd')
  const tokens = sum(state.usage,'tokens')
  return {status:money.status,total:money.value,phases,phaseStatus,
    tokens:tokens.value,tokenStatus:tokens.status,stopped:state.stopped || null}
}

export function charge(state, input) {
  const event = id(input.event)
  requireThat(Object.hasOwn(phases,input.phase),'unknown budget phase')
  const phase = phases[input.phase]
  const {usd = null, tokens = null} = input
  requireThat(usd === null || (Number.isFinite(usd) && usd >= 0 && usd < 1e8), 'invalid cost')
  requireThat(tokens === null || (Number.isSafeInteger(tokens) && tokens >= 0), 'invalid tokens')
  const value = {event, phase, microUsd:usd === null ? null : Math.round(usd * 1e6), tokens, estimated:input.estimated === true}
  const old = state.usage.find(e => e.event === event)
  if (old) requireThat(JSON.stringify(old) === JSON.stringify(value),'conflicting charge event')
  else state.usage.push(value)
  const totals = costs(state)
  if (totals.phases[phase] >= 20) state.stopped ??= phase
  return costs(state)
}

export function registerAttempt(state, group, digest) {
  const attempts = state.attempts.filter(a => a.group === group)
  requireThat(!state.attempts.some(a => a.digest === digest), 'duplicate approach, recheck the existing patch')
  requireThat(attempts.length < state.maxRounds, 'repair round limit reached')
  requireThat(attempts.length < 2 || attempts.slice(-2).some(a => !['failed','rejected'].includes(a.result)), 'two stagnant rounds')
  state.attempts.push({group,digest,round:attempts.length + 1,result:'pending'})
}
