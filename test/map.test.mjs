import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyIntent, mapProject } from '../engine/map.mjs';

test('only a direct invocation defaults to repair', () => {
  for (const text of [
    'pit-stop', '/pit-stop', '$pit-stop ./packages/ui', 'Run pit-stop on this repo',
    'Please run pit-stop', '请运行 pit-stop', '进站',
  ]) assert.equal(classifyIntent(text), 'repair', text);
  for (const text of [
    '', 'look around', 'what is pit-stop?', 'How do I run pit-stop?',
    'Look at the pit-stop README', 'pit-stop --help', 'explain this fix',
    'suggest a fix', 'How would you improve it?', 'a refactor plan', '如何修复？',
    '请给出改进建议', '讨论一下重构方案', '修复了吗？',
  ]) assert.equal(classifyIntent(text), 'audit', text);
});

test('diagnostic language overrides invocation in either language', () => {
  for (const text of [
    'pit-stop audit', 'Check this project with pit-stop', '/pit-stop analyze the repo',
    'run a pit-stop analysis', 'pit-stop review', 'pit-stop health check',
    '项目体检', 'pit-stop 检查一下', '用 pit-stop 分析项目', '请用 pit-stop 审计代码',
    'review the fixes', 'pit-stop check if the fix works', '检查修复是否有效',
  ]) assert.equal(classifyIntent(text), 'audit', text);
});

test('a positive repair request can include an audit', () => {
  for (const text of [
    'fix', 'Repair this project', 'please improve the codebase', 'refactor the project',
    'Audit and FIX the bugs', 'check then repair', '/pit-stop audit-and-fix',
    'Analyze this, then refactor it', 'review and improve the repo', 'clean up tech debt',
    '改进项目', '请全面重构', '先检查再修复', '审计并自动修复', 'pit-stop 体检后优化项目',
  ]) assert.equal(classifyIntent(text), 'repair', text);
});

test('a restriction vetoes repair regardless of clause order', () => {
  for (const text of [
    'pit-stop --read-only', 'Read only, then fix', 'fix it in read-only mode',
    'audit only and repair', 'just check and fix', 'fix, but do not make changes',
    'Check and don’t fix anything', 'never refactor', 'improve this without editing files',
    'PIT-STOP --no-fix', 'fix bugs, no writes', 'repair, dry run only',
    'pit-stop 只读，修复错误', '不要改代码，检查并修复', '请先别修复',
    '仅检查并修复', '修复，但禁止写回', '先体检，暂不自动修复', '分析并修复，不动文件',
    '只给出修复建议', 'read-only 模式，检查并修复', '只读，audit and fix',
  ]) assert.equal(classifyIntent(text), 'audit', text);
});

test('requests for plans, explanations and conditional approval are not repair grants', () => {
  for (const text of [
    'pit-stop fix suggestions only', 'fix plan for the parser', 'audit and fix recommendations',
    'how can I check and fix the error?', 'explain how to audit and fix things',
    'Can pit-stop fix this?', 'pit-stop fix?', 'audit and fix only after my approval',
    'fix, but leave the code unchanged', 'repair with zero edits', 'fix nothing',
    'inspect only, then repair', 'analysis only; please refactor', 'only analyze and improve',
    'Do a read_only audit and fix', 'fix bugs, do n’t write', 'repair, but refrain from editing',
    '请自动修复，但保留原样', '检查并修复，不能修改任何文件', '仅做分析，先修复',
    '先检查，等我确认后再修复', '能否检查并修复？', '分析如何检查并修复这个问题',
    '请修复问题，但不允许变更文件', '检查并修复，先不落盘', '检查并修复，禁止写入',
  ]) assert.equal(classifyIntent(text), 'audit', text);
});

test('explicit requests include common command syntax and bilingual conjunctions', () => {
  for (const text of [
    'Run pit-stop to repair this repo', 'use pit-stop to improve the code', 'pit-stop --repair',
    'Please audit + fix', 'audit & fix', 'check, then fix it', 'audit; refactor this module',
    'pit-stop: fix the issue', 'pit-stop, please repair', '请用 pit-stop 修复问题',
    '检查并且改进', '体检、修复问题', '帮我检查和修复代码', '请检查并进行重构',
    '请帮忙修复这个项目', '请把这个项目重构一下', '请执行 pit-stop', '进站吧',
  ]) assert.equal(classifyIntent(text), 'repair', text);
});

test('examples, unresolved choices and future approval cannot authorize a mixed request', () => {
  for (const text of [
    'Should I audit and fix now?', 'Can you explain what to check and fix here?',
    'Is it safe to audit and fix the repository?', 'what should I check and fix next?',
    'audit and fix if I approve', 'check and repair after I confirm',
    'Example: audit and fix', 'show me the command to audit and fix',
    'fix.js', 'fix-issue.md', 'read\u200b-only, audit and fix', '仅限检查，修复所有问题',
    '请先确认再修复', '先分析，等我同意再修复', '示例：检查并修复', '只出报告，检查并修复',
  ]) assert.equal(classifyIntent(text), 'audit', text);
  for (const text of [
    'pit-stop --max-rounds 2', '/pit-stop src', '$pit-stop . --max-rounds 2',
    '请执行一次 pit-stop', '对项目进行重构', 'please check and fix what you find',
  ]) assert.equal(classifyIntent(text), 'repair', text);
});

function inventory(content, options) {
  return mapProject(Object.keys(content), { read: path => content[path], ...options });
}

test('nested workspaces have unique owners and only inventory paths escape manifests', () => {
  const project = {
    'package.json': '{"workspaces":["packages/*"]}',
    'packages/core/package.json': '{"name":"@local/secret-name","main":"src/public.ts"}',
    'packages/core/src/public.ts': 'export const value = "hidden-source"',
    'packages/app/package.json': JSON.stringify({
      name: 'app', bin: { tool: './cli.mjs', invalid: '../unlisted' },
      dependencies: { '@local/secret-name': 'workspace:*', external: 'hidden-version' },
      scripts: { postinstall: 'untrusted' },
    }),
    'packages/app/cli.mjs': 'import { value } from "@local/secret-name"',
    'packages/app/lib.js': 'const core = require("../core/src/public")',
    'packages/app/test/cli.test.mjs': 'import "../cli.mjs"',
    'packages/app/tools/package.json': '{invalid-manifest',
    'packages/app/tools/index.js': '',
  };
  const result = inventory(project);
  const owners = new Map(result.modules.map(m => [m.path, m]));
  assert.equal(owners.size, 4);
  assert.equal(owners.get('.').files, 1);
  const app = owners.get('packages/app');
  assert.equal(app.files, 4);
  assert.deepEqual(app.manifests, ['packages/app/package.json']);
  assert.ok(app.entrypoints.includes('packages/app/cli.mjs'));
  assert.deepEqual(app.dependencies, ['packages/core']);
  assert.equal(app.dependencyCount, 2);
  assert.deepEqual(app.testLinks, [{ source: 'packages/app/cli.mjs', test: 'packages/app/test/cli.test.mjs' }]);
  const core = owners.get('packages/core');
  assert.deepEqual(core.entrypoints, ['packages/core/src/public.ts']);
  assert.equal(core.callers, 2);
  assert.doesNotMatch(JSON.stringify(result), /hidden|secret-name|external|unlisted|invalid-manifest|untrusted|workspace/);
});

test('Python, Go, Rust and JVM modules expose entrypoints and related tests', () => {
  const { modules } = inventory({
    'services/shop/pyproject.toml': '[project]\ndependencies = ["some-lib>=2"]',
    'services/shop/main.py': 'from shop import cart',
    'services/shop/shop/cart.py': 'def total(): pass',
    'services/shop/tests/test_orders.py': 'from shop.cart import total',
    'server/go.mod': 'module example.org/server\nrequire example.org/provider v1.0.0',
    'server/cmd/web/main.go': 'package main',
    'server/lib/cart.go': 'package lib',
    'server/lib/cart_test.go': 'package lib',
    'tools/Cargo.toml': '[dependencies]\nexample = "1"',
    'tools/src/main.rs': 'mod process;',
    'tools/src/process.rs': 'pub fn run() {}',
    'jvm/pom.xml': '<dependencies><dependency></dependency></dependencies>',
    'jvm/src/main/java/Main.java': 'class Main {}',
    'jvm/src/test/java/MainTest.java': 'class MainTest {}',
  });
  assert.equal(modules.length, 4);
  for (const [path, entry] of [
    ['services/shop', 'main.py'], ['server', 'cmd/web/main.go'],
    ['tools', 'src/main.rs'], ['jvm', 'src/main/java/Main.java'],
  ]) {
    const owner = modules.find(m => m.path === path);
    assert.ok(owner.entrypoints.includes(path + '/' + entry), path);
    assert.equal(owner.dependencyCount, 1, path);
    if (path === 'tools') assert.equal(owner.callers, 1);
    else assert.equal(owner.testLinks.length, 1, path);
  }
  assert.equal(modules.find(m => m.path === 'services/shop').testLinks[0].source, 'services/shop/shop/cart.py');
});

test('scope is component-aware and never broadens when a requested path is absent', () => {
  const files = ['apps/a/main.js', 'apps/a/lib.js', 'apps/a/missing.js', 'apps/ab/main.js', 'apps/a/lib.js'];
  const reads = [];
  const read = path => {
    reads.push(path);
    return path.endsWith('missing.js') ? null : '';
  };
  const { modules, coverage, tasks } = mapProject(files, {
    read, agents: 3, scope: ['apps/a/', 'apps/a/main.js'], deep: ['apps/a/lib.js', 'unlisted'],
    churn: { 'apps/ab/main.js': 999999 },
  });
  assert.equal(modules[0].path, 'apps/a');
  assert.equal(coverage.total, 4);
  assert.equal(coverage.inScope, 3);
  assert.equal(coverage.outOfScope, 1);
  assert.equal(coverage.scanned, 1);
  assert.equal(coverage.deep, 1);
  assert.equal(coverage.uncovered, 2);
  assert.ok(coverage.uncoveredPaths.includes('apps/a/missing.js'));
  assert.equal(new Set(reads).size, reads.length);
  assert.ok(reads.every(p => p.startsWith('apps/a/')));
  assert.ok(tasks.flatMap(task => task.paths).every(p => p.startsWith('apps/a/') && p !== 'apps/a/lib.js'));
  const single = mapProject(files, { scope: ['apps/a/lib.js'], read, agents: 2 });
  assert.equal(single.coverage.inScope, 1);
  assert.deepEqual(single.tasks.flatMap(task => task.paths), ['apps/a/lib.js']);
  const missing = mapProject(files, { scope: ['apps/nonexistent'], agents: 2 });
  assert.equal(missing.coverage.inScope, 0);
  assert.equal(missing.parallelism, 0);
  assert.deepEqual(missing.tasks, []);
});

test('no read capability or deep review evidence never becomes a successful scan', () => {
  const result = mapProject(['main.py', 'lib.py'], { agents: 0 });
  assert.equal(result.coverage.scanned, 0);
  assert.equal(result.coverage.deep, 0);
  assert.equal(result.coverage.uncovered, 2);
  assert.equal(result.parallelism, 0);
  assert.deepEqual(result.tasks, []);
  const empty = mapProject([], { agents: 3 });
  assert.deepEqual(empty.modules, []);
  assert.equal(empty.parallelism, 0);
});

test('risk ordering uses criticality, churn, branching, callers and gaps in test linkage', () => {
  const first = (content, options) => inventory(content, options).modules[0].focus[0];
  const code = { 'package.json': '{}', 'a.js': '', 'z.js': '' };
  assert.equal(first({ ...code, 'payments.js': '' }, { churn: { 'a.js': 1000 } }), 'payments.js');
  assert.equal(first(code, { churn: { 'z.js': 12 } }), 'z.js');
  assert.equal(first({ ...code, 'z.js': 'if (x && y) { for (;;) break }' }), 'z.js');
  assert.equal(first({ ...code, 'a.js': 'import "./z"' }), 'z.js');
  assert.equal(first({ ...code, 'a.test.js': 'import "./a.js"' }), 'z.js');
  const { modules } = inventory({ ...code, 'a.js': 'import "./z"; import "./z.js"' });
  assert.equal(modules[0].callers, 1);
  assert.equal(first(code, { deep: ['a.js'] }), 'z.js');
});

test('a plan is a bounded single wave of disjoint read-only file investigations', () => {
  const files = ['package.json', 'main.js', 'packages/core/package.json', 'packages/core/lib.ts',
    'packages/core/tools/package.json', 'packages/core/tools/lib.ts', 'services/db/data.py'];
  const plan = options => mapProject(files, { agents: 8, remainingUsd: 20, ...options });
  const result = plan({});
  assert.ok(result.parallelism > 1 && result.parallelism <= 4);
  assert.equal(result.tasks.length, result.parallelism);
  const paths = result.tasks.flatMap(task => task.paths);
  assert.equal(new Set(paths).size, paths.length);
  assert.equal(new Set(result.tasks.map(task => task.module)).size, result.tasks.length);
  for (const task of result.tasks) {
    assert.equal(task.readOnly, true);
    assert.equal(task.recursive, false);
    assert.ok(task.paths.length && task.paths.every(p => files.includes(p)));
    if (task.module === '.') assert.ok(task.paths.every(p => !p.includes('/')));
    if (task.module === 'packages/core') assert.ok(task.paths.every(p => !p.includes('/tools/')));
  }
  assert.equal(plan({ agents: 1 }).parallelism, 1);
  assert.ok(plan({ remainingUsd: 0.25 }).parallelism < result.parallelism);
  assert.ok(plan({ remainingUsd: null }).parallelism > 0);
  for (const options of [{ agents: 0 }, { remainingUsd: 0 }, { remainingUsd: -1 }, { deep: files }]) {
    assert.equal(plan(options).parallelism, 0);
    assert.deepEqual(plan(options).tasks, []);
  }
});

test('large inventories have deterministic bounded output, limited reads and honest omissions', () => {
  const files = Array.from({ length: 12000 }, (_, i) => 'packages/m' + (i % 300) + '/file' + i + '.js');
  files.push('packages/zzz/checkout.js');
  const reads = new Set();
  const first = mapProject(files, { read: path => { reads.add(path); return ''; } });
  assert.ok(reads.size < files.length);
  assert.ok(reads.has('packages/zzz/checkout.js'));
  assert.equal(first.coverage.total, 12001);
  assert.equal(first.coverage.scanned, reads.size);
  assert.equal(first.coverage.uncovered, 12001 - reads.size);
  assert.ok(first.coverage.omittedModules > 0);
  assert.equal(first.modules.length + first.coverage.omittedModules, 301);
  assert.equal(first.modules[0].path, 'packages/zzz');
  assert.ok(JSON.stringify(first).length < 200000);
  assert.deepEqual(mapProject(files.toReversed(), { read: () => '' }), first);
});

test('manifest-heavy workspaces leave read capacity for high-risk source and tests', () => {
  const files = Array.from({ length: 3000 }, (_, i) => 'apps/p' + i + '/package.json');
  files.push('apps/zzz/package.json', 'apps/zzz/auth.ts', 'apps/zzz/auth.test.ts');
  const result = mapProject(files, { read: p => p.endsWith('.json') ? '{}' : 'if (a) doWork()' });
  const auth = result.modules[0];
  assert.equal(auth.path, 'apps/zzz');
  assert.equal(auth.scanned, 3);
  assert.ok(auth.complexity > 0);
  assert.equal(auth.testLinks.length, 1);
  assert.ok(result.coverage.omittedModules);
});

test('incomplete, non-text and unsampled files never inflate coverage', () => {
  const result = inventory({
    'app.py': '', 'invalid.js': 'x\0y', 'huge.go': 'x'.repeat(200000), 'image.png': 'bytes',
    'not-read.swift': null, 'done.rs': 'fn test() {}',
  }, { deep: ['done.rs'] });
  assert.equal(result.coverage.total, 6);
  assert.equal(result.coverage.scanned, 1);
  assert.equal(result.coverage.uncovered, 4);
  assert.deepEqual(result.coverage.scannedPaths, ['app.py']);
  assert.deepEqual(result.coverage.deepPaths, ['done.rs']);
  assert.deepEqual(result.coverage.uncoveredPaths, ['huge.go', 'image.png', 'invalid.js', 'not-read.swift']);
});

test('a blank scope entry cannot turn a narrow request into a full scan', () => {
  const result = mapProject(['app.ts', 'lib.ts'], { scope: ['app.ts', ''], read: () => '' });
  assert.equal(result.coverage.inScope, 1);
  assert.equal(result.coverage.scanned, 1);
  assert.deepEqual(result.coverage.uncoveredPaths, ['lib.ts']);
  assert.equal(mapProject(['app.ts'], { scope: ['./'] }).coverage.inScope, 1);
});

test('long paths cannot produce unbounded reports or truncated task paths', () => {
  const files = [];
  for (let i = 0; i < 100; i++) {
    const root = 'packages/' + '界'.repeat(75) + i + '/';
    for (let j = 0; j < 10; j++) files.push(root + j + '/main.py', root + j + '/test_main.py');
  }
  files.push('packages/long/' + 'x/'.repeat(300) + 'payment.js');
  const result = mapProject(files, { agents: 4 });
  assert.ok(Buffer.byteLength(JSON.stringify(result)) < 256 * 1024);
  assert.ok(result.coverage.omittedModules > 0);
  for (const task of result.tasks) assert.ok(task.paths.every(p => files.includes(p)));
});

test('workspace subpath imports link callers without counting bare external names as local files', () => {
  const { modules } = inventory({
    'packages/ui/package.json': '{"name":"@local/ui"}',
    'packages/ui/lib/panel.ts': '',
    'packages/app/package.json': '{}',
    'packages/app/src/app.ts': 'import panel from "@local/ui/lib/panel.js"; import "events";',
    'packages/app/src/events.ts': '',
    'api/go.mod': 'module example.org/api',
    'api/main.go': 'package main\nimport (\n  "example.org/lib/tasks"\n)',
    'worker/go.mod': 'module example.org/lib',
    'worker/tasks/jobs.go': 'package tasks',
  });
  const byPath = new Map(modules.map(m => [m.path, m]));
  assert.deepEqual(byPath.get('packages/app').dependencies, ['packages/ui']);
  assert.equal(byPath.get('packages/ui').callers, 1);
  assert.equal(byPath.get('packages/app').callers, 0);
  assert.deepEqual(byPath.get('api').dependencies, ['worker']);
  assert.equal(byPath.get('worker').callers, 1);
});

test('a mirrored test tree links by path without guessing among duplicate basenames', () => {
  const { modules } = mapProject([
    'src/billing/rates.py', 'src/tax/rates.py', 'tests/test_rates.py', 'tests/tax/test_rates.py',
    'client/package.json', 'client/app.ts', 'client/test_app.py', 'client/server.js', 'client/test/server.test.ts',
    'backend/package.json', 'backend/one/utils.js', 'backend/two/utils.js', 'backend/tests/utils.test.js',
  ]);
  const links = modules.flatMap(m => m.testLinks);
  assert.equal(links.length, 2);
  assert.ok(links.some(l => l.source === 'src/tax/rates.py' && l.test === 'tests/tax/test_rates.py'));
  assert.ok(links.some(l => l.source === 'client/server.js' && l.test === 'client/test/server.test.ts'));
});

test('untrusted manifests and imports can neither invent inventory paths nor change the read set', () => {
  const files = {
    'package.json': JSON.stringify({
      name: 'shadow', main: '../escape.js', exports: { '.': { import: './visible.js' } },
      bin: { task: 'rogue.sh' }, dependencies: { injected: 'not-for-export' },
    }),
    'visible.js': 'import "../escape.js";\n// require("./other.js")',
    'other.js': 'import "shadow-name";',
    'libs/a/package.json': '{"name":"shadow-name"}',
    'libs/a/index.js': '', 'libs/b/package.json': '{"name":"shadow-name"}', 'libs/b/index.js': '',
  };
  const seen = [];
  const result = inventory(files, { read: p => { seen.push(p); return files[p]; } });
  assert.deepEqual(seen.sort(), Object.keys(files).sort());
  const root = result.modules.find(m => m.path === '.');
  assert.deepEqual(root.entrypoints, ['visible.js']);
  assert.deepEqual(root.dependencies, []);
  assert.equal(root.callers, 0);
  assert.doesNotMatch(JSON.stringify(result), /escape|rogue|injected|not-for-export|shadow/);
});

test('malformed workspace names and aliases cannot claim an unrelated caller', () => {
  const result = inventory({
    'package.json': '{}',
    'test.js': 'import "./calc.js"',
    'calc.js': 'import "broken/"',
    'packages/other/package.json': '{"name":"broken/"}',
    'packages/other/main.js': '',
  });
  const root = result.modules.find(m => m.path === '.');
  assert.deepEqual(root.dependencies, []);
  assert.equal(root.callers, 0);
  assert.deepEqual(root.testLinks, [{ source: 'calc.js', test: 'test.js' }]);
});

test('sampled path lists keep complete structural counts for large modules', () => {
  const files = ['package.json'];
  for (let i = 0; i < 30; i++) files.push('src/part' + i + '.js', 'tests/part' + i + '.test.js');
  const { modules: [module] } = mapProject(files);
  assert.equal(module.testCount, 30);
  assert.equal(module.linkedSources, 30);
  assert.ok(module.tests.length < module.testCount);
  assert.ok(module.testLinks.length < module.linkedSources);
});

test('Python dependency extras stay inside the quoted requirement and comments add no packages', () => {
  const { modules } = inventory({
    'pyproject.toml': '[project]\ndependencies = [\n "client[web,cli]>=1", # "ignore"\n "storage",\n]\n',
    'other/pyproject.toml': '[project]\ndependencies = ["' + 'x'.repeat(8000) + ']',
  });
  assert.equal(modules.find(m => m.path === '.').dependencyCount, 2);
  assert.equal(modules.find(m => m.path === 'other').dependencyCount, 0);
});
