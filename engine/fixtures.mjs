import { join } from 'node:path'
import { rmSync } from 'node:fs'
import { atomic, requireThat } from './storage.mjs'
import { entry, permitted, readEntry } from './workspace.mjs'
import { runDir } from './records.mjs'

// Regression inputs are private evidence. Persist only the reference in the
// record. They never participate in composition or publication.
const slot = (group,item) => group.id + '-' + item.digest + '.fixture'

export function saveFixtures(store,state,group,files,fixtures = [],retained = []) {
  requireThat(Array.isArray(fixtures) && fixtures.length <= 12,'invalid verification fixtures')
  const paths = new Set()
  const items = fixtures.map(({path,source}) => {
    requireThat(permitted(path,state.forbidden) && /^(?:test_|test-|check_|measure_)[\w.-]+\.(?:[cm]?js|py)$/.test(path) &&
      !files.has(path) && !paths.has(path.toLowerCase()) && typeof source === 'string' && source.length && source.length <= 65536,
    'expected a distinct private check file')
    paths.add(path.toLowerCase())
    return {path,digest:entry(Buffer.from(source)).hash}
  })
  const result = [...retained]
  for (const [i,item] of items.entries()) {
    const prior = retained.find(f => f.path.toLowerCase() === item.path.toLowerCase())
    if (prior) requireThat(prior.digest === item.digest,'cannot replace an existing verification fixture')
    else {
      atomic(join(runDir(store,state),slot(group,item)),fixtures[i].source)
      result.push(item)
    }
  }
  requireThat(result.length <= 12,'too many private fixtures')
  return result
}

export function readFixtures(store,state,group) {
  return (group.fixtures || []).map(f => {
    requireThat(permitted(f.path,state.forbidden),'forbidden verification input')
    const content = readEntry(runDir(store,state),slot(group,f))
    requireThat(content?.hash === f.digest,'verification input changed')
    return {path:f.path,source:content.data.toString()}
  })
}

export function removeFixtures(store,state,group,keep = []) {
  for (const item of group.fixtures || []) {
    if (keep.some(k => k.digest === item.digest)) continue
    rmSync(join(runDir(store,state),slot(group,item)),{force:true})
  }
}
