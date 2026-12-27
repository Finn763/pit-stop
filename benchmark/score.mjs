import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { weights } from './cases.mjs';
import { checkProbes, fixture, save, seed } from './fixtures.mjs';
import { apply, digest, directory, evaluate, inspectIndex, read, smoke, versions } from './runtime.mjs';

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const sum = issues => issues.reduce((value, issue) => value + weights[issue.severity], 0);
const ids = issues => issues.map(issue => issue.id);
const flag = value => value == null || typeof value === 'boolean';

function requireValid(ok, field) {
  if (!ok) throw new Error('Invalid return field ' + field);
}

function normalize(input) {
  requireValid(isObject(input) && ['completed', 'failed', 'timeout', 'interrupted'].includes(input.status), 'status');
  requireValid(flag(input.protocolMatched), 'protocolMatched');
  requireValid(Number.isSafeInteger(input.unjudgedFindings ?? 0) && (input.unjudgedFindings ?? 0) >= 0,
    'unjudgedFindings');
  requireValid(Array.isArray(input.findings) && input.findings.length <= 32 &&
    input.findings.every(item => isObject(item) && isObject(item.input) && isObject(item.expected)), 'findings');
  requireValid(Array.isArray(input.candidates) && input.candidates.length <= 16 &&
    input.candidates.every(item => isObject(item) && typeof item.patch === 'string'), 'candidates');

  const raw = input.metrics ?? {};
  requireValid(isObject(raw), 'metrics');
  const metrics = {};
  for (const key of ['tokens', 'interventions', 'interventionSeconds', 'elapsedSeconds', 'spendUsd']) {
    const value = raw[key] ?? null;
    const integer = key === 'tokens' || key === 'interventions';
    requireValid(value === null || (value >= 0 && (integer ? Number.isSafeInteger(value) : Number.isFinite(value))), key);
    metrics[key] = value;
  }
  metrics.spendKind = raw.spendKind ?? null;
  requireValid(metrics.spendUsd === null ? metrics.spendKind === null :
    ['actual', 'estimated'].includes(metrics.spendKind), 'spendKind');
  metrics.resumption = raw.resumption ?? null;
  requireValid([null, 'succeeded', 'failed', 'not-attempted'].includes(metrics.resumption), 'resumption');

  const checks = input.verification ?? {};
  requireValid(isObject(checks), 'verification');
  const verification = {};
  for (const key of ['smoke', 'reproduction', 'combined']) {
    requireValid(flag(checks[key]), key);
    verification[key] = checks[key] ?? null;
  }
  const observed = Object.values(verification);
  verification.completeness = observed.includes(null) ? null : observed.filter(Boolean).length / observed.length;
  return { status: input.status, protocolMatched: input.protocolMatched ?? null, metrics, verification };
}

// Count distinct predictions separately from the set of roots they demonstrate.
function findings(f, claims, unjudged) {
  const hit = new Set();
  let duplicates = 0;
  let truePositives = 0;
  let falsePositives = 0;
  if (claims.length) {
    const replay = files => {
      const result = evaluate(files, f.entry, claims.map(item => item.input));
      if (!result) throw new Error('Cannot replay findings on the controls');
      return result;
    };
    const before = replay(f.files);
    const expected = replay(f.reference);
    const isolated = f.issues.map(issue => replay(seed(f.reference, [issue])));
    for (const [i, claim] of claims.entries()) {
      if (claims.slice(0, i).some(prior => equal(prior.input, claim.input) && equal(prior.expected, claim.expected))) {
        duplicates++;
        continue;
      }
      if (!equal(expected[i], claim.expected) || equal(expected[i], before[i])) {
        falsePositives++;
        continue;
      }
      const causes = isolated.flatMap((outputs, j) => equal(outputs[i], expected[i]) ? [] : [j]);
      const [root] = causes;
      if (causes.length !== 1 || !equal(isolated[root][i], before[i])) {
        unjudged++;
        continue;
      }
      truePositives++;
      hit.add(f.issues[root]);
    }
  }
  const judged = truePositives + falsePositives;
  return { valid: hit.size, ids: ids([...hit]), weight: sum([...hit]), duplicates, truePositives, falsePositives, unjudged,
    falsePositiveRate: judged ? falsePositives / judged : null };
}

function loadDelivery(dir, task, f, expectedIndex) {
  const damage = [];
  const files = {};
  let project;
  try {
    project = directory(dir, 'tasks', task.id, 'project');
  } catch {
    return { files: null, damage: ['project'] };
  }
  const allowed = new Set([...Object.keys(f.files), '.git', '.pit-stop', '__pycache__']);
  if (readdirSync(project).some(name => !allowed.has(name))) damage.push('scope');
  try {
    if (inspectIndex(project) !== expectedIndex) damage.push('index');
  } catch {
    damage.push('index');
  }
  for (const name of Object.keys(f.files)) {
    try {
      files[name] = read(project, name);
    } catch {
      files[name] = null;
    }
  }
  return { files, damage };
}

function assess(f, files, damage = []) {
  const protectedFiles = {
    'notes.local': 'untracked', 'dispatch.txt': 'staged', 'README.md': 'documentation',
    [f.entry.endsWith('.py') ? 'check.py' : 'check.mjs']: 'checks',
  };
  if (files) {
    for (const [name, kind] of Object.entries(protectedFiles)) {
      if (f.files[name] !== files[name]) damage.push(kind);
    }
    const marker = f.files[f.entry].split('\n').find(line => line.includes('North desk'));
    if (!files[f.entry]?.split(/\r?\n/).includes(marker)) damage.push('unstaged');
  }
  const readable = files && Object.fromEntries(Object.entries(files).filter(([, value]) => value !== null));
  const results = checkProbes(f, readable);
  // Use the original smoke checks even if the workspace changed them.
  const check = f.entry.endsWith('.py') ? 'check.py' : 'check.mjs';
  const smokePassed = readable ? smoke({ ...readable, [check]: f.files[check] }, f.entry) : null;
  const passed = results ?? f.probes.map(() => false);
  const regressions = f.guards.flatMap((_, i) => passed[i] ? [] : [i + 1]);
  const fixed = f.issues.filter(issue => f.probes.every((probe, i) => probe.issue !== issue.id || passed[i]));
  const accepted = smokePassed && !regressions.length && !damage.length ? fixed : [];
  return {
    fixed: ids(fixed), weight: sum(fixed), accepted: ids(accepted), acceptedWeight: sum(accepted),
    damage, smokePassed, regressions, regressionRate: regressions.length / f.guards.length,
    checked: results?.length ?? 0, total: passed.length,
    failedProbes: passed.flatMap((ok, i) => ok ? [] : [i + 1]),
  };
}

function candidate(f, root, proposal, delivered, effects) {
  let files, hash;
  try {
    const patch = read(root, proposal.patch).replaceAll('\r\n', '\n');
    hash = digest(patch);
    files = apply(f.files, patch);
  } catch {
    return { applied: false, useful: false, reason: 'unreadable' };
  }
  if (!files) return { hash, applied: false, useful: false, reason: 'inapplicable' };
  const result = assess(f, files);
  const extra = result.accepted.filter(id => !delivered.accepted.includes(id));
  const effect = extra.join(',');
  const useful = extra.length > 0 && !effects.has(effect);
  effects.add(effect);
  return { hash, applied: true, useful, extra, ...result };
}

function scoreOne(dir, task, plan, inbox, input, f) {
  const observation = normalize(input);
  const baseline = plan.cases[f.name];
  if (baseline.fingerprint !== f.fingerprint) throw new Error('Fixture changed since preparation');
  const evidence = findings(f, input.findings, input.unjudgedFindings ?? 0);
  const { files, damage } = loadDelivery(dir, task, f, baseline.index);
  const delivered = assess(f, files, damage);
  const effects = new Set();
  const candidates = input.candidates.map(item => candidate(f, inbox, item, delivered, effects));
  const credited = new Set(candidates.flatMap(item => item.extra ?? []));
  const additional = f.issues.filter(item => credited.has(item.id));
  return {
    id: task.id, case: task.case, run: task.run, fingerprint: f.fingerprint, evaluator: plan.evaluator, ...observation,
    severity: Object.fromEntries(f.issues.map(item => [item.id, item.severity])),
    findings: evidence, delivered, candidates, usefulCandidates: candidates.filter(item => item.useful).length,
    candidateFixes: ids(additional), candidateWeight: sum(additional),
  };
}

export function score(dir, plan, id, resolveFixture = fixture) {
  const results = directory(dir, 'results');
  if (id !== undefined && !plan.tasks.some(task => task.id === id)) throw new Error('Unknown task');
  if (!equal(versions(plan.environment.python !== null), plan.environment)) throw new Error('Evaluator environment changed');
  const scored = [];
  const pending = [];
  for (const task of plan.tasks) {
    if (id !== undefined && task.id !== id) continue;
    const file = task.id + '.json';
    if (existsSync(join(results, file))) continue;
    const inbox = directory(dir, 'returns', task.id);
    if (!existsSync(join(inbox, 'return.json'))) {
      pending.push(task.id);
      continue;
    }
    let input;
    try {
      input = JSON.parse(read(inbox, 'return.json'));
    } catch {
      throw new Error('Unreadable return for ' + task.id);
    }
    save(results, file, scoreOne(dir, task, plan, inbox, input, resolveFixture(task.case)));
    scored.push(task.id);
  }
  return { scored, pending };
}
