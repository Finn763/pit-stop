#!/usr/bin/env node
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { cases } from './cases.mjs';
import { evaluatorDigest, prepare, protocol } from './fixtures.mjs';
import { report } from './report.mjs';
import { read } from './runtime.mjs';
import { score } from './score.mjs';

const usage = `Local pit-stop benchmark
  node benchmark/cli.mjs prepare DIR --host LABEL --model LABEL --reasoning LABEL --budget LABEL
      [--case all|postage|worklog|stockroom|bookings|atlas] [--runs N]
  node benchmark/cli.mjs score DIR --allow-exec [--id ID]
  node benchmark/cli.mjs report DIR [--reveal]

DIR must be new for preparation. Prepare runs the bundled controls.
Score executes delivered code and candidate code. Use a restricted offline environment.
See benchmark/README.md for the operator handoff and anonymous return format.`;

function loadPlan(dir) {
  const plan = JSON.parse(read(dir, 'plan.json'));
  const ids = new Set();
  const assignments = new Set();
  const names = Object.keys(plan.cases ?? {});
  if (plan.protocol !== protocol || !Array.isArray(plan.tasks) || !Number.isSafeInteger(plan.runs) ||
      plan.runs < 1 || !names.length || plan.tasks.length !== 3 * plan.runs * names.length) {
    throw new Error('Incomplete or incompatible experiment');
  }
  if (plan.evaluator !== evaluatorDigest()) throw new Error('Use the benchmark revision that prepared this experiment');
  for (const row of plan.tasks) {
    const key = [row.case, row.mode, row.run].join('/');
    if (typeof row.id !== 'string' || !/^[0-9a-f]{16}$/.test(row.id) || ids.has(row.id) ||
        !Object.hasOwn(cases, row.case) || !names.includes(row.case) || !['A', 'B', 'C'].includes(row.mode) ||
        !Number.isSafeInteger(row.run) || row.run < 1 || row.run > plan.runs || assignments.has(key)) {
      throw new Error('Invalid task plan');
    }
    ids.add(row.id);
    assignments.add(key);
  }
  return plan;
}

function main(args) {
  const [command, path, ...rest] = args;
  if (!command || command === '--help') return usage;
  const options = {
    prepare: ['host', 'model', 'reasoning', 'budget', 'case', 'runs'],
    score: ['allow-exec', 'id'], report: ['reveal'],
  };
  if (!Object.hasOwn(options, command) || !path || path.startsWith('-')) throw new Error(usage);
  const dir = resolve(path);
  const { values } = parseArgs({
    args: rest, options: Object.fromEntries(options[command].map(name =>
      [name, { type: ['allow-exec', 'reveal'].includes(name) ? 'boolean' : 'string' }])),
  });
  if (command === 'prepare') {
    const controls = {};
    for (const key of ['host', 'model', 'reasoning', 'budget']) {
      const label = values[key]?.trim();
      if (!label || label.length > 200 || /[\r\n]/.test(label)) throw new Error('Supply a short --' + key + ' label');
      controls[key] = label;
    }
    const runs = Number(values.runs ?? 1);
    if (!Number.isInteger(runs) || runs < 1 || runs > 100) throw new Error('Use 1 to 100 runs per case');
    return prepare(dir, controls, values.case ?? 'all', runs);
  }
  const plan = loadPlan(dir);
  if (command === 'report') return report(dir, plan, values.reveal);
  if (!values['allow-exec']) throw new Error('Score requires --allow-exec in a restricted offline environment');
  return score(dir, plan, values.id);
}

try {
  const result = main(process.argv.slice(2));
  console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 2));
} catch (error) {
  const message = error.code ? 'Cannot complete command (' + error.code + ')' :
    error instanceof SyntaxError ? 'Invalid JSON' : error.message;
  console.error(message);
  process.exitCode = 1;
}
