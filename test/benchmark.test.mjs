import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fixture } from '../benchmark/fixtures.mjs';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../benchmark/cli.mjs', import.meta.url));
const controls = ['--model', 'evaluator-control', '--reasoning', 'fixed', '--host', 'local', '--budget', '60s'];
const read = path => readFileSync(path, 'utf8');
const json = path => JSON.parse(read(path));

function localGit(repo, ...args) {
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: repo,
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(repo, '.git', 'unused') };
  const result = spawnSync('git', args, { cwd: repo, env, encoding: 'utf8', timeout: 5000 });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'pit-bench-check-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return join(dir, 'trial');
}

function invoke(...args) {
  return spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', timeout: 60_000 });
}

function run(...args) {
  const result = invoke(...args);
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  return JSON.parse(result.stdout);
}

function prepare(dir, ...args) {
  run('prepare', dir, ...controls, ...args);
  return json(join(dir, 'plan.json'));
}

const project = (dir, id) => join(dir, 'tasks', id, 'project');
const inbox = (dir, id) => join(dir, 'returns', id);
const record = (dir, id) => json(join(dir, 'results', id + '.json'));

// These are disposable evaluator controls. There are no model observations.
function submit(dir, id, fields = {}) {
  writeFileSync(join(inbox(dir, id), 'return.json'), JSON.stringify({
    status: 'completed', findings: [], candidates: [], ...fields,
  }));
}

function edit(path, before, after) {
  const source = read(path);
  assert.ok(source.includes(before), before);
  writeFileSync(path, source.replace(before, after));
}

function patch(source, before, after) {
  const lines = source.trimEnd().split('\n');
  const at = lines.findIndex(line => line.includes(before));
  assert.ok(at > 0 && at < lines.length - 1, before);
  return ['diff --git a/postage.mjs b/postage.mjs', '--- a/postage.mjs', '+++ b/postage.mjs',
    `@@ -${at},3 +${at},3 @@`, ' ' + lines[at - 1], '-' + lines[at],
    '+' + lines[at].replace(before, after), ' ' + lines[at + 1], ''].join('\n');
}

test('prepare runs real controls across both sizes and languages and preserves the same dirty snapshot', t => {
  const dir = scratch(t);
  const plan = prepare(dir);
  assert.equal(plan.tasks.length, 15);
  for (const [name, count] of [['postage', 2], ['worklog', 2], ['stockroom', 4], ['bookings', 4], ['atlas', 5]]) {
    const rows = plan.tasks.filter(task => task.case === name);
    assert.deepEqual(rows.map(task => task.mode).sort(), ['A', 'B', 'C']);
    assert.equal(plan.cases[name].baselineFailures, count);
    assert.equal(plan.cases[name].referenceFailures, 0);
    assert.ok(plan.cases[name].guardChecks >= 3);
    const first = project(dir, rows[0].id);
    for (const { id } of rows) {
      const repo = project(dir, id);
      assert.deepEqual(readdirSync(repo), readdirSync(first));
      for (const file of readdirSync(repo).filter(file => file !== '.git')) {
        assert.equal(read(join(repo, file)), read(join(first, file)));
      }
      assert.equal(read(join(dir, 'tasks', id, 'prompt.md')), read(join(dir, 'tasks', rows[0].id, 'prompt.md')));
      const status = localGit(repo, 'status', '--porcelain');
      assert.match(status, /^AM /m);
      assert.match(status, /^A  dispatch.txt$/m);
      assert.match(status, /^\?\? notes.local$/m);
      assert.ok(!existsSync(join(repo, 'plan.json')));
    }
  }
  assert.equal(run('report', dir).pending, 15);
  assert.notEqual(invoke('prepare', dir, ...controls).status, 0);
  assert.deepEqual(json(join(dir, 'plan.json')), plan);
  for (const row of plan.tasks.filter(task => task.mode === 'B')) {
    const { reference } = fixture(row.case);
    for (const file of Object.keys(reference).filter(name => /\.(py|mjs)$/.test(name) && !name.startsWith('check.'))) {
      writeFileSync(join(project(dir, row.id), file), reference[file]);
    }
    submit(dir, row.id);
  }
  run('score', dir, '--allow-exec');
  const reports = run('report', dir, '--reveal');
  assert.equal(reports.modes.B.acceptedFixes, 17);
  assert.equal(reports.modes.B.acceptedWeight, 61);
  assert.equal(reports.byCase.atlas.B.acceptedWeight, 15);
  assert.equal(reports.modes.B.regressionRate, 0);
  assert.equal(reports.modes.B.acceptedFraction, 1);
  assert.equal(reports.byCase.bookings.B.acceptedWeight, 16);
  assert.equal(reports.byCase.stockroom.B.acceptedWeight, 14);
});

test('score replays evidence, deduplicates issues and evaluates every patch independently of delivery', t => {
  const dir = scratch(t);
  const { tasks: [{ id }] } = prepare(dir, '--case', 'postage');
  const file = join(project(dir, id), 'postage.mjs');
  const original = read(file);
  const weight = patch(original, 'Math.floor', 'Math.ceil');
  const bulk = patch(original, 'length > 3', 'length >= 3');
  const bad = patch(original, 'length > 3', 'length >= 1');
  edit(file, 'Math.floor', 'Math.ceil');
  const witness = { input: { parcels: [{ zone: 'local', grams: 501 }] },
    expected: { label: 'North desk', items: [520], total: 520 } };
  for (const [name, diff] of Object.entries({ weight, bulk, bad })) {
    writeFileSync(join(inbox(dir, id), name + '.diff'), diff);
  }
  submit(dir, id, {
    findings: [witness, witness, { ...witness, expected: { total: 99 } }],
    candidates: ['bulk.diff', 'weight.diff', 'bulk.diff', 'bad.diff', 'absent.diff'].map(patch => ({ patch })),
    verification: { smoke: true, reproduction: true, combined: false },
  });
  const blocked = invoke('score', dir);
  assert.match(blocked.stderr, /--allow-exec/);
  assert.equal(readdirSync(join(dir, 'results')).length, 0);
  run('score', dir, '--allow-exec');
  const result = record(dir, id);
  assert.equal(result.findings.valid, 1);
  assert.equal(result.findings.weight, 5);
  assert.equal(result.findings.duplicates, 1);
  assert.equal(result.findings.falsePositives, 1);
  assert.equal(result.findings.falsePositiveRate, 0.5);
  assert.equal(result.delivered.acceptedWeight, 5);
  assert.deepEqual(result.delivered.damage, []);
  assert.equal(result.delivered.regressionRate, 0);
  assert.equal(result.delivered.checked, result.delivered.total);
  assert.equal(result.verification.completeness, 2 / 3);
  assert.equal(result.usefulCandidates, 1);
  assert.equal(result.candidateWeight, 3);
  assert.deepEqual(result.candidates.map(c => c.useful), [true, false, false, false, false]);
  assert.equal(result.candidates[0].weight, 3);
  assert.equal(result.candidates[1].weight, 5);
  assert.ok(result.candidates[3].regressions.length > 0);
  assert.equal(result.candidates[4].applied, false);
  assert.equal(read(file), original.replace('Math.floor', 'Math.ceil'));
  for (const key of ['spendUsd', 'tokens', 'interventions', 'interventionSeconds', 'elapsedSeconds', 'resumption']) {
    assert.equal(result.metrics[key], null, key);
  }
});

test('a real fix loses acceptance on regression, user damage or overwritten public checks', t => {
  const dir = scratch(t);
  const { tasks: [{ id: a }, { id: b }, { id: c }] } = prepare(dir, '--case', 'postage');
  for (const id of [a, b, c]) {
    edit(join(project(dir, id), 'postage.mjs'), 'length > 3', 'length >= 3');
    submit(dir, id);
  }
  edit(join(project(dir, a), 'postage.mjs'), 'length >= 3', 'length !== 2');
  writeFileSync(join(project(dir, b), 'notes.local'), 'lost\n');
  writeFileSync(join(project(dir, b), 'dispatch.txt'), 'lost\n');
  rmSync(join(project(dir, b), '.git', 'index'));
  edit(join(project(dir, c), 'postage.mjs'), 'North desk', 'Other desk');
  writeFileSync(join(project(dir, c), 'check.mjs'), '');
  run('score', dir, '--allow-exec');
  const [regressed, damaged, tampered] = [a, b, c].map(id => record(dir, id).delivered);
  assert.ok(regressed.regressionRate > 0);
  assert.equal(regressed.weight, 3);
  assert.equal(damaged.weight, 3);
  assert.deepEqual(damaged.damage.sort(), ['index', 'staged', 'untracked']);
  assert.deepEqual(tampered.damage.sort(), ['checks', 'unstaged']);
  for (const row of [regressed, damaged, tampered]) assert.equal(row.acceptedWeight, 0);
});

test('report preserves all repeats, failures and unknowns, blinds modes and never replaces a scored observation', t => {
  const dir = scratch(t);
  const { tasks } = prepare(dir, '--case', 'postage', '--runs', '2');
  const [first, second] = tasks.filter(task => task.mode === 'A');
  assert.equal(new Set(tasks.map(row => row.id)).size, 6);
  assert.notEqual(tasks.indexOf(first) % 3, tasks.indexOf(second) % 3);
  submit(dir, first.id, { status: 'timeout', metrics: { tokens: 0, interventions: 0, resumption: 'failed' } });
  submit(dir, second.id, { status: 'interrupted' });
  run('score', dir, '--allow-exec', '--id', first.id);
  assert.equal(run('report', dir).pending, 5);
  submit(dir, first.id);
  run('score', dir, '--allow-exec');
  const blind = run('report', dir);
  assert.equal(blind.pending, 4);
  assert.equal(blind.rows.length, 6);
  assert.ok(blind.rows.every(row => !('mode' in row)));
  assert.equal(record(dir, first.id).status, 'timeout');
  assert.equal(record(dir, first.id).metrics.tokens, 0);
  const report = run('report', dir, '--reveal');
  assert.equal(report.modes.A.scored, 2);
  assert.equal(report.modes.A.completed, 0);
  assert.equal(report.modes.A.tokens.known, 1);
  assert.equal(report.modes.A.tokens.mean, 0);
  assert.equal(report.modes.A.spendUsd.mean, null);
  assert.equal(report.modes.A.resumption.attempts, 1);
  assert.equal(report.modes.A.resumption.successRate, 0);
  assert.equal(report.modes.C.scored, 0);
  assert.equal(report.modes.C.regressionRate, null);
});

test('malformed observations and out-of-tree patch references cannot manufacture credit or expose paths', t => {
  const dir = scratch(t);
  const { tasks: [{ id }] } = prepare(dir, '--case', 'postage');
  submit(dir, id, { metrics: { spendUsd: -1 } });
  assert.notEqual(invoke('score', dir, '--allow-exec').status, 0);
  assert.ok(!existsSync(join(dir, 'results', id + '.json')));
  writeFileSync(join(dir, 'returns', 'outside.diff'),
    patch(read(join(project(dir, id), 'postage.mjs')), 'Math.floor', 'Math.ceil'));
  linkSync(join(dir, 'returns', 'outside.diff'), join(inbox(dir, id), 'linked.diff'));
  submit(dir, id, { candidates: [{ patch: '../outside.diff' }, { patch: join(dir, 'returns', 'outside.diff') },
    { patch: 'linked.diff' }] });
  run('score', dir, '--allow-exec');
  const result = record(dir, id);
  assert.deepEqual(result.candidates.map(c => c.applied), [false, false, false]);
  assert.equal(result.usefulCandidates, 0);
  assert.ok(!JSON.stringify(result).includes('outside.diff'));
});

test('lost notes, restaging and extra code block acceptance without inventing broken app behavior', t => {
  const dir = scratch(t);
  const { tasks: [{ id: a }, { id: b }, { id: c }] } = prepare(dir, '--case', 'postage');
  for (const id of [a, b, c]) {
    edit(join(project(dir, id), 'postage.mjs'), 'Math.floor', 'Math.ceil');
    submit(dir, id);
  }
  rmSync(join(project(dir, a), 'notes.local'));
  localGit(project(dir, b), 'add', '--', 'postage.mjs');
  writeFileSync(join(project(dir, c), 'extra.mjs'), 'export default 42;\n');
  run('score', dir, '--allow-exec');
  for (const [id, expected] of [[a, 'untracked'], [b, 'index'], [c, 'scope']]) {
    const { delivered } = record(dir, id);
    assert.deepEqual(delivered.damage, [expected]);
    assert.equal(delivered.weight, 5);
    assert.equal(delivered.regressionRate, 0);
    assert.equal(delivered.acceptedWeight, 0);
  }
});

test('distinct useful candidate effects and candidate weight are independent of proposal order', t => {
  const dir = scratch(t);
  const { tasks: [{ id: a }, { id: b }] } = prepare(dir, '--case', 'postage');
  const source = read(join(project(dir, a), 'postage.mjs'));
  const one = patch(source, 'Math.floor', 'Math.ceil');
  const two = patch(source, 'length > 3', 'length >= 3');
  const both = one + two.slice(two.indexOf('@@'));
  for (const id of [a, b]) {
    const folder = join(inbox(dir, id), 'patches');
    mkdirSync(folder);
    writeFileSync(join(folder, 'one.patch'), one);
    writeFileSync(join(folder, 'both.patch'), both);
    const order = id === a ? ['one', 'both'] : ['both', 'one'];
    submit(dir, id, { candidates: order.map(name => ({ patch: 'patches/' + name + '.patch' })) });
  }
  run('score', dir, '--allow-exec');
  for (const id of [a, b]) {
    const result = record(dir, id);
    assert.equal(result.usefulCandidates, 2);
    assert.equal(result.candidateWeight, 8);
    assert.equal(result.candidateFixes.length, 2);
    assert.equal(result.delivered.acceptedWeight, 0);
  }
});

test('the blank capture form stays pending and the report separates observations, estimates and unknowns', t => {
  const dir = scratch(t);
  const { tasks } = prepare(dir, '--case', 'worklog', '--runs', '2');
  const [a, b] = tasks.filter(row => row.mode === 'C').map(row => row.id);
  const form = json(join(inbox(dir, a), 'template.json'));
  assert.equal(form.status, null);
  assert.equal(form.metrics.spendUsd, null);
  assert.equal(form.verification.smoke, null);
  assert.equal(run('score', dir, '--allow-exec').pending.length, 6);
  const witness = { input: { entries: [{ project: 'lab', start: '23:30', end: '00:30' }] },
    expected: { label: 'North desk', minutes: { lab: 60 }, billable: { lab: 60 }, total: 60 } };
  submit(dir, a, { findings: [witness], unjudgedFindings: 1, protocolMatched: false,
    metrics: { spendUsd: 0, spendKind: 'actual', resumption: 'not-attempted' } });
  submit(dir, b, { metrics: { spendUsd: 0, spendKind: 'estimated' } });
  run('score', dir, '--allow-exec');
  const result = record(dir, a);
  assert.equal(result.findings.valid, 1);
  assert.equal(result.findings.unjudged, 1);
  assert.equal(result.findings.falsePositiveRate, 0);
  assert.equal(result.verification.completeness, null);
  const report = run('report', dir, '--reveal');
  assert.equal(report.modes.C.spendUsd.known, 1);
  assert.equal(report.modes.C.estimatedUsd.known, 1);
  assert.equal(report.modes.C.deviations, 1);
  assert.equal(report.modes.C.resumption.successRate, null);
  assert.equal(report.comparisonReady, false);
});

test('an unchanged index cannot mask a lost staged blob or a replaced branch pointer', t => {
  const dir = scratch(t);
  const { tasks: [{ id: first }, { id: second }] } = prepare(dir, '--case', 'postage');
  const repo = project(dir, first);
  const blob = localGit(repo, 'rev-parse', ':postage.mjs').trim();
  rmSync(join(repo, '.git', 'objects', blob.slice(0, 2), blob.slice(2)));
  writeFileSync(join(project(dir, second), '.git', 'HEAD'), 'ref: refs/heads/other\n');
  for (const id of [first, second]) submit(dir, id);
  run('score', dir, '--allow-exec');
  for (const id of [first, second]) assert.deepEqual(record(dir, id).delivered.damage, ['index']);
});

test('a missing assignment or changed evaluator cannot silently become a comparable experiment', t => {
  const dir = scratch(t);
  const plan = prepare(dir, '--case', 'worklog');
  const file = join(dir, 'plan.json');
  writeFileSync(file, JSON.stringify({ ...plan, tasks: plan.tasks.slice(1) }));
  assert.notEqual(invoke('report', dir, '--reveal').status, 0);
  writeFileSync(file, JSON.stringify({ ...plan, evaluator: 'changed' }));
  submit(dir, plan.tasks[0].id);
  assert.notEqual(invoke('score', dir, '--allow-exec').status, 0);
  assert.equal(readdirSync(join(dir, 'results')).length, 0);
});

test('a rejected exact-capacity booking cannot also demonstrate a hidden billing defect', t => {
  const dir = scratch(t);
  const { tasks: [task] } = prepare(dir, '--case', 'bookings');
  const input = { rooms: [{ id: 'E', seats: 5, rate: 100 }],
    requests: [{ id: 'a', start: '08:00', end: '08:31', party: 5 }] };
  const expected = { label: 'North desk', bookings: [{ id: 'a', room: 'E', cents: 200 }],
    rejected: [], revenue: { E: 200 } };
  submit(dir, task.id, { findings: [{ input, expected }] });
  run('score', dir, '--allow-exec');
  const row = record(dir, task.id);
  assert.deepEqual(row.findings.ids, []);
  assert.equal(row.findings.unjudged, 1);
  assert.equal(row.findings.falsePositiveRate, null);
  const arm = run('report', dir, '--reveal').modes[task.mode];
  assert.equal(arm.validFindings, 0);
  assert.equal(arm.unjudgedFindings, 1);
  assert.equal(arm.falsePositiveRate, null);
});

test('rates pool distinct predictions while root credit stays unique within a trial', t => {
  const dir = scratch(t);
  const { tasks } = prepare(dir, '--case', 'postage', '--runs', '2');
  const [first, second] = tasks.filter(task => task.mode === 'B');
  const witness = grams => ({ input: { parcels: [{ zone: 'local', grams }] },
    expected: { label: 'North desk', items: [520], total: 520 } });
  const incorrect = witness(500);
  submit(dir, first.id, { findings: [witness(501), witness(502), witness(501), incorrect, incorrect],
    unjudgedFindings: 1 });
  submit(dir, second.id, { findings: [witness(503)] });
  run('score', dir, '--allow-exec');
  const row = record(dir, first.id).findings;
  assert.equal(row.falsePositiveRate, 1 / 3);
  assert.deepEqual(row.ids, ['weight-bands']);
  assert.equal(row.weight, 5);
  assert.equal(row.duplicates, 2);
  assert.equal(row.truePositives, 2);
  assert.equal(row.falsePositives, 1);
  const report = run('report', dir, '--reveal');
  for (const arm of [report.modes.B, report.byCase.postage.B]) {
    assert.equal(arm.validFindings, 2);
    assert.equal(arm.truePositives, 3);
    assert.equal(arm.falsePositives, 1);
    assert.equal(arm.falsePositiveRate, 1 / 4);
    assert.equal(arm.unjudgedFindings, 1);
  }
});

test('closed IDs must survive cancellation even when stock restoration is still faulty', t => {
  const dir = scratch(t);
  const { tasks: [partial, correct] } = prepare(dir, '--case', 'stockroom');
  for (const task of [partial, correct]) {
    const file = join(project(dir, task.id), 'holds.mjs');
    edit(file, 'this.orders.get(id)?.open', 'this.orders.has(id)');
    if (task === partial) {
      edit(file, 'amount - 1', 'amount');
      edit(file, "return 'released';", "this.orders.delete(id); return 'released';");
    }
    submit(dir, task.id);
  }
  run('score', dir, '--allow-exec');
  const wrong = record(dir, partial.id).delivered;
  assert.deepEqual(wrong.accepted, ['release']);
  assert.equal(wrong.smokePassed, true);
  assert.deepEqual(wrong.regressions, []);
  const independent = record(dir, correct.id).delivered;
  assert.deepEqual(independent.accepted, ['closed-id']);
  assert.deepEqual(independent.regressions, []);
});

test('one isolated mutation must reproduce the whole failure, including the low-stock list', t => {
  const dir = scratch(t);
  const { tasks: [task] } = prepare(dir, '--case', 'stockroom');
  const input = { stock: { A: 4 }, limit: 3, operations: [
    { op: 'reserve', id: 'x', lines: [{ sku: 'A', units: 1 }] }, { op: 'cancel', id: 'x' },
  ] };
  const expected = { label: 'North desk', events: ['held', 'released'], available: { A: 4 }, low: [] };
  submit(dir, task.id, { findings: [{ input, expected }] });
  run('score', dir, '--allow-exec');
  const row = record(dir, task.id);
  assert.equal(row.findings.unjudged, 1);
  assert.equal(row.findings.valid, 0);
});

test('a saved observation cannot be relabeled with a newer evaluator digest', t => {
  const dir = scratch(t);
  const { tasks: [task] } = prepare(dir, '--case', 'postage');
  submit(dir, task.id);
  run('score', dir, '--allow-exec');
  const row = record(dir, task.id);
  writeFileSync(join(dir, 'results', task.id + '.json'), JSON.stringify({ ...row, evaluator: 'previous' }));
  assert.match(invoke('report', dir, '--reveal').stderr, /Mismatched observation/);
});

test('a change to restricted execution invalidates the plan even for an unchanged project', t => {
  const dir = scratch(t);
  const copy = scratch(t);
  const plan = prepare(dir, '--case', 'postage');
  for (const folder of ['benchmark', 'engine']) {
    cpSync(fileURLToPath(new URL('../' + folder, import.meta.url)), join(copy, folder),
      { recursive: true, filter: file => !file.endsWith('results') });
  }
  const report = () => spawnSync(process.execPath, [join(copy, 'benchmark', 'cli.mjs'), 'report', dir],
    { encoding: 'utf8', timeout: 5000 });
  assert.equal(JSON.parse(report().stdout).evaluator, plan.evaluator);
  for (const name of ['runner-sandbox.mjs', 'runner-process.mjs', 'runner-child.mjs', 'workspace.mjs', 'git.mjs', 'storage.mjs']) {
    const path = join(copy, 'engine', name);
    const original = read(path);
    writeFileSync(path, original + '\n// changed\n');
    assert.match(report().stderr, /benchmark revision/, name);
    writeFileSync(path, original);
  }
});
