import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { operate } from '../engine/main.mjs';
import { capabilities, runCheck } from '../engine/runner.mjs';
import { fixture } from './support.mjs';

const python = process.platform === 'win32' ? 'python' : 'python3';
const suite = [python, '-m', 'unittest'];
const trusted = { execute: true, trusted: true, offline: true };
const unavailable = spawnSync(python, ['-ISB', '--version'], { windowsHide: true }).status !== 0;
const check = (...args) => ({ type: 'test', argv: [...suite, ...args] });

test('unittest cannot deliver a green suite that emptied the failing loop', { skip: unavailable }, async t => {
  const f = fixture(t, {
    'rows.py': 'values = [0]\n',
    'test_rows.py': `import rows, unittest
class Rows(unittest.TestCase):
    def test_positive(self):
        for value in rows.values:
            self.assertGreater(value, 0)
`,
  });
  const location = { project: f.root, home: f.home };
  const { run } = await operate('start', location);
  const options = { ...location, run, grants: { ...trusted, write: true } };
  await operate('submit', { ...options, data: {
    id: 'rows', kind: 'bug', reason: 'Remove the invalid row.', selfReview: 'Checked row values.',
    finding: { path: 'rows.py', line: 1, issue: 'Nonpositive row.' },
    edits: [{ path: 'rows.py', before: '[0]', after: '[]' }],
    checks: [{ argv: suite, scope: 'suite' }],
  } });
  const result = await operate('deliver', options);
  const evidence = result.groups[0].evidence;
  const { before, after } = evidence.checks[0];
  assert.deepEqual([before.status, before.tests, after.status, after.tests], ['failed', 1, 'passed', 1]);
  assert.deepEqual(result.summary.delivered, []);
  assert.deepEqual([before.assertions, after.assertions], [1, 0]);
  assert.equal(evidence.suite, false);
  assert.equal(f.read('rows.py'), 'values = [0]\n');
});

test('discovery counts only reached test assertions, excluding skips and expected failures', { skip: unavailable }, async t => {
  const f = fixture(t, {
    'app.py': 'def value():\n    assert True\n    return 2\n',
    'test_rows.py': `import unittest, app
assert True
class Rows(unittest.TestCase):
    def test_live(self):
        for n in range(app.value()):
            assert n >= 0
        self.assertEqual([1], [1])
    def test_later(self):
        assert True
        self.assertTrue(True)
        self.skipTest('later')
    @unittest.expectedFailure
    def test_known(self):
        assert True
        self.assertEqual(1, 2)
`,
  });
  const result = await runCheck(f.root, check('discover', '-v'), trusted);
  assert.deepEqual([result.status, result.tests, result.assertions], ['passed', 1, 3]);
});

test('unittest selectors preserve packages and count one-line native asserts only when reached', { skip: unavailable }, async t => {
  const f = fixture(t, {
    'cases/__init__.py': '',
    'cases/custom.py': `import unittest
from . import data
class Rows(unittest.TestCase):
    def test_row(self):
        for n in data.values: assert n > 0
    def test_other(self): self.assertEqual([2], [2])
`,
  });
  for (const [rows, status, count] of [['[0]', 'failed', 1], ['[]', 'passed', 0], ['[2,3]', 'passed', 2]]) {
    f.put('cases/data.py', 'values = ' + rows);
    const result = await runCheck(f.root, check('-q', 'cases.custom.Rows.test_row'), trusted);
    assert.deepEqual([result.status, result.tests, result.assertions], [status, 1, count]);
  }
  const file = await runCheck(f.root, check('cases/custom.py'), trusted);
  assert.deepEqual([file.status, file.tests, file.assertions], ['passed', 2, 3]);
});

test('unittest observes inherited assertions in a local mixin exactly once', { skip: unavailable }, async t => {
  const f = fixture(t, {
    'shared.py': `class Shared:
    def test_data(self):
        values = [2, 1]
        assert values.pop() == 1
        self.assertEqual(values, [2])
`,
    'test_child.py': `import unittest, shared
class Child(shared.Shared, unittest.TestCase): pass
`,
  });
  const result = await runCheck(f.root, check(), trusted);
  assert.deepEqual([result.status, result.tests, result.assertions], ['passed', 1, 2]);
});

test('unittest preserves local module precedence', { skip: unavailable }, async t => {
  const f = fixture(t, {
    'ast.py': 'raise ImportError("local ast")',
    'test_local.py': `import unittest, ast
class Case(unittest.TestCase):
    def test_local(self): self.assertTrue(True)
`,
  });
  const native = spawnSync(python, ['-B', '-s', '-E', '-m', 'unittest'], { cwd: f.root, env: f.env });
  assert.match(native.stderr.toString(), /local ast/);
  assert.equal((await runCheck(f.root, check(), trusted)).status, 'error');
});

test('unittest refuses interrupted observation', { skip: unavailable }, async t => {
  const f = fixture(t, {
    'test_partial.py': `import sys, unittest
class Case(unittest.TestCase):
    def test_partial(self):
        self.assertTrue(True)
        sys.setprofile(None)
`,
  });
  const incomplete = await runCheck(f.root, check(), trusted);
  assert.equal(incomplete.status, 'error');
  assert.equal(incomplete.assertions, undefined);
});

test('rootless unittest returns observed assertion counts through the existing channel', async t => {
  const info = await capabilities();
  if (!info.restrictedTools.python3) return t.skip(info.reason ?? 'Restricted Python unavailable');
  const f = fixture(t, {
    'test_live.py': `import unittest
class Case(unittest.TestCase):
    def test_live(self):
        assert True
        self.assertTrue(True)
`,
  });
  const result = await runCheck(f.root, check(), { execute: true });
  assert.deepEqual([result.backend, result.status, result.tests, result.assertions], ['rootless-runc', 'passed', 1, 2]);
});
