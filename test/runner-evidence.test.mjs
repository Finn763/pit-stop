import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { capabilities, runCheck } from '../engine/runner.mjs';
import { sandbox } from '../engine/runner-sandbox.mjs';

const trusted = { execute: true, trusted: true, network: true };
const restricted = { execute: true };
const python = process.platform === 'win32' ? 'python' : 'python3';
const digest = data => createHash('sha256').update(data).digest('hex');
const check = (...argv) => ({ argv, type: 'test' });

async function project(t, files = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'runner evidence-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  for (const [name, source] of Object.entries(files)) await writeFile(join(dir, name), source);
  return dir;
}

function installed(cwd) {
  return spawnSync(python, ['-B', '-s', '-E', '--version'], { cwd, windowsHide: true }).status === 0;
}

async function available(t) {
  const info = await capabilities();
  if (process.env.PIT_STOP_REQUIRE_RESTRICTED === '1') assert.equal(info.restricted, true, info.reason);
  if (!info.restricted) t.skip(info.reason);
  return info.restricted;
}

for (const [name, command, file, source] of [
  ['TAP', check('node', '--test'), 'test.mjs', `
    import test from 'node:test';
    import assert from 'node:assert/strict';
    test('private case', () => assert.equal(123, VALUE, 'private detail\\nduration_ms: VALUE'));
  `],
  ['plain Node', check('node', 'test.js'), 'test.js', "require('assert').strictEqual(123, VALUE, 'private detail')"],
  ['unittest', check(python, '-m', 'unittest'), 'test_it.py', `import unittest
class Test(unittest.TestCase):
    def test_it(self): self.assertEqual(123, VALUE, "private detail")
`],
  ['plain Python', check(python, 'check.py'), 'check.py', 'assert False, "private detail VALUE"'],
]) {
  test(name + ' failure comparison ignores the scratch directory and timing but keeps assertion details', async t => {
    if (command.argv[0] === python && !installed(await project(t))) return t.skip('Python unavailable');
    async function fail(value) {
      const dir = await project(t, { [file]: source.replaceAll('VALUE', value) });
      const result = await runCheck(dir, command, trusted);
      assert.equal(result.status, 'failed');
      assert.doesNotMatch(JSON.stringify(result), /private|runner evidence/);
      return result;
    }
    const a = await fail(456), repeat = await fail(456), changed = await fail(457);
    assert.match(a.failureDigest, /^[a-f0-9]{64}$/);
    assert.notEqual(a.digest, repeat.digest);
    assert.equal(a.failureDigest, repeat.failureDigest);
    assert.notEqual(a.failureDigest, changed.failureDigest);
  });
}

test('a failed binary stream keeps exact bytes and arbitrary timing-like diagnostics', async t => {
  const cwd = await project(t);
  for (const byte of [254, 255]) {
    const value = 'duration_ms: 12.45\n# duration_ms 1.25\n';
    await writeFile(join(cwd, 'check.js'), `process.stdout.write(Buffer.from([${byte}]));
      process.stderr.write(${JSON.stringify(value)}); process.exitCode = 1`);
    const result = await runCheck(cwd, check('node', 'check.js'), trusted);
    assert.equal(result.status, 'failed');
    assert.equal(result.digest, digest(Buffer.concat([Buffer.from([byte]), Buffer.from(value)])));
    assert.equal(result.failureDigest, result.digest);
  }
});

test('explicit Python -B is accepted for a script only', async t => {
  const cwd = await project(t, { 'check.py': 'import sys\nassert sys.dont_write_bytecode' });
  if (!installed(cwd)) return t.skip('Python unavailable');
  for (const args of [['-B', '-c', 'pass'], ['-B', '-B', 'check.py'], ['-B', 'check.py', 'x']]) {
    assert.equal((await runCheck(cwd, check(python, ...args), trusted)).status, 'blocked');
  }
  const result = await runCheck(cwd, check(python, '-B', 'check.py'), trusted);
  assert.equal(result.status, 'passed');
  assert.equal(result.assertions, 1);
});

test('Node discovery gives no credit to a file whose generated cases disappeared', async t => {
  const cwd = await project(t, {
    'test.cjs': `const test = require('node:test'), assert = require('node:assert/strict');
      for (const n of require('./rows.json')) test('row', () => assert(n > 0));`,
  });
  for (const [rows, status] of [['[-1]', 'failed'], ['[]', 'error'], ['[1]', 'passed']]) {
    await writeFile(join(cwd, 'rows.json'), rows);
    const result = await runCheck(cwd, check('node', '--test'), trusted);
    assert.equal(result.status, status, JSON.stringify(result));
    assert.equal(result.tests, rows === '[]' ? undefined : 1);
    assert.equal(result.assertions, rows === '[]' ? undefined : 1);
  }
  await writeFile(join(cwd, 'rows.json'), '[]');
  await writeFile(join(cwd, 'plain.test.mjs'), "import assert from 'node:assert/strict'; assert.equal(1, 1)");
  const mixed = await runCheck(cwd, check('node', '--test'), trusted);
  assert.equal(mixed.status, 'passed');
  assert.equal(mixed.tests, 1);
  assert.equal(mixed.assertions, 1);
});

test('Node discovery requires observation even for a successfully loaded script', async t => {
  const cwd = await project(t, { 'test.js': "require('node:assert').ok(true); process.removeAllListeners('exit')" });
  const result = await runCheck(cwd, check('node', '--test'), trusted);
  assert.equal(result.status, 'error');
});

test('discovery preserves plain assertion scripts with unterminated diagnostics', async t => {
  const cwd = await project(t, {
    'test.cjs': "process.stderr.write('diagnostic'); require('node:assert').ok(true)",
  });
  const result = await runCheck(cwd, check('node', '--test', 'test.cjs'), trusted);
  assert.equal(result.status, 'passed', JSON.stringify(result));
  assert.equal(result.assertions, 1);
});

test('node:test bookkeeping and skipped cases never count as user assertions', async t => {
  const source = `const test = require('node:test'), assert = require('node:assert/strict');
    test('rows', () => { for (const n of require('./rows.json')) assert(n > 0) });
    test.skip('later', () => assert.fail());`;
  const cwd = await project(t, { 'check.cjs': source });
  for (const [rows, status, assertions] of [['[]', 'passed', 0], ['[-1]', 'failed', 1], ['[1]', 'passed', 1]]) {
    await writeFile(join(cwd, 'rows.json'), rows);
    for (const fixture of [undefined, { path: 'test_rows.cjs', source }]) {
      const result = await runCheck(cwd, check('node', fixture?.path ?? 'check.cjs'), trusted, fixture);
      assert.equal(result.status, status, JSON.stringify(result));
      assert.equal(result.assertions, assertions);
    }
  }
});

test('node:test context assertions still count when the reporter is excluded', async t => {
  if (!t.assert?.ok) return t.skip('TestContext.assert unavailable');
  const cwd = await project(t, {
    'test.cjs': "require('node:test')('one', t => t.assert.ok(true))",
  });
  for (const command of [check('node', '--test'), check('node', 'test.cjs')]) {
    const result = await runCheck(cwd, command, trusted);
    assert.equal(result.status, 'passed');
    assert.equal(result.assertions, 1);
  }
});

test('Python observation preserves native local imports for scripts and private checks', async t => {
  const source = 'import ast\nassert callable(ast.parse)\n';
  const cwd = await project(t, { 'ast.py': 'parse = None', 'check.py': source });
  if (!installed(cwd)) return t.skip('Python unavailable');
  const native = spawnSync(python, ['-B', '-s', '-E', 'check.py'], { cwd, windowsHide: true });
  assert.equal(native.status, 1);
  assert.match(native.stderr.toString(), /AssertionError/);
  for (const fixture of [undefined, { path: 'test_ast.py', source }]) {
    const result = await runCheck(cwd, check(python, fixture?.path ?? 'check.py'), trusted, fixture);
    assert.equal(result.status, 'failed');
    assert.equal(result.assertions, 1);
  }
});

test('unittest expected failures supply no positive coverage alone or alongside a pass', async t => {
  const cwd = await project(t);
  if (!installed(cwd)) return t.skip('Python unavailable');
  for (const live of [false, true]) {
    await writeFile(join(cwd, 'test_cases.py'), `import unittest
class Cases(unittest.TestCase):
    @unittest.expectedFailure
    def test_known(self): self.assertEqual(4, 5)
    @unittest.skip('later')
    def test_later(self): pass
    ${live ? 'def test_live(self): self.assertTrue(True)' : ''}
if __name__ == '__main__': unittest.main()
`);
    for (const command of [check(python, '-m', 'unittest'), check(python, 'test_cases.py')]) {
      const result = await runCheck(cwd, command, trusted);
      assert.equal(result.status, live ? 'passed' : 'error', JSON.stringify(result));
      assert.equal(result.tests, live ? 1 : undefined);
      if (live && command.argv.length === 2) assert.equal(result.assertions, 1);
    }
  }
});

test('plain Python observes unittest method calls without counting unittest internals', async t => {
  const cwd = await project(t);
  if (!installed(cwd)) return t.skip('Python unavailable');
  for (const [value, status, count] of [[1, 'failed', 1], [0, 'passed', 0], [2, 'passed', 1]]) {
    await writeFile(join(cwd, 'check.py'), `import unittest
class Test(unittest.TestCase):
    def test_value(self):
        n = ${value}
        if n: self.assertEqual([n], [2])
if __name__ == '__main__': unittest.main()
`);
    const result = await runCheck(cwd, check(python, 'check.py'), trusted);
    assert.equal(result.status, status);
    assert.equal(result.tests, 1);
    assert.equal(result.assertions, count);
  }
});

test('plain Python failures hash the same bytes as the original interpreter traceback', async t => {
  const cwd = await realpath(await project(t, { 'check.py': 'assert 1 == 2, "private detail"' }));
  if (!installed(cwd)) return t.skip('Python unavailable');
  const native = spawnSync(python, ['-B', '-s', '-E', 'check.py'], {
    cwd, windowsHide: true, env: {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: cwd, USERPROFILE: cwd,
      APPDATA: cwd, LOCALAPPDATA: cwd, NO_COLOR: '1', LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8',
    },
  });
  assert.equal(native.status, 1);
  const result = await runCheck(cwd, check(python, 'check.py'), trusted);
  assert.equal(result.status, 'failed');
  assert.equal(result.digest, digest(Buffer.concat([native.stdout, native.stderr])));
});

test('worker threads and forks cannot inherit the parent assertion channel', async t => {
  const cwd = await project(t, {
    'child.js': "require('node:assert').ok(true)",
    'check.js': `
      const { Worker } = require('node:worker_threads');
      new Worker('./child.js');
      require('node:child_process').fork('./child.js');
      require('node:assert').ok(true);
    `,
  });
  const result = await runCheck(cwd, check('node', 'check.js'), trusted);
  assert.equal(result.status, 'passed');
  assert.equal(result.digest, digest(''));
  assert.equal(result.assertions, 1);
});

test('missing observation cannot become a successful check or a comparable failure', async t => {
  const cwd = await project(t, { 'check.js': `
    process.stdout.write('assertions=99');
    process.removeAllListeners('exit');
    process.exitCode = Number(require('./value.json'));
  ` });
  for (const code of [0, 1]) {
    await writeFile(join(cwd, 'value.json'), String(code));
    const result = await runCheck(cwd, check('node', 'check.js'), trusted);
    assert.equal(result.status, 'error');
    assert.equal(result.digest, digest('assertions=99'));
    assert.equal(result.assertions, undefined);
    assert.equal(result.failureDigest, undefined);
  }
});

test('timing-like assertion messages remain distinct in real TAP output', async t => {
  const cwd = await project(t);
  const fail = async value => {
    await writeFile(join(cwd, 'test.js'), `require('node:test')('one', () => {
      require('node:assert').fail('private\\n---\\nduration_ms: ${value}')
    })`);
    const result = await runCheck(cwd, check('node', '--test'), trusted);
    assert.equal(result.status, 'failed');
    return result.failureDigest;
  };
  assert.notEqual(await fail(12), await fail(15));
});

for (const [name, executable, file, source] of [
  ['CommonJS', 'node', 'check.cjs', `
    const assert = require('node:assert/strict');
    const n = require('./value.json');
    if (n) assert.equal(n, 2, 'private diagnostic');
  `],
  ['ESM', 'node', 'check.mjs', `
    import { strictEqual } from 'node:assert';
    import { readFileSync } from 'node:fs';
    const n = Number(readFileSync('value.json'));
    if (n) strictEqual(n, 2, 'private diagnostic');
  `],
  ['Python', python, 'check.py', `n = int(open('value.json').read())
if n: assert n == 2, "private diagnostic"
`],
]) {
  test(name + ' records actual failed, skipped and passing assertions in an unchanged script', async t => {
    const cwd = await project(t, { [file]: source });
    if (executable === python && !installed(cwd)) return t.skip('Python unavailable');
    for (const [value, status, count] of [[1, 'failed', 1], [0, 'passed', 0], [2, 'passed', 1]]) {
      await writeFile(join(cwd, 'value.json'), String(value));
      const result = await runCheck(cwd, check(executable, file), trusted);
      assert.equal(result.status, status);
      assert.equal(result.assertions, count);
      assert.doesNotMatch(JSON.stringify(result), /private/);
      if (!value) assert.equal(result.digest, digest(''));
    }
  });
}

test('only an authorized exact fixture command can reach private source', async t => {
  const cwd = await project(t, { 'existing.js': "require('fs').writeFileSync('ran', '')" });
  const path = 'test_private.js';
  const fixture = { path, source: "require('fs').writeFileSync('ran', '')" };
  const run = check('node', path);
  for (const invalid of [check('node', 'existing.js'), check('node', './' + path),
    check('node', '--test'), check('node', '--test', path), check(process.execPath, path),
    check('node', '-e', fixture.source), check('node', path, 'extra'), check(python, path),
    { ...run, type: 'probe' }, { ...run, type: 'build' }, { ...run, type: 'install' }]) {
    const result = await runCheck(cwd, invalid, { ...trusted, build: true, install: true }, fixture);
    assert.equal(result.status, 'blocked');
  }
  for (const name of ['../test_out.js', '-e', '--test', 'existing.js']) {
    assert.equal((await runCheck(cwd, check('node', name), trusted, { ...fixture, path: name })).status, 'blocked');
  }
  assert.equal((await runCheck(cwd, { ...run, execute: true }, {}, fixture)).status, 'blocked');
  assert.equal((await runCheck(cwd, { ...run, fixture }, trusted)).status, 'error');
  assert.deepEqual(await readdir(cwd), ['existing.js']);
});

for (const [name, grants] of [['local', trusted], ['restricted', restricted]]) {
  test(name + ' private checks import project modules without appearing on disk or in evidence', async t => {
    if (grants === restricted && !await available(t)) return;
    const cwd = await project(t, { 'app.cjs': 'module.exports = 7', 'app.py': 'value = 7' });
    const inputs = [
      ['node', 'test_private.cjs', `const assert = require('assert');
        assert(!require('fs').existsSync('test_private.cjs'));
        assert.strictEqual(require('./app.cjs'), 7);
        process.stdout.write(Buffer.from([255, 0, 10]));`],
      ['node', 'test_private.mjs', `import value from './app.cjs';
        import assert from 'node:assert/strict';
        import { existsSync } from 'node:fs';
        assert(!existsSync('test_private.mjs'));
        assert.equal(value, 7);
        process.stdout.write(Buffer.from([255, 0, 10]));`],
    ];
    if (installed(cwd)) inputs.push([python, 'test_private.py', `import os, sys, app
assert not os.path.exists('test_private.py')
assert app.value == 7
sys.stdout.buffer.write(bytes([255, 0, 10]))`]);
    for (const [exe, path, source] of inputs) {
      const run = check(exe, path);
      const result = await runCheck(cwd, run, grants, { path, source });
      assert.equal(result.status, 'passed');
      assert.equal(result.assertions, 2);
      assert.equal(result.digest, digest(Buffer.from([255, 0, 10])));
      assert.equal(result.backend, grants === trusted ? 'trusted-local' : 'rootless-runc');
      const fail = await runCheck(cwd, run, grants, {
        path, source: source.replace('7', '8') + '\n# private source'.replace('#', exe === python ? '#' : '//'),
      });
      assert.equal(fail.status, 'failed');
      assert.equal(fail.assertions, 2);
      assert.doesNotMatch(JSON.stringify(fail), /private|app\.|assert\./);
      const metric = await runCheck(cwd, { ...run, type: 'measure' }, grants, {
        path, source: exe === python ? 'import app\nprint(app.value)' : 'console.log(7)',
      });
      assert.equal(metric.metric, 7);
      assert.equal(metric.assertions, undefined);
      assert.deepEqual(await readdir(cwd), ['app.cjs', 'app.py']);
    }
    assert.equal((await runCheck(cwd, check('node', '--test'), grants)).status, 'error');
  });
}

test('restricted scoring still receives detached stdin bytes independently of fixtures', async t => {
  if (!await available(t)) return;
  const cwd = await project(t, { 'score.mjs': "import fs from 'node:fs'; process.stdout.write(fs.readFileSync(0))" });
  const input = Buffer.from('{"value":1}\n{"value":2}\n');
  const result = await sandbox([cwd], ['node', 'score.mjs'], 5000, input);
  assert.equal(result.code, 0);
  assert.deepEqual(result.stdout, input);
  assert.equal(result.stderr.length, 0);
});

test('trusted local runs require host authorization and report best-effort process cleanup', async t => {
  const cwd = await project(t, { 'test.js': "require('node:assert').ok(true)" });
  const run = { ...check('node', 'test.js'), offline: true, grants: trusted };
  const base = { execute: true, trusted: true };
  const info = await capabilities();
  for (const grants of [base, { ...base, network: false, offline: false }]) {
    const result = await runCheck(cwd, run, grants);
    assert.equal(result.status, info.restricted ? 'passed' : 'blocked');
    assert.notEqual(result.backend, 'trusted-local');
  }
  for (const grants of [{ ...base, offline: 'true' }, Object.assign(Object.create({ offline: true }), base)]) {
    assert.equal((await runCheck(cwd, run, grants)).status, 'blocked');
  }
  for (const grants of [trusted, { ...base, offline: true }]) {
    const result = await runCheck(cwd, run, grants);
    assert.equal(result.backend, 'trusted-local');
    assert.equal(result.processIsolation, 'best-effort');
  }
});

test('trusted local Node loads project modules without resolving an ambient parent dependency', async t => {
  const parent = await project(t);
  const cwd = join(parent, 'project');
  await mkdir(cwd);
  const ambient = join(parent, 'node_modules', 'ambient-fixture');
  await mkdir(ambient, { recursive: true });
  await writeFile(join(ambient, 'index.js'), 'module.exports = 42');
  await writeFile(join(cwd, 'local.cjs'), 'module.exports = 7');
  await writeFile(join(cwd, 'check.cjs'), `
    const assert = require('node:assert/strict');
    assert.equal(require('./local.cjs'), 7);
    assert.throws(() => require('ambient-fixture'));
  `);
  const result = await runCheck(cwd, check('node', 'check.cjs'), trusted);
  assert.equal(result.status, 'passed');
  assert.equal(result.assertions, 2);
});

test('capabilities distinguish live restricted interpreters, npm and unsupported Go', async () => {
  const info = await capabilities();
  assert.equal(info.restrictedTools.node, info.restricted);
  assert.equal(info.restrictedTools.go, false);
  for (const tool of ['python', 'python3', 'npm']) {
    assert.equal(typeof info.restrictedTools[tool], 'boolean');
    if (!info.restricted || process.env.PIT_STOP_REQUIRE_RESTRICTED === '1') {
      assert.equal(info.restrictedTools[tool], info.restricted);
    }
  }
});

test('preparation rejects unsupported commands, check types and missing grants before execution', async t => {
  const cwd = await project(t, { 'check.js': "require('fs').writeFileSync('ran', '')" });
  const run = { ...check('node', 'check.js'), prepare: 'npm-ci', install: true };
  assert.equal((await runCheck(cwd, run, trusted)).status, 'blocked');
  for (const invalid of [{ prepare: 'npm' }, { prepare: null }, { type: 'probe' }, { type: 'measure' },
    { type: 'install', argv: ['npm', 'install'] }, { type: 'build', argv: ['npm', 'run', 'build'] }]) {
    assert.equal((await runCheck(cwd, { ...run, ...invalid }, { ...trusted, install: true })).status, 'blocked');
  }
  assert.deepEqual(await readdir(cwd), ['check.js']);
});

test('restricted npm preparation feeds only the following test or build, skips install scripts and fails closed', async t => {
  if (!await available(t)) return;
  const grants = { ...trusted, install: true, build: true };
  const dependencies = { local: 'file:vendor' };
  const cwd = await project(t, {
    'package.json': JSON.stringify({ name: 'example', version: '1.0.0', dependencies,
      scripts: { preinstall: 'exit 42', build: 'node check.js' } }),
    'check.js': "require('node:assert').strictEqual(require('local'), 123); process.stdout.write('checked')",
  });
  await mkdir(join(cwd, 'vendor'));
  await writeFile(join(cwd, 'vendor/package.json'), JSON.stringify({ name: 'local', version: '1.0.0' }));
  await writeFile(join(cwd, 'vendor/index.js'), 'module.exports = 123');
  const run = { ...check('node', 'check.js'), prepare: 'npm-ci' };
  const failure = await runCheck(cwd, run, grants);
  assert.equal(failure.status, 'error');
  assert.match(failure.reason, /prepar/i);
  assert.doesNotMatch(JSON.stringify(failure), /package-lock|vendor|npm ERR/);
  await writeFile(join(cwd, 'package-lock.json'), JSON.stringify({
    lockfileVersion: 3, packages: { '': { dependencies }, vendor: { name: 'local', version: '1.0.0' },
      'node_modules/local': { resolved: 'vendor', link: true } },
  }));
  for (const prepare of ['npm-ci', 'npm-install']) {
    const result = await runCheck(cwd, { ...run, prepare }, grants);
    assert.equal(result.status, 'passed', JSON.stringify(result));
    assert.equal(result.backend, 'rootless-runc');
    assert.equal(result.digest, digest('checked'));
    assert.equal(result.assertions, 1);
    const build = await runCheck(cwd, { type: 'build', argv: ['npm', 'run', 'build'], prepare }, grants);
    assert.equal(build.status, 'passed', JSON.stringify(build));
    const fixture = { path: 'test_local.cjs', source: "require('assert').equal(require('local'), 123)" };
    const privateRun = await runCheck(cwd, { ...check('node', fixture.path), prepare }, grants, fixture);
    assert.equal(privateRun.status, 'passed');
    assert.equal(privateRun.assertions, 1);
    assert.deepEqual(await readdir(cwd), ['check.js', 'package-lock.json', 'package.json', 'vendor']);
  }
  assert.equal((await runCheck(cwd, check('node', 'check.js'), restricted)).status, 'error');
});
