import test from 'node:test'
import assert from 'node:assert/strict'
import { operate } from '../engine/main.mjs'
import { fixture } from './support.mjs'

const scan = `const result = []
  for (const value of values) {
    if (!result.includes(value)) result.push(value)
  }
  return result`
const indexed = 'return [...new Set(values)]'
const unique = body => `export function unique(values) {
  ${body}
}
`
const labels = `import { unique } from './unique.mjs'
const separator = ', '

export function labels(values) {
  const items = unique(values)
  return items.join(separator)
}
`
const caller = {argv:['node','caller.mjs'],scope:'callers'}
const measure = {argv:['node','elapsed.mjs'],type:'measure',unit:'ms',better:'lower'}

function median(samples) {
  assert.equal(samples.length,3)
  assert.ok(samples.every(ms => Number.isFinite(ms) && ms > 0))
  return samples.toSorted((a,b) => a - b)[1]
}

for (const [name,before,after,faster] of [
  ['delivers faster deduplication with a behavior-preserving refactor',scan,indexed,true],
  ['keeps slower deduplication pending while delivering the refactor',indexed,scan,false],
]) test(name,async t => {
  const f = fixture(t,{
    'unique.mjs':unique(before),
    'labels.mjs':labels,
    'caller.mjs':`import assert from 'node:assert/strict'
import { labels } from './labels.mjs'
assert.equal(labels(Object.freeze(['pear','apple','pear','lime'])), 'pear / apple / lime')
assert.equal(labels([]), '')`,
    'elapsed.mjs':`import assert from 'node:assert/strict'
import { unique } from './unique.mjs'
const ids = Array.from({length:10000}, (_,i) => i)
const input = ids.concat(ids)
const start = performance.now()
const result = unique(input)
const elapsed = performance.now() - start
assert.deepEqual(result, ids)
console.log(elapsed)`,
  })
  const location = {project:f.root,home:f.home}
  const {run} = await operate('start',location)
  const grants = {trusted:true,execute:true,network:true,write:true}
  const act = (action,data) => operate(action,{...location,run,grants,data})
  await act('submit',{
    id:'dedup',kind:'performance',checks:[caller,measure],
    finding:{path:'unique.mjs',line:2,issue:'Deduplication dominates large label lists.'},
    reason:'Reduce time spent removing duplicate values.',selfReview:'First occurrence order is preserved.',
    edits:[{path:'unique.mjs',before,after}],
  })
  const binding = 'const items = unique(values)\n  return items.join(separator)'
  const direct = 'return unique(values).join(separator)'
  await act('submit',{
    id:'labels',kind:'refactor',checks:[caller],
    finding:{path:'labels.mjs',line:5,issue:'Single-use binding for the unique values.'},
    reason:'Join the result directly.',selfReview:'The same separator is used.',
    edits:[{path:'labels.mjs',before:binding,after:direct}],
  })
  // The caller expects the user's new separator, including on the live baseline.
  const edited = labels.replace("', '","' / '")
  f.put('labels.mjs',edited)
  // A review/verification pass and final delivery must tolerate normal
  // timing variation while checking the same workload and direction again.
  if (faster) {
    const first = await act('verify')
    assert.equal(first.groups.find(g => g.id === 'dedup').status,'verified')
  }
  const {summary,verifications,combinations,groups} = await act('deliver')
  if (faster) assert.equal(groups.find(g => g.id === 'dedup').review.verifiedAt,verifications[0].at)
  const expected = faster ? ['dedup','labels'] : ['labels']
  assert.deepEqual(summary.delivered,expected,JSON.stringify(summary.blockers))
  assert.deepEqual(summary.candidates,faster ? [] : ['dedup'])
  if (!faster) assert.deepEqual(summary.blockers[0].reasons,['no measured improvement'])
  const combined = combinations.at(-1)
  assert.ok(combined.ok)
  assert.deepEqual(verifications.map(r => r.id),faster ? ['dedup','labels','dedup','labels'] : ['dedup','labels'])
  assert.deepEqual(combined.results.map(r => r.id),expected)
  for (const result of [...verifications,...combined.results]) {
    const [behavior,timing] = result.checks
    assert.equal(behavior.status,'passed')
    for (const receipt of [behavior.before,behavior.after]) {
      assert.equal(receipt.status,'passed')
      assert.ok(receipt.assertions >= 2)
    }
    if (result.id !== 'dedup') continue
    const stage = combined.results.includes(result) ? 'combined' : 'isolated'
    const {measurement} = timing
    assert.equal(measurement.unit,'ms')
    const oldMs = median(measurement.before)
    const newMs = median(measurement.after)
    t.diagnostic(`${stage} median ${oldMs.toFixed(3)} → ${newMs.toFixed(3)} ms`)
    assert.ok(faster ? newMs < oldMs : newMs > oldMs)
  }
  assert.equal(f.read('unique.mjs'),unique(indexed))
  assert.equal(f.read('labels.mjs'),edited.replace(binding,direct))
})
