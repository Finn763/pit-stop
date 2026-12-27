import { createHash } from 'node:crypto';
import { lstat, realpath } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { local } from './runner-process.mjs';
import { sandbox } from './runner-sandbox.mjs';
import { inside } from './storage.mjs';
import { permitted } from './workspace.mjs';

const types = new Set(['test', 'probe', 'measure', 'build', 'install']);
const granted = (grants, name) => Object.hasOwn(grants, name) && grants[name] === true;

function denial(check, grants) {
  if (!grants || !granted(grants, 'execute')) return 'Execution requires authorization';
  if (['trusted', 'restricted', 'network', 'offline', 'build', 'install'].some(key =>
    grants[key] !== undefined && (!Object.hasOwn(grants, key) || typeof grants[key] !== 'boolean'))) {
    return 'Invalid execution grant';
  }
  if (!check || !types.has(check.type) || !Array.isArray(check.argv) || !check.argv.length ||
      check.argv.length > 128 || Array.from(check.argv).some(arg =>
        typeof arg !== 'string' || !arg || arg.length > 1024 || /[\x00-\x1f\x7f]/.test(arg)) ||
      (check.timeoutMs !== undefined &&
        (!Number.isSafeInteger(check.timeoutMs) || check.timeoutMs < 1 || check.timeoutMs > 300_000)) ||
      (check.network !== undefined && typeof check.network !== 'boolean')) return 'Invalid check';
  if (check.network) return granted(grants, 'network')
    ? 'Network checks are unsupported' : 'Network access requires authorization';
  if (check.prepare !== undefined) {
    if (!['test', 'build'].includes(check.type) || !['npm-ci', 'npm-install'].includes(check.prepare)) {
      return 'Unsupported check preparation';
    }
    if (!granted(grants, 'install')) return 'Preparation requires install authorization';
  }
  if (['install', 'build'].includes(check.type) && !granted(grants, check.type)) {
    return 'Build and install checks require their own authorization';
  }
}

function safeFile(name, type) {
  if (!/^(?:\.\/)?[\w.][\w./ -]*$/.test(name) || !permitted(name.replace(/^\.\//, ''))) return false;
  const lower = name.toLowerCase();
  if (/(?:^|\/)(?:npm|pnpm|npx|yarn|pip|tsc|make|bash|cmd|sh)(?:[.-]|$)/.test(lower)) return false;
  if (/(?:publish|release|deploy|upload|push|curl|wget|download|network|fetch|http|npm-cli|npx-cli|pip-cli|shell|eval)/.test(lower)) return false;
  if (type !== 'build' && /(?:build|compile|bundle|webpack|rollup)/.test(lower)) return false;
  return type === 'install' || !/(?:install|setup|bootstrap)/.test(lower);
}

function command({ argv, type }) {
  const [exe, ...args] = argv;
  if (exe === 'npm') {
    if (type === 'build' && args.length === 2 && args[0] === 'run' && args[1] === 'build') {
      return ['npm', '--offline', 'run', 'build'];
    }
    if (type === 'install' && args.length === 1 && ['ci', 'install'].includes(args[0])) {
      return ['npm', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', ...args];
    }
    return;
  }
  if (exe === 'go' && type === 'test' && args[0] === 'test' &&
      args.slice(1).every(arg => /^(?:\.|\.\/(?:[\w-]+\/)*(?:[\w-]+|\.\.\.))$/.test(arg))) {
    return ['go', 'test', '-json', '-count=1', ...args.slice(1)];
  }
  const node = exe === 'node' || exe === process.execPath;
  const python = exe === 'python' || exe === 'python3';
  if (!node && !python) return;
  const base = node ? ['node'] : [exe, '-B', '-s', '-E'];
  const file = name => safeFile(name, type) && (node ? /\.[cm]?js$/.test(name) : /\.py$/.test(name));
  if (type === 'probe' && args.length === 1 && args[0] === '--version') return [...base, ...args];
  if (args.length === 1 && file(args[0])) return [...base, ...args];
  if (python && args.length === 2 && args[0] === '-B' && file(args[1])) return [...base, args[1]];
  if (node && type === 'probe' && args.length === 2 && args[0] === '--check' && file(args[1])) {
    return [...base, ...args];
  }
  if (type !== 'test') return;
  if (node && args[0] === '--test' && args.slice(1).every(file)) {
    return [...base, ...args];
  }
  if (python && args[0] === '-m' && args[1] === 'unittest' &&
      args.slice(2).every(arg => ['-v', '-q'].includes(arg) || (safeFile(arg, type) && /^[\w./]+$/.test(arg)))) {
    return [...base, ...args];
  }
}

async function validFixture(root, { type, argv }, fixture) {
  if (!fixture || !Object.hasOwn(fixture, 'path') || !Object.hasOwn(fixture, 'source') ||
      !['test', 'measure'].includes(type) || argv.length !== 2 ||
      !['node', 'python', 'python3'].includes(argv[0]) || argv[1] !== fixture.path ||
      !safeFile(fixture.path, type) || fixture.path.includes('/') ||
      typeof fixture.source !== 'string' || !fixture.source.length || fixture.source.length > 65536 ||
      fixture.source.includes('\0')) return false;
  try {
    await lstat(join(root, fixture.path));
    return false;
  } catch (error) { return error.code === 'ENOENT'; }
}

async function confined(cwd, argv, type) {
  for (const arg of argv.slice(1)) {
    if (!/\.(?:[cm]?js|py)$/.test(arg)) continue;
    const path = await realpath(join(cwd, arg));
    if (!inside(cwd, path) || !safeFile(relative(cwd, path).replaceAll('\\', '/'), type)) return false;
  }
  return true;
}

function outcome(type, argv, { issue, signal, code, stdout, stderr, emptyFiles }) {
  const error = reason => ({ status: 'error', reason });
  if (issue === 'Time limit exceeded') return { status: 'timeout', reason: issue };
  if (issue) return error(issue);
  if (signal || code === null || code < 0 || code >= 125) return error('Process terminated abnormally');
  const output = stdout.toString() + '\n' + stderr.toString();
  const runtimeError = /^(?:# )?(?:Error|TypeError|RangeError|ReferenceError|SyntaxError|ImportError|ModuleNotFoundError|ERROR|FATAL ERROR)(?: \[[^\]]+\])?:/m;
  if (code && (runtimeError.test(output) ||
      /(?:MODULE_NOT_FOUND|ERR_MODULE|ERR_UNKNOWN_FILE_EXTENSION|No such file or directory|^FAILED \(.*\berrors=)/m.test(output) ||
      (output.includes('Traceback (most recent call last)') && !/^AssertionError\b/m.test(output)))) {
    return error('Runtime or dependency error');
  }
  if (type === 'measure') {
    const value = stdout.toString().trim();
    if (code || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value) || !Number.isFinite(Number(value))) {
      return error('Expected a single finite measurement');
    }
    return { status: 'passed', metric: Number(value) };
  }
  let tests;
  if (type === 'test') {
    const node = /^(?:#|ℹ) tests (\d+)\s*$/m.exec(output);
    const python = /^Ran (\d+) tests? in [^\r\n]+\r?\n\r?\n(OK|FAILED)(?: \(([^\r\n]*)\))?\r?$/m.exec(output);
    if (argv[0] === 'go') {
      let events;
      try {
        events = stdout.toString().trim().split(/\r?\n/).map(line => JSON.parse(line));
      } catch { return error('Go test runner error'); }
      const completed = events.filter(e => e.Test && (e.Action === 'pass' || e.Action === 'fail'));
      if (events.some(e => e.Action === 'build-fail' || e.FailedBuild) ||
          Boolean(code) !== completed.some(e => e.Action === 'fail')) return error('Go test runner error');
      tests = completed.length;
    } else if (node) {
      const count = name => Number(output.match(new RegExp('^(?:#|ℹ) ' + name + ' (\\d+)\\s*$', 'm'))?.[1]);
      tests = count('pass') + count('fail');
      if (count('cancelled') !== 0 || tests + count('skipped') + count('todo') !== Number(node[1]) ||
          Boolean(count('fail')) !== Boolean(code)) return error('Incomplete test run');
      if (argv.includes('--test')) {
        if (emptyFiles === undefined || emptyFiles > count('pass')) return error('Incomplete test observation');
        tests -= emptyFiles;
      }
    } else if (python) {
      const flags = python[3] ?? '';
      if (code ? python[2] !== 'FAILED' || !flags.startsWith('failures=') : python[2] !== 'OK') {
        return error('Incomplete unittest run');
      }
      tests = Number(python[1]) - Number(flags.match(/\bskipped=(\d+)/)?.[1] ?? 0)
        - Number(flags.match(/\bexpected failures=(\d+)/)?.[1] ?? 0);
    } else if (argv.includes('--test') || argv.includes('unittest') ||
        /(?:\b0 tests?\b|\bno tests\b|^1\.\.0\b|\btests?:?\s+0\b)/im.test(output)) {
      return error('No confirmed tests');
    }
    if (tests !== undefined && (!Number.isSafeInteger(tests) || tests < 1)) return error('No tests executed');
    if (code > 1) return error('Test runner error');
  }
  const result = code ? { status: 'failed', reason: 'Check failed' } : { status: 'passed' };
  if (tests) result.tests = tests;
  return result;
}

// Preserve even non-UTF8 diagnostics. Only the actual temporary roots and
// framework-generated duration fields can vary in the comparison hash.
function failureDigest(root, argv, raw) {
  function normalize(bytes) {
    let text = bytes.toString('latin1');
    for (const [path, replacement] of [[root, '<work>'], [raw.home, '<home>']]) {
      if (!path) continue;
      const forms = [pathToFileURL(path).href + '/', path + '/', (path + '\\').replaceAll('\\', '\\\\'), path + '\\'];
      for (const form of forms) text = text.replaceAll(Buffer.from(form).toString('latin1'), replacement + '/');
    }
    return text;
  }
  let stdout = normalize(raw.stdout), stderr = normalize(raw.stderr);
  if (argv[0] === 'node' && stdout.startsWith('TAP version ')) {
    stdout = stdout.replace(/^(( *)(?:not )?ok \d+[^\n]*\n\2  ---\r?\n\2  duration_ms: )\d+(?:\.\d+)?(?=\r?$)/gm, '$1<time>')
      .replace(/\n# duration_ms \d+(?:\.\d+)?(?=\r?\n?$)/, '\n# duration_ms <time>');
  }
  if (argv[0] === 'python' || argv[0] === 'python3') {
    stderr = stderr.replace(/^(-{70}\r?\nRan \d+ tests? in )\d+(?:\.\d+)?s(?=\r?\n\r?\nFAILED \()/gm, '$1<time>s');
  }
  return createHash('sha256').update(stdout, 'latin1').update(stderr, 'latin1').digest('hex');
}

export async function capabilities() {
  const restrictedTools = { node: false, python: false, python3: false, npm: false, go: false };
  try {
    const probe = await sandbox([], ['node', '--version'], 5000);
    if (!probe.issue && probe.code === 0 && probe.stdout.toString().trim() === process.version) {
      restrictedTools.node = true;
      for (const tool of ['python3', 'npm']) {
        const result = await sandbox([], [tool, '--version'], 5000);
        restrictedTools[tool] = !result.issue && result.code === 0 &&
          (tool === 'npm' ? /^\d+\.\d+\.\d+/ : /^Python 3\./).test(result.stdout.toString());
      }
      restrictedTools.python = restrictedTools.python3;
      return { restricted: true, backend: 'rootless-runc', restrictedTools };
    }
    if (probe.blocked) return { restricted: false, reason: probe.blocked, restrictedTools };
  } catch { /* Unavailable hosts must fail closed. */ }
  return { restricted: false, reason: 'Restricted execution probe failed', restrictedTools };
}

export async function runCheck(cwd, check, grants, fixture) {
  const start = performance.now();
  const finish = (result, raw = {}) => ({
    ...result, code: raw.code ?? null, durationMs: Math.round(performance.now() - start),
    digest: createHash('sha256').update(raw.stdout ?? '').update(raw.stderr ?? '').digest('hex'),
  });
  const blocked = reason => finish({ status: 'blocked', reason });
  try {
    const reason = denial(check, grants);
    if (reason) return blocked(reason);
    const { type, timeoutMs = 30_000 } = check;
    const argv = command(check);
    if (!argv) return blocked('Unsupported command');
    const hostAuthorized = granted(grants, 'network') || granted(grants, 'offline');
    const restricted = !granted(grants, 'trusted') || granted(grants, 'restricted') ||
      !hostAuthorized || type === 'build' || type === 'install' || !!check.prepare;
    const root = await realpath(cwd);
    if (fixture !== undefined && !await validFixture(root, check, fixture)) return blocked('Invalid private check');
    const roots = [root];
    if (grants.projectRoot !== undefined) roots.push(await realpath(grants.projectRoot));
    const node = await realpath(process.execPath);
    if (roots.some(dir => inside(dir, node))) return blocked('Interpreter inside project');
    if (!restricted && !fixture && !await confined(root, argv, type)) return blocked('Command outside allowed project scope');
    const observe = type === 'test' && ['node', 'python', 'python3'].includes(argv[0]);
    const plan = { observe, fixture, prepare: check.prepare };
    const raw = restricted ? await sandbox(roots, argv, timeoutMs, undefined, plan)
      : await local(roots, argv, timeoutMs, plan);
    if (raw.blocked) return blocked(!hostAuthorized && granted(grants, 'trusted') &&
      !granted(grants, 'restricted') && !check.prepare && !['build', 'install'].includes(type)
      ? 'Restricted execution unavailable and local execution requires offline or network authorization'
      : raw.blocked);
    const backend = restricted ? 'rootless-runc' : 'trusted-local';
    const result = outcome(type, argv, raw);
    if (!restricted) result.processIsolation = 'best-effort';
    if (observe && ['passed', 'failed'].includes(result.status)) {
      if (raw.assertions === undefined) {
        result.status = 'error';
        result.reason = 'Assertion observation unavailable';
      } else result.assertions = raw.assertions;
    }
    if (result.status === 'failed' && type === 'test') result.failureDigest = failureDigest(root, argv, raw);
    return finish({ ...result, backend }, raw);
  } catch {
    return finish({ status: 'error', reason: 'Check preparation or cleanup failed' });
  }
}
