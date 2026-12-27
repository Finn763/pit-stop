import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { readFileSync, readdirSync } from 'node:fs'
import { entry, sensitive, permitted } from '../engine/workspace.mjs'
import { fixture, buggy } from './support.mjs'
import { prose } from '../engine/policy.mjs'

test('credential sweep handles a large minified source within a bounded worker lifetime', () => {
  const engine = new URL('../engine/workspace.mjs',import.meta.url).href
  const script = `
    import {sensitive} from '${engine}'
    const line = 'a'.repeat(512 * 1024)
    const references = 'const token = process.env.TOKEN;'.repeat(16 * 1024)
    process.exitCode = sensitive(line + '@') || sensitive(references) ||
      !sensitive(line + '\\nTOKEN=local-canary-here') ? 1 : 0
  `
  const result = spawnSync(process.execPath,['--input-type=module','-e',script],{timeout:3000,killSignal:'SIGKILL',windowsHide:true})
  assert.equal(result.status,0,result.error?.message || result.stderr.toString())
})

test('short, quoted and template credentials cannot become prose, file content or diff context', () => {
  for (const text of [
    'const password = `demo`', 'passphrase: `a${suffix}`', 'token=x', 'DB_PASSWORD=42',
    'pwd: ab', 'access_token: a1', 'refreshToken = "x"', 'private_key: "abc"',
    'client_secret: abc', 'api-key = q', 'Authorization: Bearer xy', 'Basic YTpi',
    'token=ab;', 'API_KEY=aa.bb','TOKEN=secret-value', 'PASSWORD=password123', 'PASSWORD=secret',
    'const passPhrase = "it\'s short"', 'const dbPassword = `\nline\n`',
    '{"passphrase":"x"}', 'secret_key: abc', 'accessKeyId: "abc"', 'session_id: "abc"',
  ]) {
    assert.ok(sensitive(text), text)
    assert.ok(sensitive('@@ -1 +1 @@\n-' + text + '\n+ok\n'), text)
    assert.throws(() => entry(Buffer.from(text)), /sensitive/)
    if (!text.includes('\n')) assert.throws(() => prose(text), /sensitive/)
  }
})

test('ordinary JS identifiers, references and comparisons remain usable', () => {
  for (const source of [
    'const token = process.env.API_TOKEN', 'let password = getPassword()', 'const token = nextToken;',
    'const password = user.password', 'if (token === undefined) return', 'token => token.trim()',
    'const empty = {password: "", token: null}', 'function parse(token: string) {}',
    'const options = { token: request.token, password: password }', 'const tokenizer = "word"',
    'const lexToken = readToken(input)', 'const token = `${process.env.TOKEN}`',
    'const token = tokens[i]', 'const countingToken = false', 'Basic usage of this module',
    'const slug = "task-processing-queue"', 'const message = "risk-classification"',
    'const name = "npm_config_user_agent"', 'const expr = token == null',
  ]) assert.equal(sensitive(source), false, source)
})

test('a credential cannot enter a saved copy, patch, ancestor or run record', async t => {
  const { operate } = await import('../engine/main.mjs')
  const marker = 'fixture-private-value'
  const secret = 'const password = `' + marker + '`'
  const f = fixture(t, {...buggy, 'settings.js':secret})
  const location = {project:f.root, home:f.home}
  const {run,project} = await operate('start',location)
  const options = {...location,run}
  const data = {
    id:'offset',kind:'bug',reason:'Correct the offset.',
    finding:{path:'calc.js',line:5,issue:'Wrong result.'},
    edits:[{path:'calc.js',before:'value + 1',after:'value + 2'}],
  }
  await assert.rejects(operate('submit',{...options,data:{...data,reason:secret}}), /sensitive/)
  await assert.rejects(operate('submit',{...options,data:{...data,edits:[
    {path:'calc.js',before:'// keep',after:secret},
  ]}}), /sensitive/)
  await operate('submit',{...options,data})
  const dir = join(f.home,'.pit-stop','state',project)
  function check() {
    const files = readdirSync(dir,{recursive:true,withFileTypes:true}).filter(f => f.isFile())
    for (const file of files) assert.ok(!readFileSync(join(file.parentPath,file.name)).includes(marker))
    return files.map(f => f.name)
  }
  assert.ok(check().some(name => name.endsWith('.patch')))
  await operate('close',options)
  assert.ok(check().some(name => name.endsWith('.ancestor')))
})

test('skip high-risk files and recognize common secrets and private addresses without exposing matched text', () => {
  for (const name of ['.env.test','.envrc','a/.netrc','config/secrets.yaml','.ssh/known_hosts','key.p12','x/.git-credentials',
    'config/key.pem','x/.config/gcloud/access_tokens.db','x/.npmrc','local/.aws/config','host/.authinfo','wallet.kdbx',
    '.github/workflows/build.yaml','deploy/ids.jks','service-account.json','settings/credentials.json']) assert.equal(permitted(name),false,name)
  for(const text of ['X-API-Key: pretendsecret','Basic abcdef01234==','token = "private-only"','email: test.person@example.test',
    'clientSecret = "demo-secret"', 'Bearer abcdefg123456789','NPM_TOKEN=demoSecretHere','secret: abc12345678',
    'redis://user:password@private','C:\\Users\\someone\\work','/home/person/project','10.3.0.2',
    '-----BEGIN OPENSSH PRIVATE KEY-----','npm_' + 'x'.repeat(36), 'api_key = "xy"', 'pwd: "canary-value"']) {
    assert.ok(sensitive(text))
    assert.throws(()=>prose(text),e => !e.message.includes(text))
  }
})
