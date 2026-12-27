import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { capabilities, runCheck } from '../engine/runner.mjs';

const trusted = { execute: true, trusted: true, network: true, build: false, install: false };
const check = (argv, type = 'test') => ({ argv, type });
const script = check(['node', 'test.js']);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

async function project(t, files = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'pit-runner-'));
  t.after(() => rm(dir, { force: true, recursive: true, maxRetries: 3 }));
  for (const [name, source] of Object.entries(files)) await writeFile(join(dir, name), source);
  return dir;
}

function installed(tool, cwd) {
  const env = {
    PATH: process.env.PATH, HOME: cwd, USERPROFILE: cwd, APPDATA: cwd, LOCALAPPDATA: cwd,
    GOTOOLCHAIN: 'local', GOPROXY: 'off', GOSUMDB: 'off', GOENV: 'off', GOWORK: 'off',
    ...(process.platform === 'win32' && { SystemRoot: process.env.SystemRoot }),
  };
  const args = tool === 'go' ? ['version'] : ['--version'];
  return spawnSync(tool, args, { env, cwd, windowsHide: true, timeout: 5000 }).status === 0;
}

function expectStatus(result, status) {
  assert.equal(result.status, status, JSON.stringify(result));
  assert.ok(Number.isSafeInteger(result.durationMs) && result.durationMs >= 0);
  assert.match(result.digest, /^[0-9a-f]{64}$/);
  assert.ok(result.code === null || Number.isInteger(result.code));
  if (status === 'blocked') assert.equal(result.code, null);
  if (status !== 'passed') assert.ok(result.reason);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
}

test('authorization comes only from explicit boolean grants and precedes launch', async t => {
  const cwd = await project(t, { 'test.js': "require('fs').writeFileSync('ran', 'yes')" });
  for (const grants of [undefined, {}, { trusted: true }, { ...trusted, execute: 'true' },
    Object.create(trusted), { ...trusted, restricted: 'true' }, { ...trusted, execute: false }]) {
    expectStatus(await runCheck(cwd, { ...script, execute: true }, grants), 'blocked');
  }
  for (const type of ['build', 'install']) {
    expectStatus(await runCheck(cwd, { ...script, type }, trusted), 'blocked');
  }
  for (const network of [false, true]) {
    expectStatus(await runCheck(cwd, { ...script, network: true }, { ...trusted, network }), 'blocked');
  }
  assert.equal(existsSync(join(cwd, 'ran')), false);
});

test('rejects command substitution, interpreter escapes, dangerous verbs and invalid checks', async t => {
  const mark = "require('fs').writeFileSync('ran', 'yes')";
  const cwd = await project(t, {
    'test.js': mark, 'build.js': mark, 'publish.js': mark, 'npm-cli.js': mark, 'npm.js': mark,
  });
  for (const argv of [
    [], 'node test.js', ['node', null], ['sh', '--version'], ['cmd.exe', '/?'],
    ['node', '-e', mark], ['node', '--eval=' + mark], ['node', '--require', './test.js'],
    ['node', '--test', '--import=./test.js'], ['node', '--test', '--test-only'],
    ['node', '--test-reporter-destination=ran', '--test'], ['node', '-p', '0'],
    ['node', '--inspect', 'test.js'], ['node', 'build.js'], ['node', 'publish.js'],
    ['node', 'npm-cli.js', 'install'], ['node', 'npm.js'], ['node', 'node_modules/tool/main.js'],
    ['node', '.git/check.js'], ['node', 'test.js', '&&', 'echo'],
    ['node', 'test.js', '--publish'], ['node', 'test.js', 'https://example.invalid'],
    ['node', 'test.js;echo'], ['node', '../test.js'], ['node', join(cwd, 'test.js')],
    ['./node', 'test.js'], ['python', '-c', 'pass'], ['python', '-m', 'http.server', '--help'],
    ['python', '-m', 'pip', '--version'], ['python', 'setup.py'], ['npm', 'run', 'build', '--help'],
    ['npx', '--version'], ['git', '--version'], ['curl', '--version'], ['make', '--version'],
  ]) {
    expectStatus(await runCheck(cwd, check(argv), trusted), 'blocked');
  }
  for (const invalid of [null, {}, { ...script, type: 'other' }, { ...script, network: 'false' },
    ...[0, -1, NaN, 1.5, 2 ** 31].map(timeoutMs => ({ ...script, timeoutMs }))]) {
    expectStatus(await runCheck(cwd, invalid, trusted), 'blocked');
  }
  assert.equal(existsSync(join(cwd, 'ran')), false);
});

test('private home is deleted and the child receives a clean environment', async t => {
  const cwd = await project(t, { 'test.js': `
    const { env } = process;
    const fs = require('fs');
    if (env.PIT_RUNNER_CANARY || env.NODE_OPTIONS || env.NODE_TEST_CONTEXT ||
        (process.platform === 'win32' && (env.APPDATA !== env.HOME || env.LOCALAPPDATA !== env.HOME)) ||
        !env.HOME || env.HOME !== env.USERPROFILE || env.TMPDIR !== env.HOME ||
        require('os').homedir() !== env.HOME || env.HOME === process.cwd()) process.exit(2);
    fs.writeFileSync('home', env.HOME);
    fs.writeFileSync(require('path').join(env.HOME, 'cache'), 'scratch');
    process.stdout.write('private input');
    process.stderr.write('private diagnostic');
  ` });
  const old = process.env.PIT_RUNNER_CANARY;
  process.env.PIT_RUNNER_CANARY = 'dummy';
  t.after(() => {
    if (old === undefined) delete process.env.PIT_RUNNER_CANARY;
    else process.env.PIT_RUNNER_CANARY = old;
  });
  for (const type of ['test', 'probe']) {
    const result = await runCheck(cwd, { ...script, type }, trusted);
    expectStatus(result, 'passed');
    assert.equal(result.code, 0);
    assert.equal(result.backend, 'trusted-local');
    assert.equal(result.digest, digest('private inputprivate diagnostic'));
    assert.equal(existsSync(await readFile(join(cwd, 'home'), 'utf8')), false);
    assert.ok(!JSON.stringify(result).includes('private'));
    assert.ok(!JSON.stringify(result).includes(JSON.stringify(cwd).slice(1, -1)));
  }
});

test('symlinked check directories cannot escape the workspace', async t => {
  const cwd = await project(t);
  const outside = await project(t, { 'test.js': "require('fs').writeFileSync('ran', '')" });
  await symlink(outside, join(cwd, 'link'), 'junction');
  expectStatus(await runCheck(cwd, check(['node', 'link/test.js']), trusted), 'blocked');
  assert.equal(existsSync(join(cwd, 'ran')), false);
});

test('preserves byte-exact evidence and distinguishes reproducible failures from run errors', async t => {
  const cwd = await project(t, { 'test.js': `
    process.stdout.write(Buffer.from([0, 255, 10]));
    process.exitCode = 1;
  ` });
  const result = await runCheck(cwd, script, trusted);
  expectStatus(result, 'failed');
  assert.equal(result.code, 1);
  assert.equal(result.digest, digest(Buffer.from([0, 255, 10])));
  assert.equal((await runCheck(cwd, script, trusted)).digest, result.digest);
  await writeFile(join(cwd, 'test.js'), "require('node:assert').fail('private diagnostic')");
  expectStatus(await runCheck(cwd, script, trusted), 'failed');
  await writeFile(join(cwd, 'test.js'), "require('./private-missing')");
  for (const run of [script, check(['node', '--test', 'test.js']), check(['node', 'private-missing.js'])]) {
    const error = await runCheck(cwd, run, trusted);
    expectStatus(error, 'error');
    assert.ok(!JSON.stringify(error).includes('private'));
  }
  await writeFile(join(cwd, 'test.js'), 'const broken = ;');
  expectStatus(await runCheck(cwd, script, trusted), 'error');
});

test('node test counts exclude skipped tests and empty runs cannot pass', async t => {
  const cwd = await project(t);
  const suite = check(['node', '--test']);
  expectStatus(await runCheck(cwd, suite, trusted), 'error');
  const file = join(cwd, 'test.js');
  const skipped = "require('node:test')('pending', {skip:true}, () => {});\n";
  await writeFile(file, skipped);
  expectStatus(await runCheck(cwd, suite, trusted), 'error');
  await writeFile(file, skipped + "require('node:test')('live', () => {});");
  const pass = await runCheck(cwd, check(['node', '--test', 'test.js']), trusted);
  expectStatus(pass, 'passed');
  assert.equal(pass.tests, 1);
  await writeFile(file, "require('node:test')('red', () => require('node:assert').fail());");
  const fail = await runCheck(cwd, suite, trusted);
  expectStatus(fail, 'failed');
  assert.equal(fail.tests, 1);
  await writeFile(file, "console.log('0 tests')");
  expectStatus(await runCheck(cwd, script, trusted), 'error');
});

test('runner errors, inconsistent summaries and missing tests cannot become baseline failures', async t => {
  const cwd = await project(t);
  for (const source of [
    "throw Error('private runtime error')", "process.exitCode = 2", "console.log('Tests: 0')",
    "console.log('TAP version 13\\n1..0')", "console.log('# tests 0\\n# pass 1\\n# fail 0')",
    "console.log('Ran 1 test in 0.01s\\n\\nFAILED (failures=1)')",
  ]) {
    await writeFile(join(cwd, 'test.js'), source);
    expectStatus(await runCheck(cwd, script, trusted), 'error');
  }
});

test('plain Python and unittest report counts, failures, empty discovery and import errors', async t => {
  const python = process.platform === 'win32' ? 'python' : 'python3';
  const cwd = await project(t);
  if (!installed(python, cwd)) return t.skip('Python unavailable');
  const suite = check([python, '-m', 'unittest']);
  expectStatus(await runCheck(cwd, suite, trusted), 'error');
  const file = join(cwd, 'test.py');
  const source = `import unittest
class Test(unittest.TestCase):
    def test_one(self): self.assertTrue(True)
    def test_two(self): self.assertTrue(True)
if __name__ == '__main__': unittest.main()
`;
  await writeFile(file, source);
  for (const run of [suite, check([python, 'test.py'])]) {
    const result = await runCheck(cwd, run, trusted);
    expectStatus(result, 'passed');
    assert.equal(result.tests, 2);
  }
  await writeFile(file, source.replace('assertTrue(True)', 'assertTrue(False)'));
  expectStatus(await runCheck(cwd, suite, trusted), 'failed');
  await writeFile(file, 'import private_missing');
  expectStatus(await runCheck(cwd, suite, trusted), 'error');
  await writeFile(file, source.replace('class Test', '@unittest.skip("fixture")\nclass Test'));
  expectStatus(await runCheck(cwd, suite, trusted), 'error');
  await writeFile(file, 'raise RuntimeError("fixture")');
  expectStatus(await runCheck(cwd, check([python, 'test.py']), trusted), 'error');
  await writeFile(file, 'assert False');
  expectStatus(await runCheck(cwd, check([python, 'test.py']), trusted), 'failed');
  assert.equal(existsSync(join(cwd, '__pycache__')), false);
});

test('interpreters cannot come from the original project even for a separate check directory', async t => {
  const cwd = await project(t, { 'test.js': "console.log('unreachable')", 'test.py': 'pass' });
  const projectRoot = await project(t, { [process.platform === 'win32' ? 'python.exe' : 'python']: '' });
  const previous = process.env.PATH;
  const alias = join(await project(t), 'alias');
  await symlink(projectRoot, alias, 'junction');
  try {
    process.env.PATH = projectRoot;
    expectStatus(await runCheck(cwd, check(['python', 'test.py']), { ...trusted, projectRoot }), 'blocked');
    expectStatus(await runCheck(cwd, script, { ...trusted, projectRoot: dirname(process.execPath) }), 'blocked');
    process.env.PATH = alias;
    expectStatus(await runCheck(cwd, check(['python', 'test.py']), { ...trusted, projectRoot }), 'blocked');
  } finally {
    process.env.PATH = previous;
  }
});

test('local Go runs package tests with a private cache and offline settings', async t => {
  const empty = await project(t);
  if (!installed('go', empty)) return t.skip('Go unavailable');
  const error = await runCheck(empty, check(['go', 'test']), trusted);
  expectStatus(error, 'error');
  assert.ok(error.code > 0);
  assert.notEqual(error.digest, digest(''));
  const cwd = await project(t, {
    'go.mod': 'module fixture\n\ngo 1.20\n',
    'offline_test.go': `package fixture
import ("os"; "testing")
func TestOffline(t *testing.T) {
  for key, value := range map[string]string{"GOPROXY":"off","GOTOOLCHAIN":"local","GOSUMDB":"off","GOVCS":"*:off","GOENV":"off"} {
    if os.Getenv(key) != value { t.Fatal(key) }
  }
  if err := os.WriteFile("cache", []byte(os.Getenv("GOCACHE")), 0600); err != nil { t.Fatal(err) }
}
`,
  });
  const run = { ...check(['go', 'test', './...']), timeoutMs: 120_000 };
  const result = await runCheck(cwd, run, trusted);
  expectStatus(result, 'passed');
  assert.equal(result.tests, 1);
  assert.equal(existsSync(await readFile(join(cwd, 'cache'), 'utf8')), false);
  for (const argv of [['go', 'test', '-exec=sh'], ['go', 'test', 'example.invalid/pkg'], ['go', 'get', '--help']]) {
    expectStatus(await runCheck(cwd, check(argv), trusted), 'blocked');
  }
});

test('only finite numeric stdout produces a measurement', async t => {
  const cwd = await project(t);
  for (const value of ['-1.25e2', '0', '1ms', '', '1\n2', 'NaN', '0xff', '1e999']) {
    await writeFile(join(cwd, 'measure.js'), `console.error('321');console.log(` + JSON.stringify(value) + ')');
    const result = await runCheck(cwd, check(['node', 'measure.js'], 'measure'), trusted);
    if (value === '-1.25e2' || value === '0') {
      expectStatus(result, 'passed');
      assert.equal(result.metric, Number(value));
    } else {
      expectStatus(result, 'error');
      assert.equal(result.metric, undefined);
    }
  }
});

test('output is bounded across streams and timeouts terminate the whole process tree', async t => {
  const cwd = await project(t, { 'test.js': "process.stderr.write('x'.repeat(2**21))" });
  const loud = await runCheck(cwd, script, trusted);
  expectStatus(loud, 'error');
  assert.match(loud.reason, /output/i);
  await writeFile(join(cwd, 'child.js'), "setTimeout(() => require('fs').writeFileSync('late', 'yes'), 1400)");
  await writeFile(join(cwd, 'test.js'), `
    require('child_process').spawn(process.execPath, ['child.js'], {stdio: 'ignore'});
    require('fs').writeFileSync('started', 'yes');
    setInterval(() => {}, 1000);
  `);
  const timeout = await runCheck(cwd, { ...script, timeoutMs: 750 }, trusted);
  expectStatus(timeout, 'timeout');
  assert.ok(existsSync(join(cwd, 'started')));
  await delay(1500);
  assert.equal(existsSync(join(cwd, 'late')), false);
});

test('normal exits also clean up surviving children and their inherited pipes', async t => {
  const cwd = await project(t, {
    'child.js': "setTimeout(() => require('fs').writeFileSync('late', 'yes'), 600)",
    'test.js': "require('child_process').spawn(process.execPath, ['child.js'], {stdio:'inherit'}).unref()",
  });
  expectStatus(await runCheck(cwd, script, trusted), 'passed');
  await delay(800);
  assert.equal(existsSync(join(cwd, 'late')), false);
});

test('restricted execution is live-probed, mandatory for unknown projects, builds and installs', async t => {
  const outside = await project(t, { 'outside': 'host-only marker' });
  const cwd = await project(t, { 'test.js': `
    const fs = require('fs');
    const assert = require('assert');
    assert.equal(process.platform, 'linux');
    assert.ok(fs.readFileSync('/proc/net/dev', 'utf8').trim().split('\\n').slice(2)
      .every(row => row.trimStart().startsWith('lo:')));
    assert.match(fs.readFileSync('/proc/self/status', 'utf8'), /NoNewPrivs:\\s+1/);
    assert.match(fs.readFileSync('/proc/self/status', 'utf8'), /CapEff:\\s+0+\\n/);
    const limits = fs.readFileSync('/proc/self/limits', 'utf8');
    for (const label of ['processes', 'address space', 'open files', 'cpu time', 'file size']) {
      assert.match(limits, new RegExp('Max ' + label + '\\\\s+\\\\d+\\\\s+\\\\d+'));
    }
    assert.ok(fs.existsSync('/input/test.js'));
    assert.throws(() => fs.accessSync('/input/test.js', fs.constants.W_OK), {code: 'EROFS'});
    assert.ok(!fs.existsSync('/etc/passwd'));
    assert.ok(!fs.existsSync('.env'));
    assert.ok(!fs.existsSync(` + JSON.stringify(join(outside, 'outside')) + `));
    fs.writeFileSync('artifact', 'inside');
    process.stdout.write('isolated');
  `, '.env': 'dummy fixture' });
  const info = await capabilities();
  assert.equal(typeof info.restricted, 'boolean');
  assert.ok(info.backend || info.reason);
  if (process.env.PIT_STOP_REQUIRE_RESTRICTED === '1') assert.equal(info.restricted, true, info.reason);
  if (process.platform !== 'linux') assert.equal(info.restricted, false);
  for (const [type, grants] of [
    ['test', { execute: true, trusted: false }],
    ['test', { ...trusted, restricted: true }],
    ['build', { ...trusted, build: true }],
    ['install', { ...trusted, install: true }],
  ]) {
    const result = await runCheck(cwd, { ...script, type }, grants);
    expectStatus(result, info.restricted ? 'passed' : 'blocked');
    if (info.restricted) {
      assert.equal(result.backend, info.backend);
      assert.equal(result.digest, digest('isolated'));
    }
    assert.equal(existsSync(join(cwd, 'artifact')), false);
  }
  assert.equal(await readFile(join(outside, 'outside'), 'utf8'), 'host-only marker');
});

test('offline build and install tools run only with a real backend and leave no artifacts', async t => {
  const cwd = await project(t, {
    'package.json': JSON.stringify({ name: 'example', version: '1.0.0', scripts: { build: 'node build.js' } }),
    'build.js': "require('fs').writeFileSync('built', 'yes'); console.log('build complete')",
  });
  for (const [type, argv] of [['build', ['npm', 'run', 'build']], ['install', ['npm', 'install']]]) {
    const run = check(argv, type);
    expectStatus(await runCheck(cwd, run, trusted), 'blocked');
    const result = await runCheck(cwd, run, { ...trusted, [type]: true });
    const required = process.env.PIT_STOP_REQUIRE_RESTRICTED === '1';
    if (required || result.status !== 'blocked') expectStatus(result, 'passed');
    assert.equal(existsSync(join(cwd, 'built')), false);
    assert.equal(existsSync(join(cwd, 'package-lock.json')), false);
  }
});

test('restricted suites, failures and termination preserve evidence without a local fallback', async t => {
  const info = await capabilities();
  if (!info.restricted) return t.skip(info.reason);
  const grants = { execute: true };
  const cwd = await project(t, { 'test.js': "console.error('red'); process.exitCode = 1" });
  const failure = await runCheck(cwd, script, grants);
  expectStatus(failure, 'failed');
  assert.equal(failure.digest, digest('red\n'));
  await writeFile(join(cwd, 'test.js'), "require('node:test')('one', () => {})");
  const suite = await runCheck(cwd, check(['node', '--test']), grants);
  expectStatus(suite, 'passed');
  assert.equal(suite.tests, 1);
  if (existsSync('/usr/bin/python3')) {
    await writeFile(join(cwd, 'test.py'), 'import unittest\nclass Test(unittest.TestCase):\n def test_it(self): self.assertTrue(True)');
    const python = await runCheck(cwd, check(['python3', '-m', 'unittest', 'discover']), grants);
    expectStatus(python, 'passed');
    assert.equal(python.tests, 1);
  }
  await writeFile(join(cwd, 'test.js'), "process.stdout.write('x'.repeat(2**21))");
  expectStatus(await runCheck(cwd, script, grants), 'error');
  await writeFile(join(cwd, 'test.js'), "setInterval(() => {}, 1000)");
  expectStatus(await runCheck(cwd, { ...script, timeoutMs: 500 }, grants), 'timeout');
  await writeFile(join(cwd, 'test.js'), "console.log('unreachable')");
  await symlink(cwd, join(cwd, 'loop'));
  expectStatus(await runCheck(cwd, script, grants), 'blocked');
});
