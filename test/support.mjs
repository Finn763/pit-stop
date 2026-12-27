import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'

export function fixture(t, initial = {}) {
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'pit-stop-')))
  t.after(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }))
  const root = join(tmp, 'project with spaces')
  const home = join(tmp, 'home')
  mkdirSync(root)
  mkdirSync(home)
  const env = { ...process.env, USERPROFILE: home, HOME: home, GIT_CONFIG_NOSYSTEM: '1' }
  for (const key of Object.keys(env)) if (/^GIT_(DIR|WORK_TREE|INDEX_FILE|OBJECT_|CONFIG_(COUNT|KEY|VALUE))/.test(key)) delete env[key]
  function git(...args) {
    return execFileSync('git', ['-c', 'core.autocrlf=false', ...args], { cwd: root, env, encoding: 'utf8' })
  }
  function put(file, data, location = root) {
    const name = join(location, file)
    mkdirSync(dirname(name), { recursive: true })
    writeFileSync(name, data)
  }
  const read = (file, location = root) => readFileSync(join(location, file), 'utf8')
  git('init', '-q')
  for (const [name, content] of Object.entries(initial)) put(name, content)
  return { root, home, tmp, env, read, put, git }
}

export const buggy = {
  'calc.js': 'const value = 1\n// keep\n// middle\n// gap\nexports.answer = () => value + 1\n',
  'test.js': "const assert = require('node:assert/strict')\nassert.equal(require('./calc').answer(), 3)\n",
}
