import { posix as path } from 'node:path';
import { analyze, link } from './map-links.mjs';
export { classifyIntent } from './map-intent.mjs';

const MAX_MODULES = 64;
const MAX_JSON = 256 * 1024;
const MAX_PATH = 512;
const SAMPLE = 8;
const MAX_READS = 2048;
const MAX_FILE = 128 * 1024;
const MAX_TEXT = 8 * 1024 * 1024;

const manifest = /^(?:package\.json|pnpm-workspace\.yaml|deno\.jsonc?|pyproject\.toml|setup\.(?:cfg|py)|requirements(?:[-_.][\w.-]+)?\.txt|Pipfile|go\.(?:mod|work)|Cargo\.toml|pom\.xml|(?:settings|build)\.gradle(?:\.kts)?|.*\.(?:cs|fs|vb)proj|Gemfile|composer\.json|CMakeLists\.txt|Package\.swift|pubspec\.yaml|mix\.exs)$/i;
const source = /\.(?:[cm]?[jt]sx?|vue|svelte|py[iw]?|go|rs|java|kt[s]?|scala|[ch](?:pp|xx)?|cc|cs|fs|vb|swift|m[m]?|dart|php|rb|lua|r|exs?|sql|sh|ps1|pl|zig|hs|clj)$/i;
const testPath = /(?:^|\/)(?:__tests__|tests?|specs?|e2e|integration-tests?)\/|(?:^|\/)test[_-]|(?:^|[./_-])(?:tests?|spec)\./i;
const entry = /(?:^|\/)(?:__main__|main|index|cli|manage|app|application|program|server|startup)\.[^.]+$|\/bin\/[^/]+$|^bin\/[^/]+$|(?:^|\/)lib\.rs$/i;
const critical = /(?:^|[._/-])(?:auth(?:n|z|entication|orization)?|login|session|permission|access|security|payment|billing|checkout|order|transaction|balance|wallet|invoice|migration|encryption|credential|password|token|account|tenant)s?(?=[._/-]|$)/i;

function ownerOf(file, roots) {
  const dir = path.dirname(file);
  for (let p = dir; p !== '.'; p = path.dirname(p)) {
    if (roots.has(p)) return p;
  }
  const workspace = /^(?:apps|packages|services|libs|crates|modules|plugins|projects|cmd)\/[^/]+(?=\/)/.exec(file);
  if (workspace) return workspace[0];
  if (roots.has('.') || dir === '.') return '.';
  return /^(?:src|lib)\/[^/]+(?=\/)/.exec(file)?.[0] ?? file.split('/', 1)[0];
}

function inScope(file, scope) {
  if (!scope.size || scope.has('.')) return true;
  for (let p = file; p !== '.'; p = path.dirname(p)) {
    if (scope.has(p)) return true;
  }
  return false;
}

function inventory(files, { scope = [], deep = [], churn = {} }) {
  const paths = [...new Set(files)].sort();
  const roots = new Set(paths.filter(p => manifest.test(path.basename(p))).map(p => path.dirname(p)));
  const requested = new Set(scope.map(p => p.replace(/\/+$/, '').replace(/^\.\//, '')));
  const reviewed = new Set(deep);
  const modules = new Map();
  const records = new Map();
  for (const file of paths) {
    const root = ownerOf(file, roots);
    if (!modules.has(root)) modules.set(root, { path: root, records: [], dependencies: new Set(), dependencyCount: 0, testLinks: [] });
    const owner = modules.get(root);
    const selected = inScope(file, requested);
    const name = path.basename(file);
    const isTest = testPath.test(file) || /(?:Test[s]?|Spec)\.[^.]+$/.test(name);
    const code = source.test(file);
    const changes = churn[file];
    const record = {
      path: file, owner, selected, code, isTest,
      manifest: manifest.test(name),
      entry: code && !isTest && entry.test(file),
      critical: code && !isTest && critical.test(file.replace(/([a-z])([A-Z])/g, '$1-$2')),
      churn: Number.isSafeInteger(changes) && changes > 0 ? changes : 0,
      status: selected && reviewed.has(file) ? 'deep' : 'uncovered',
      complexity: 0, callers: 0, linked: false,
    };
    owner.records.push(record);
    records.set(file, record);
  }
  return { modules, records };
}

// Bound each signal so a busy file cannot dominate the entire investigation.
function priority(r) {
  return 40 * r.critical + 10 * r.entry + 5 * r.code + 4 * (r.code && !r.isTest && !r.linked)
    + Math.min(10, Math.log2(1 + r.churn) * 2) + Math.min(10, r.complexity)
    + Math.min(12, 3 * r.callers);
}

function scan(records, read) {
  if (!read) return;
  let remaining = MAX_TEXT;
  const candidates = [...records.values()].filter(r => r.selected && (r.code || r.manifest));
  candidates.sort((a, b) => priority(b) - priority(a));
  // Sample a module's most important file, manifest and test before going wider.
  const queue = new Set();
  const seen = new Set();
  for (const top of candidates) {
    const { owner } = top;
    if (seen.has(owner)) continue;
    seen.add(owner);
    const group = owner.records;
    queue.add(top);
    const manifest = group.find(r => r.selected && r.manifest);
    const test = group.find(r => r.selected && r.isTest && r.code);
    if (manifest) queue.add(manifest);
    if (test) queue.add(test);
    if (queue.size >= MAX_READS) break;
  }
  for (const r of candidates) {
    if (queue.size >= MAX_READS) break;
    queue.add(r);
  }
  for (const r of [...queue].slice(0, MAX_READS)) {
    if (remaining <= 0) break;
    const text = read(r.path);
    if (typeof text !== 'string') continue;
    remaining -= Math.min(text.length, MAX_FILE);
    if (remaining < 0 || text.length > MAX_FILE || text.includes('\0')) continue;
    if (r.status !== 'deep') r.status = 'scanned';
    analyze(r, text);
  }
}

function counts(records) {
  let inScope = 0, scanned = 0, deep = 0, uncovered = 0;
  for (const r of records) {
    if (r.selected) inScope++;
    if (r.status === 'deep') deep++;
    else if (r.status === 'scanned') scanned++;
    else uncovered++;
  }
  return { inScope, scanned, deep, uncovered };
}

function sample(records, predicate) {
  const paths = [];
  for (const r of records) {
    if (r.path.length <= MAX_PATH && predicate(r)) paths.push(r.path);
    if (paths.length === SAMPLE) break;
  }
  return paths;
}

function summarize(owner) {
  const { path, records, dependencies, dependencyCount, testLinks } = owner;
  const ranked = records.filter(r => r.selected && r.status !== 'deep').sort((a, b) => priority(b) - priority(a));
  const sum = key => records.reduce((n, r) => Math.min(Number.MAX_SAFE_INTEGER, n + r[key]), 0);
  return {
    path, files: records.length, ...counts(records),
    manifests: sample(records, r => r.manifest),
    manifestCount: sum('manifest'),
    entrypoints: sample(records, r => r.entry),
    entrypointCount: sum('entry'),
    tests: sample(records, r => r.isTest),
    testCount: sum('isTest'), linkedSources: sum('linked'),
    dependencies: [...dependencies].filter(p => p.length <= MAX_PATH).sort().slice(0, SAMPLE),
    dependencyCount, testLinks,
    critical: sum('critical'), churn: sum('churn'), complexity: sum('complexity'), callers: sum('callers'),
    focus: sample(ranked, () => true),
  };
}

export function readerLimit({ agents = 0, remainingUsd = null }) {
  if (!Number.isSafeInteger(agents) || agents < 1) return 0;
  // One wave, at most four seats. Reduce fan-out as phase headroom shrinks.
  const budget = remainingUsd === null ? 2 : Number.isFinite(remainingUsd) ? Math.ceil(remainingUsd / 5) : 0;
  return Math.min(agents, budget, 4);
}

function score(owner) {
  let best = -2;
  for (const r of owner.records) {
    if (r.selected) best = Math.max(best, r.status === 'deep' || r.path.length > MAX_PATH ? -1 : priority(r));
  }
  return best;
}

const bytes = value => Buffer.byteLength(JSON.stringify(value));

/** Structural ownership spans the inventory. Only in-scope files may be read or assigned. */
export function mapProject(files, options = {}) {
  const { records, modules: owners } = inventory(files, options);
  scan(records, options.read);
  link(records, SAMPLE, MAX_PATH);
  const coverage = counts(records.values());
  coverage.total = records.size;
  coverage.outOfScope = records.size - coverage.inScope;
  coverage.omittedModules = owners.size;
  for (const status of ['scanned', 'deep', 'uncovered']) {
    coverage[status + 'Paths'] = sample(records.values(), r => r.status === status);
  }
  const result = { modules: [], coverage, parallelism: 0, tasks: [] };
  let remaining = MAX_JSON - bytes(result);
  const limit = readerLimit(options);
  const ranked = [...owners.values()].filter(m => m.path.length <= MAX_PATH);
  for (const owner of ranked) owner.score = score(owner);
  ranked.sort((a, b) => b.score - a.score);
  for (const owner of ranked.slice(0, MAX_MODULES)) {
    const module = summarize(owner);
    const task = result.tasks.length < limit && module.focus.length
      ? { module: module.path, paths: module.focus, readOnly: true, recursive: false } : null;
    remaining -= bytes(module) + 1 + (task ? bytes(task) + 1 : 0);
    if (remaining < 0) break;
    result.modules.push(module);
    coverage.omittedModules--;
    if (task) result.tasks.push(task);
  }
  result.parallelism = result.tasks.length;
  return result;
}
