import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { directory, read } from './runtime.mjs';

function statistics(values) {
  const known = values.filter(Number.isFinite);
  const total = known.reduce((a, b) => a + b, 0);
  return { known: known.length, mean: known.length ? total / known.length : null };
}

function summarize(rows, cases) {
  const scored = rows.filter(row => row.status !== 'pending');
  const count = predicate => scored.filter(predicate).length;
  const total = get => scored.reduce((sum, row) => sum + get(row), 0);
  const truePositives = total(row => row.findings.truePositives);
  const falsePositives = total(row => row.findings.falsePositives);
  const judged = truePositives + falsePositives;
  const available = total(row => cases[row.case].availableWeight);
  const acceptedWeight = total(row => row.delivered.acceptedWeight);
  const attempts = count(row => ['succeeded', 'failed'].includes(row.metrics.resumption));
  const successes = count(row => row.metrics.resumption === 'succeeded');
  const aggregate = {
    planned: rows.length, scored: scored.length, completed: count(row => row.status === 'completed'),
    confirmedProtocol: count(row => row.protocolMatched === true),
    deviations: count(row => row.protocolMatched === false),
    validFindings: total(row => row.findings.valid), findingWeight: total(row => row.findings.weight),
    truePositives, falsePositives, unjudgedFindings: total(row => row.findings.unjudged),
    falsePositiveRate: judged ? falsePositives / judged : null,
    availableWeight: available, acceptedFixes: total(row => row.delivered.accepted.length), acceptedWeight,
    acceptedFraction: available ? acceptedWeight / available : null,
    usefulCandidates: total(row => row.usefulCandidates), candidateFixes: total(row => row.candidateFixes.length),
    candidateWeight: total(row => row.candidateWeight),
    regressionRate: scored.length ? count(row => row.delivered.regressions.length > 0) / scored.length : null,
    damagedWorkspaces: count(row => row.delivered.damage.length > 0),
    verification: statistics(scored.map(row => row.verification.completeness)),
    resumption: { attempts, successes, successRate: attempts ? successes / attempts : null },
    spendUsd: statistics(scored.map(row => row.metrics.spendKind === 'actual' ? row.metrics.spendUsd : null)),
    estimatedUsd: statistics(scored.map(row => row.metrics.spendKind === 'estimated' ? row.metrics.spendUsd : null)),
  };
  for (const key of ['tokens', 'interventions', 'interventionSeconds', 'elapsedSeconds']) {
    aggregate[key] = statistics(scored.map(row => row.metrics[key]));
  }
  return aggregate;
}

export function report(dir, plan, reveal) {
  const results = directory(dir, 'results');
  const rows = plan.tasks.map(task => {
    const file = task.id + '.json';
    const row = existsSync(join(results, file)) ? JSON.parse(read(results, file)) :
      { id: task.id, case: task.case, run: task.run, status: 'pending' };
    if (row.id !== task.id || row.case !== task.case || row.run !== task.run ||
        (row.status !== 'pending' && (row.fingerprint !== plan.cases[task.case].fingerprint ||
          row.evaluator !== plan.evaluator))) {
      throw new Error('Mismatched observation for ' + task.id);
    }
    if (reveal) row.mode = task.mode;
    return row;
  }).sort((left, right) => left.id.localeCompare(right.id));
  const pending = rows.filter(row => row.status === 'pending').length;
  const comparisonReady = !pending && rows.every(row => row.protocolMatched === true);
  const result = { protocol: plan.protocol, evaluator: plan.evaluator, controls: plan.controls, environment: plan.environment,
    comparisonReady, pending, rows };
  if (reveal) {
    const byMode = group => Object.fromEntries(['A', 'B', 'C'].map(mode =>
      [mode, summarize(group.filter(row => row.mode === mode), plan.cases)]));
    result.modes = byMode(rows);
    result.byCase = Object.fromEntries(Object.keys(plan.cases).map(name =>
      [name, byMode(rows.filter(row => row.case === name))]));
  }
  return result;
}
