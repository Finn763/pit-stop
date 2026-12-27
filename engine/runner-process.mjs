import { spawn } from 'node:child_process';
import { access, constants, mkdtemp, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inside } from './storage.mjs';

const windows = process.platform === 'win32';
const limit = 1024 * 1024;
export const supervisor = fileURLToPath(new URL('./runner-child.mjs', import.meta.url));

export function environment(home, bin) {
  const base = windows ? [join(process.env.SystemRoot, 'System32'), process.env.SystemRoot] : ['/usr/bin', '/bin'];
  return {
    PATH: [bin, ...base].join(delimiter),
    HOME: home, USERPROFILE: home, TMPDIR: home, TEMP: home, TMP: home,
    LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', TZ: 'UTC', CI: '1', NO_COLOR: '1',
    NODE_V8_COVERAGE: '', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1',
    npm_config_offline: 'true', npm_config_audit: 'false', npm_config_update_notifier: 'false',
    PIP_NO_INDEX: '1', PIP_DISABLE_PIP_VERSION_CHECK: '1',
    GOPROXY: 'off', GOSUMDB: 'off', GOTOOLCHAIN: 'local', GOVCS: '*:off',
    GOENV: 'off', GOWORK: 'off', CGO_ENABLED: '0', GOMAXPROCS: '4',
    GOPATH: join(home, 'go'), GOCACHE: join(home, 'go-cache'),
    ...(windows && {
      SystemRoot: process.env.SystemRoot, WINDIR: process.env.SystemRoot,
      APPDATA: home, LOCALAPPDATA: home,
    }),
  };
}

async function interpreter(roots, name) {
  // Resolve before spawning. In particular, never let Windows search the project first.
  for (const bin of (process.env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(bin) || roots.some(root => inside(root, bin))) continue;
    try {
      const exe = await realpath(join(bin, windows ? name + '.exe' : name));
      if (roots.some(root => inside(root, exe)) || /[\\/]WindowsApps[\\/]/i.test(exe)) continue;
      if (!(await stat(exe)).isFile()) continue;
      await access(exe, constants.X_OK);
      return exe;
    } catch { /* Try the next installed interpreter. */ }
  }
}

// This translation only runs after command and private input validation.
// No source, diagnostic, or user-selected interpreter flag goes in argv.
export function scriptArgs([name, ...args], { fixture, observe }, observer) {
  if (name === 'node') {
    if (fixture) {
      args.pop();
      if (fixture.path.endsWith('.mjs')) args.push('--input-type=module');
      if (fixture.path.endsWith('.cjs')) args.push('--input-type=commonjs');
      args.push('-');
    }
    // The default spec reporter in recent Node versions calls node:assert
    // while formatting each case, including skips. TAP does not.
    if (observe) {
      const reporter = args.includes('--test') ? pathToFileURL(observer).href : 'tap';
      args.unshift('--require', observer, '--test-reporter=' + reporter);
    }
  } else if (observe) {
    const module = args.indexOf('-m');
    args.splice(module < 0 ? -1 : module, 0, observer, ...(fixture ? ['--stdin'] : []));
  } else if (fixture) {
    args[args.length - 1] = '-';
  }
  return [name, ...args];
}

export const observerFile = name => join(dirname(supervisor), name === 'node' ? 'observer.cjs' : 'observer.py');

export async function local(roots, argv, timeoutMs, plan = {}) {
  const [name, ...args] = scriptArgs(argv, plan, observerFile(argv[0]));
  if (name === 'node') args.unshift('--no-global-search-paths', '--require', join(dirname(supervisor), 'boundary.cjs'));
  const cwd = roots[0];
  const exe = name === 'node' ? process.execPath : await interpreter(roots, name);
  if (!exe) return { blocked: 'Trusted interpreter unavailable' };
  const temp = await realpath(tmpdir());
  if (roots.some(dir => inside(dir, temp))) return { blocked: 'Temporary directory inside project' };
  const home = await mkdtemp(join(temp, 'pit-stop-'));
  try {
    const env = environment(home, dirname(exe));
    // libuv ties non-detached Windows children to the spawning process's lifetime.
    const cmd = windows ? [process.execPath, supervisor, ...(plan.observe ? ['--observe'] : []), exe, ...args] : [exe, ...args];
    const raw = await capture(cmd, { cwd, env }, timeoutMs, undefined, plan.fixture?.source, plan.observe);
    return { ...raw, home };
  } finally {
    await rm(home, { recursive: true, force: true, maxRetries: 3 });
  }
}

export function capture([file, ...args], options, timeoutMs, stopContainer, input, observe = false) {
  return new Promise(resolve => {
    const child = spawn(file, args, {
      ...options, shell: false, windowsHide: true, detached: !windows,
      stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe', ...(observe ? ['pipe'] : [])],
    });
    if (input) {
      child.stdin.on('error', () => stop('Input failed'));
      child.stdin.end(input);
    }
    let issue, size = 0, evidenceSize = 0;
    const out = [], err = [], evidence = [];
    function killTree() {
      if (!child.pid) return;
      try {
        if (windows) child.kill('SIGKILL');
        else process.kill(-child.pid, 'SIGKILL');
      } catch { /* The group may already be empty. */ }
    }
    function stop(reason) {
      if (issue) return;
      issue = reason;
      if (stopContainer) stopContainer();
      killTree();
      child.stdout.destroy();
      child.stderr.destroy();
      child.stdio[3]?.destroy();
    }
    const timer = setTimeout(() => stop('Time limit exceeded'), timeoutMs);
    for (const [stream, chunks] of [[child.stdout, out], [child.stderr, err], [child.stdio[3], evidence]]) {
      if (!stream) continue;
      stream.on('data', bytes => {
        if (issue) return;
        if (chunks === evidence) {
          evidenceSize += bytes.length;
          if (evidenceSize > 32) return stop('Invalid assertion evidence');
        } else size += bytes.length;
        if (size > limit) return stop('Output limit exceeded');
        chunks.push(bytes);
      });
      stream.on('error', () => stop('Output capture failed'));
    }
    child.once('error', () => stop('Command could not start'));
    child.once('exit', () => { if (!windows) killTree(); });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      const count = Buffer.concat(evidence).toString('latin1');
      const raw = { code, signal, issue, stdout: Buffer.concat(out), stderr: Buffer.concat(err) };
      const match = /^(\d{1,15})(?::(\d{1,15}))?\n$/.exec(count);
      if (match) raw.assertions = Number(match[1]);
      if (match?.[2]) raw.emptyFiles = Number(match[2]);
      resolve(raw);
    });
  });
}
