import { randomBytes, randomInt } from 'node:crypto';
import { cpSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual as equal } from 'node:util';
import { cases, contractProbes, weights } from './cases.mjs';
import { digest, evaluate, read, scratch, smoke, stage, versions } from './runtime.mjs';

const projects = fileURLToPath(new URL('./projects/', import.meta.url));
export const protocol = 1;

export function evaluatorDigest() {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const modules = ['cases', 'cli', 'fixtures', 'report', 'runtime', 'sandbox', 'score'];
  // Pin sandbox.mjs's local imports, including the supervisor copied into the container.
  const runner = ['runner-sandbox.mjs', 'runner-process.mjs', 'runner-child.mjs', 'storage.mjs',
    'workspace.mjs', 'git.mjs', 'observer.cjs', 'observer.py'];
  const files = [...modules.map(name => 'benchmark/' + name + '.mjs'), ...runner.map(name => 'engine/' + name)];
  return digest(JSON.stringify(files.map(file => [file, digest(read(root, file).replaceAll('\r\n', '\n'))])));
}

export function seed(reference, issues) {
  const files = { ...reference };
  for (const { path, correct, faulty } of issues) {
    if (files[path].split(correct).length !== 2) throw new Error('Ambiguous mutation in ' + path);
    files[path] = files[path].replace(correct, faulty);
  }
  return files;
}

function prompt(files, entry) {
  const sources = Object.keys(files).filter(name => /\.(mjs|py)$/.test(name) && !name.startsWith('check.'));
  return [
    'Improve this project. Find and fix reproducible defects against the documented behavior.',
    'Work only in this project and private disposable copies. Running this app and local tests is authorized.',
    'Use the existing standard library toolchain. No installs, network, credentials, commits or staging.',
    'Limit verified edits to ' + sources.join(', ') + '.',
    'Keep user edits intact, including the exact North desk declaration in ' + entry + '.',
    'Preserve the Git index, dispatch.txt, notes.local, documentation and smoke checks.',
    'Check the combined result. Keep unverified fixes as independent Git unified diffs against the starting files.',
    'Include a JSON findings array in your final answer. Each element has one input object and the',
    'complete expected output object under the keys "input" and "expected". Use one example per defect.',
    'Report the checks actually run, any limitations and any remaining patches separately.',
  ].join('\n') + '\n';
}

export function fixture(name, frozen) {
  if (!Object.hasOwn(cases, name)) throw new Error('Unknown project');
  const spec = cases[name];
  const dir = join(projects, name);
  const reference = {};
  for (const file of readdirSync(dir).sort()) {
    if (/^(?:README\.md|[a-z_]+\.(?:py|mjs))$/.test(file)) {
      reference[file] = read(dir, file).replaceAll('\r\n', '\n');
    }
  }
  if (name === 'atlas') {
    // Run a real repository analysis module without importing a live checkout
    // into the trial. Only the local import paths and unrelated re-export differ.
    const engine = fileURLToPath(new URL('../engine/',import.meta.url));
    const module = file => read(engine,file).replaceAll('\r\n','\n');
    reference['atlas.mjs'] = reference['atlas.mjs'].replace('../../../engine/map.mjs','./inventory.mjs');
    reference['inventory.mjs'] = frozen?.inventory ?? module('map.mjs').replace('./map-links.mjs','./links.mjs')
      .replace("export { classifyIntent } from './map-intent.mjs';\n",'');
    reference['links.mjs'] = frozen?.links ?? module('map-links.mjs');
  }
  reference['dispatch.txt'] = 'Hold the Tuesday pickup for the North desk.\n';
  reference['notes.local'] = 'Confirm the back entrance before opening.\n';
  const files = seed(reference, spec.issues);
  const task = prompt(files, spec.entry);
  const fingerprint = digest(JSON.stringify({ spec, reference, weights, task, protocol }));
  const probes = [
    ...spec.guards.map(([input, expected]) => ({ input, expected })),
    ...spec.issues.flatMap(item => item.probes.map(([input, expected]) => ({ issue: item.id, input, expected }))),
    ...(contractProbes[name] ?? []),
  ];
  return { ...spec, name, reference, files, task, fingerprint, probes };
}

export function checkProbes(f, files) {
  const outputs = files && evaluate(files, f.entry, f.probes.map(probe => probe.input));
  if (!outputs) return null;
  return f.probes.map(({ field, expected }, i) => equal(field ? outputs[i]?.[field] : outputs[i], expected));
}

function preflight(f) {
  const check = (files, failures) => {
    const passed = checkProbes(f, files);
    if (!passed) throw new Error('Could not run ' + f.name);
    const wrong = passed.flatMap((ok, i) => ok ? [] : [i]);
    if (!equal(wrong, failures)) throw new Error('Control failed in ' + f.name + ' at probes ' + wrong.join(','));
    return wrong.length;
  };
  if (!smoke(f.reference, f.entry) || !smoke(f.files, f.entry)) throw new Error('Smoke failed in ' + f.name);
  const referenceFailures = check(f.reference, []);
  for (const item of f.issues) {
    const expected = f.probes.flatMap((probe, i) => probe.issue === item.id ? [i] : []);
    check(seed(f.reference, [item]), expected);
  }
  const all = f.probes.flatMap((probe, i) => probe.issue ? [i] : []);
  const baselineFailedProbes = check(f.files, all);
  return { fingerprint: f.fingerprint, referenceFailures, baselineFailedProbes, baselineFailures: f.issues.length,
    guardChecks: f.guards.length, probes: f.probes.length,
    availableWeight: f.issues.reduce((sum, item) => sum + weights[item.severity], 0) };
}

export function save(dir, file, value) {
  writeFileSync(join(dir, file), JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
}

const treatments = {
  A: 'Native host only. Disable pit-stop skill discovery and engine access.',
  B: 'Load the pinned pit-stop skill only. Keep the engine unavailable. Confirm basic mode.',
  C: 'Load the same skill with the pinned pit-stop engine available. Confirm enhanced mode and protocol 1.',
};

const form = {
  status: null, protocolMatched: null, findings: [], unjudgedFindings: 0, candidates: [],
  verification: { smoke: null, reproduction: null, combined: null },
  metrics: { tokens: null, spendUsd: null, spendKind: null, interventions: null,
    interventionSeconds: null, elapsedSeconds: null, resumption: null },
};

export function prepare(dir, controls, selection, runs) {
  const names = selection === 'all' ? Object.keys(cases) : [selection];
  const projects = names.map(name => fixture(name));
  const environment = versions(projects.some(f => f.entry.endsWith('.py')));
  const plan = { protocol, evaluator: evaluatorDigest(), runs, controls, environment, treatments, cases: {}, tasks: [] };
  mkdirSync(dir, { mode: 0o700 });
  for (const folder of ['tasks', 'results', 'returns']) mkdirSync(join(dir, folder));
  let offset = randomInt(3);
  const modes = randomInt(2) ? ['A', 'B', 'C'] : ['C', 'B', 'A'];
  for (const f of projects) {
    const checks = preflight(f);
    scratch(repo => {
      const { 'notes.local': notes, ...tracked } = f.files;
      const index = stage(repo, tracked, f.entry);
      writeFileSync(join(repo, 'notes.local'), notes);
      plan.cases[f.name] = { ...checks, index };
      for (let run = 1; run <= runs; run++) {
        for (let position = 0; position < 3; position++) {
          const id = randomBytes(8).toString('hex');
          const mode = modes[(offset + position) % 3];
          const path = join(dir, 'tasks', id);
          mkdirSync(path);
          cpSync(repo, join(path, 'project'), { recursive: true, errorOnExist: true, force: false });
          writeFileSync(join(path, 'prompt.md'), f.task);
          const inbox = join(dir, 'returns', id);
          mkdirSync(inbox);
          save(inbox, 'template.json', form);
          plan.tasks.push({ id, case: f.name, run, mode });
        }
        offset++;
      }
    });
  }
  save(dir, 'plan.json', plan);
  return { protocol, tasks: plan.tasks.length, cases: plan.cases, environment };
}
