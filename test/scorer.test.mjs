import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { capabilities } from '../engine/runner.mjs'
import { fixture } from './support.mjs'

test('restricted benchmark runner fails closed or replays real JSONL with a separate filesystem and no network', async t => {
  const f = fixture(t)
  const entry = fileURLToPath(new URL('../benchmark/sandbox.mjs',import.meta.url))
  const run = path => spawnSync(process.execPath,[entry,path],{cwd:f.root,input:'{"in":1}\n',encoding:'utf8',timeout:15000})
  f.put('case.mjs',[
    "import fs from 'node:fs'",
    "if (fs.existsSync('/etc/passwd') || process.env.OPENAI_API_KEY) throw Error('scope')",
    "console.log(JSON.stringify({out:JSON.parse(fs.readFileSync(0)).in}))",
  ].join('\n'))
  f.put('case.py',[
    'import json, os, sys, socket',
    'assert not os.path.exists("/etc/passwd")',
    'try: socket.socket()',
    'except PermissionError: pass',
    'else: raise AssertionError()',
    'print(json.dumps({"out":json.load(sys.stdin)["in"]}))',
  ].join('\n'))
  const {restricted} = await capabilities()
  for (const path of ['case.mjs','case.py']) {
    const result = run(path)
    if (restricted) {
      assert.equal(result.status,0,result.stderr)
      assert.deepEqual(JSON.parse(result.stdout),{out:1})
    } else {
      assert.equal(result.status,125,result.stderr)
      assert.equal(result.stdout,'')
    }
  }
})
