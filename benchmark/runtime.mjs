import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function scratch(work) {
  const dir = mkdtempSync(join(tmpdir(), 'pit-bench-'));
  try {
    return work(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

// Read only plain files under a known root. The operator must stop writers first.
export function directory(root, ...parts) {
  let path = root;
  for (const part of ['', ...parts]) {
    path = join(path, part);
    const stat = lstatSync(path);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Expected a plain directory');
  }
  return path;
}

export function read(root, name, encoding = 'utf8') {
  const parts = name.split('/');
  if (parts.some(part => !/^[a-zA-Z0-9_. -]+$/.test(part) || /[. ]$/.test(part))) {
    throw new Error('Invalid relative file name');
  }
  const file = parts.pop();
  const path = join(directory(root, ...parts), file);
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 512 * 1024) throw new Error('Invalid file');
  return readFileSync(path, encoding);
}

export function materialize(path, files) {
  for (const [name, data] of Object.entries(files)) writeFileSync(join(path, name), data, { flag: 'wx' });
}

// A clean environment prevents inherited Git state, interpreter overrides and
// credential variables from entering a trial. It is not process isolation.
function invoke(cwd, command, args, input = '') {
  const env = {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: cwd, USERPROFILE: cwd,
    TMPDIR: cwd, TEMP: cwd, TMP: cwd, GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : devNull,
    GIT_TERMINAL_PROMPT: '0', GIT_CEILING_DIRECTORIES: dirname(cwd), LC_ALL: 'C', TZ: 'UTC',
  };
  return spawnSync(command, args, {
    cwd, env, input, encoding: 'utf8', windowsHide: true, timeout: 12_000, maxBuffer: 1024 * 1024,
    killSignal: 'SIGKILL',
  });
}

function git(dir, ...args) {
  const result = invoke(dir, 'git', ['-c', 'core.autocrlf=false', ...args]);
  if (result.status !== 0) throw new Error('Git failed during ' + args[0]);
  return result.stdout;
}

const init = dir => git(dir, 'init', '-q', '--template=', '--initial-branch=main', '--object-format=sha1');

// Status can refresh index timestamps. Compare semantic entries, the branch
// pointer and the staged loose objects that make the user's bytes recoverable.
function indexDigest(dir, project) {
  const entries = git(dir, 'ls-files', '-s', '-v', '-z').split('\0').filter(Boolean);
  if (entries.length > 32) throw new Error('Unexpected index size');
  const objects = entries.map(entry => {
    const id = entry.match(/^H \d+ ([a-f0-9]{40}) 0\t/)?.[1];
    if (!id) throw new Error('Unexpected index entry');
    return digest(read(project, '.git/objects/' + id.slice(0, 2) + '/' + id.slice(2), null));
  });
  return digest(JSON.stringify([read(project, '.git/HEAD'), entries, objects]));
}

export function stage(dir, files, entry) {
  init(dir);
  materialize(dir, files);
  writeFileSync(join(dir, entry), files[entry].replace('North desk', 'South desk'));
  git(dir, 'add', '--', '.');
  writeFileSync(join(dir, entry), files[entry]);
  return indexDigest(dir, dir);
}

export function inspectIndex(project) {
  const index = read(project, '.git/index', null);
  return scratch(dir => {
    init(dir);
    writeFileSync(join(dir, '.git', 'index'), index);
    return indexDigest(dir, project);
  });
}

export function apply(files, patch) {
  return scratch(dir => {
    materialize(dir, files);
    // Restrict edits to existing source files. Reject alternate path headers,
    // binary patches, renames, mode changes and new files.
    const allowed = new Set(Object.keys(files).filter(name => /\.(mjs|py)$/.test(name) && !name.startsWith('check.')));
    let modified = false;
    for (const line of patch.split('\n')) {
      if (/^(new |deleted |old |rename |copy |GIT |Binary )/.test(line)) return null;
      if (line.startsWith('diff --git ') && ![...allowed].some(name => line === 'diff --git a/' + name + ' b/' + name)) return null;
      if (/^(---|\+\+\+) /.test(line)) {
        const prefix = line.startsWith('---') ? '--- a/' : '+++ b/';
        if (!line.startsWith(prefix) || !allowed.has(line.slice(prefix.length))) return null;
        modified = true;
      }
    }
    if (!modified || invoke(dir, 'git', ['apply', '--whitespace=nowarn', '-'], patch).status !== 0) return null;
    return Object.fromEntries(Object.keys(files).map(name => [name, read(dir, name)]));
  });
}

let python;
function pythonCommand(dir) {
  if (python) return python;
  for (const command of process.platform === 'win32' ? ['python', 'python3'] : ['python3', 'python']) {
    const probe = invoke(dir, command, ['-I', '-S', '--version']);
    if (probe.status === 0 && /^Python 3\./.test(probe.stdout)) return python = command;
  }
  throw new Error('Python 3 is required for Python cases');
}

export function versions(needPython) {
  return scratch(dir => ({
    restricted: process.env.PIT_STOP_BENCH_RESTRICTED === '1',
    node: process.version, platform: process.platform, arch: process.arch,
    git: git(dir, '--version').trim(),
    python: needPython ? invoke(dir, pythonCommand(dir), ['-I', '-S', '--version']).stdout.trim() : null,
  }));
}

function execute(files, entry, input) {
  return scratch(dir => {
    materialize(dir, files);
    if (process.env.PIT_STOP_BENCH_RESTRICTED === '1') {
      const program = fileURLToPath(new URL('./sandbox.mjs', import.meta.url));
      const result = invoke(dir, process.execPath, [program,entry], input);
      if (result.status === 125 || result.error) throw new Error('Restricted scoring unavailable');
      return result;
    }
    if (entry.endsWith('.py')) {
      return invoke(dir, pythonCommand(dir), ['-B', '-E', '-s', '-S', '-X', 'utf8', entry], input);
    }
    return invoke(dir, process.execPath, [entry], input);
  });
}

export function smoke(files, entry) {
  return execute(files, entry.endsWith('.py') ? 'check.py' : 'check.mjs', '').status === 0;
}

export function evaluate(files, entry, inputs) {
  const result = execute(files, entry, inputs.map(input => JSON.stringify(input)).join('\n') + '\n');
  if (result.status !== 0) return null;
  const lines = result.stdout.trim().split(/\r?\n/);
  if (lines.length !== inputs.length) return null;
  try {
    return lines.map(line => JSON.parse(line));
  } catch {
    return null;
  }
}
