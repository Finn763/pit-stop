import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { plumbing, scratch } from './git.mjs'
import { hash, requireThat, Stop } from './storage.mjs'
import { entry, inventory, materialize, permitted, sensitive } from './workspace.mjs'

const suppression = /(?:\.(?:skip|only|todo)\b|xfail|(?:@|\[)(?:Disabled|Ignore|unittest\.skip|pytest\.mark\.skip|ts-(?:ignore|nocheck|expect-error))|--no-verify|eslint-disable|noqa|nolint|type:\s*ignore|pragma:\s*no cover|t\.Skip\(|\b(?:describe|it|test)\.fixme\b|istanbul ignore)/i
const assertions = /\b(?:assert\w*|expect|should|require\.Equal|verify|t\.Error\w*|fail|panic|raise AssertionError)\b/
const testPath = /(?:^|[./_-])(?:tests?|__tests__|specs?|__snapshots__)(?:[./_-]|$)|(?:Test|Spec)\.\w+$/
const criticalPath = /(?:^|[./_-])(?:auth\w*|acl|iam|access|permission\w*|policy|roles?|session|migrations?|storage|persist\w*|database|db|schema|serializ\w*|api|public|contracts?|package\.json|cargo\.toml|pyproject\.toml|go\.mod|.*lock)(?:[./_-]|$)|\.(?:sql|proto|graphql|d\.ts)$/i
const criticalLine = /\b(?:authoriz\w*|permissions?|isAdmin|canAccess|localStorage|indexedDB|CREATE TABLE|ALTER TABLE|GRANT|REVOKE)\b/i

function signatures(content) {
  const decl = /^\s*(?:(?:export|public|pub|protected|interface|type|class|def|func)\s+|(?:module\.)?exports(?:\.[\w$]+)?\s*=)[^{\n;]*/gm
  return [...content.matchAll(decl)].map(m => m[0].split('=>')[0].trim()).join('\n')
}

// A conservative floor. Only semantic review can identify indirect effects.
function inspect(changes, before, after, diff) {
  const altered = diff.split('\n').filter(line => /^[+-]/.test(line) && !/^(?:\+\+\+ |--- )/.test(line))
  const removed = altered.filter(line => line.startsWith('-'))
  const added = altered.filter(line => line.startsWith('+'))
  const high = changes.length > 5 || altered.length > 200 ||
    new Set(changes.map(c => c.path.includes('/') ? c.path.split('/')[0] : '.')).size > 2 ||
    altered.some(line => criticalLine.test(line)) ||
    changes.some(c => criticalPath.test(c.path) ||
      signatures(before.get(c.path)?.data.toString() || '') !== signatures(after.get(c.path).data.toString()))
  const weakens = added.some(line => suppression.test(line)) || removed.some(line => assertions.test(line)) ||
    changes.some(c => {
      if (/(?:^|\/)(?:\.?eslint\w*|\.?prettier\w*|jest\.config|vitest\.config|pytest\.ini|tox\.ini|tsconfig|\.?ruff\.toml)/i.test(c.path)) return true
      if (testPath.test(c.path) && c.before) {
        // Existing test lines must remain in order, with no new early exit.
        let i = 0
        const old = before.get(c.path).data.toString().split('\n')
        for (const line of after.get(c.path).data.toString().split('\n')) {
          if (line === old[i]) i++
          else if (/\b(?:return|exit|skip|pass|ignore)\b|\/\*|'''|"""/i.test(line)) return true
        }
        return i < old.length
      }
      return /(?:^|\/)package\.json$/.test(c.path) && altered.some(line => /"scripts"|"test\w*"|"lint\w*"/i.test(line))
    })
  return { high, weakens }
}

export function createPatch(store, base, edited) {
  const before = new Map()
  const after = new Map()
  const changes = []
  for (const path of base.keys()) requireThat(edited.has(path), 'file deletion is forbidden')
  for (const [path,next] of edited) {
    const old = base.get(path)
    requireThat(permitted(path), 'unsafe patch path')
    if (old) {
      requireThat(old.mode === next.mode, 'mode changes are forbidden')
      if (old.hash === next.hash) continue
      before.set(path,old)
    }
    requireThat(old || next.data.length, 'empty addition')
    after.set(path,next)
    changes.push({path, before:old?.hash ?? null, after:next.hash, mode:next.mode})
  }
  requireThat(changes.length && changes.length <= 256, 'empty or oversized group')
  return scratch(store,dir => {
    const {run} = plumbing(store,dir)
    materialize(before,join(dir,'a'))
    materialize(after,join(dir,'b'))
    const diff = run(['diff','--no-index','--no-prefix','--text','--no-ext-diff','--no-textconv','--no-color','--','a','b'], {allowed:[1]}).toString()
    requireThat(diff && diff.length < 8_388_608 && !sensitive(diff), 'sensitive or oversized patch')
    return { changes, diff, digest:hash(diff), ...inspect(changes,before,after,diff) }
  })
}

// Replay only engine-created, authenticated deltas. Never use git apply in
// the user's checkout. Both the preimage and the result are byte-checked.
export function applyPatch(store, group, files, original = new Map()) {
  requireThat(hash(group.diff) === group.digest && !sensitive(group.diff), 'patch integrity failure')
  const inputs = new Map()
  for (const change of group.changes) {
    const {path,before,mode} = change
    const item = files.get(path)
    if (!before) {
      requireThat(!item, 'new path conflict')
      continue
    }
    const source = item?.hash === before ? item : original.get(path)
    requireThat(item?.mode === mode && source?.hash === before, 'source conflict')
    inputs.set(path,source)
  }
  return scratch(store,dir => {
    const { run } = plumbing(store,dir)
    const tree = join(dir,'result')
    materialize(inputs,tree)
    run(['apply','--whitespace=nowarn','--directory=result','-'], { input:group.diff })
    const patched = inventory(tree)
    requireThat(patched.size === group.changes.length, 'unexpected patch output')
    const output = new Map(files)
    for (const {path,before,after,mode} of group.changes) {
      const item = patched.get(path)
      requireThat(item?.hash === after, 'patch did not reproduce approved bytes')
      const live = files.get(path)
      if (!before || live.hash === before) output.set(path,{...item,mode})
      else {
        writeFileSync(join(dir,'live'),live.data)
        writeFileSync(join(dir,'base'),inputs.get(path).data)
        writeFileSync(join(dir,'update'),item.data)
        let merged
        try { merged = run(['merge-file','-p','--','live','base','update']) }
        catch { throw new Stop('three-way merge conflict') }
        requireThat(hash(merged) !== live.hash, 'change already present')
        output.set(path,entry(merged,mode))
      }
    }
    return output
  })
}
