import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readFileSync, realpathSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// This file also ships on its own. Never import code from a candidate engine.
export const entry = 'bin/pit-stop.mjs';
export const protocol = 1;
export const packageName = '@finn763/pit-stop';
export const stat = path => lstatSync(path, { throwIfNoEntry: false });
export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function overlaps(a, b) {
  const [left, right] = [a, b].map(path => join(resolve(path), sep).normalize('NFC').toLowerCase());
  return left.startsWith(right) || right.startsWith(left);
}

// Check each component before expanding an existing Windows short name.
// Missing suffixes stay lexical so overlap checks also work before creation.
export function checkedDirectory(path) {
  if (!isAbsolute(path)) throw new Error('Expected an absolute directory.');
  const full = resolve(path);
  let parent = parse(full).root;
  const windows = process.platform === 'win32';
  if (windows && parent.length !== 3) throw new Error('Expected a local drive path.');
  const parts = full.slice(parent.length).split(sep);
  for (const [index, part] of parts.entries()) {
    const next = join(parent, part);
    const info = stat(next);
    if (!info) return { path: join(parent, ...parts.slice(index)), exists: false };
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Unsafe directory.');
    parent = windows ? realpathSync.native(next) : next;
  }
  return { path: parent, exists: true };
}

export const directory = path => checkedDirectory(path).exists;

export function privateStat(path) {
  const info = stat(path);
  if (!info || (process.getuid && (info.uid !== process.getuid() || (info.mode & 0o022)))) {
    throw new Error('Missing or unsafe installation metadata.');
  }
  return info;
}

export function readReceipt(path) {
  if (!directory(dirname(path))) throw new Error('Missing receipt directory.');
  const raw = readRegular(path, privateStat(path)).toString();
  const record = parseJSON(raw);
  if (record?.name !== packageName || record.protocol !== protocol
      || typeof record.skill !== 'string' || !isAbsolute(record.skill)
      || !Array.isArray(record.runtime) || !Array.isArray(record.files)
      || JSON.stringify(record) !== raw) {
    throw new Error('Invalid installation receipt.');
  }
  return record;
}

function parseJSON(text) {
  try { return JSON.parse(text); } catch { return null; }
}

export function readRegular(path, info = stat(path)) {
  if (!info?.isFile() || info.nlink !== 1) throw new Error('Expected a single regular file.');
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = fstatSync(fd);
    if (opened.ino !== info.ino || opened.dev !== info.dev || opened.nlink !== 1
        || opened.size !== info.size || !opened.isFile()) {
      throw new Error('File changed while opening.');
    }
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

// Walk the actual tree. A receipt never supplies a path to open, copy or remove.
export function inventory(root, { visit, names, expected } = {}) {
  if (!directory(root)) throw new Error('Missing directory.');
  const entries = [['.', null, stat(root).mode & 0o777]];
  function walk(relative) {
    const path = join(root, relative);
    const info = stat(path);
    const known = expected?.[entries.length];
    if (expected && (known?.[0] !== relative || (info?.isFile() && known[3] !== info.size))) {
      throw new Error('Unexpected installation file or size.');
    }
    if (info?.isDirectory()) {
      entries.push([relative, null, info.mode & 0o777]);
      visit?.(relative, null);
      for (const child of readdirSync(path).sort()) walk(`${relative}/${child}`);
    } else {
      const bytes = readRegular(path, info);
      entries.push([relative, createHash('sha256').update(bytes).digest('hex'), info.mode & 0o777, info.size]);
      visit?.(relative, bytes, info.mode);
    }
  }
  for (const name of names ?? readdirSync(root).sort()) walk(name);
  return entries;
}

export function versionOf(root) {
  const pkg = parseJSON(readRegular(join(root, 'package.json')));
  if (pkg?.name !== packageName || typeof pkg.version !== 'string'
      || !/^1\.\d+\.\d+$/.test(pkg.version) || !stat(join(root, entry))?.isFile()) {
    throw new Error('Incompatible pit-stop package.');
  }
  return pkg.version;
}

export function handshake(root, version) {
  const engine = join(root, entry);
  const result = spawnSync(process.execPath, [engine, 'protocol'], {
    cwd: root, env: { PATH: '' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    timeout: 5000, killSignal: 'SIGKILL', maxBuffer: 4096, windowsHide: true,
  });
  if (result.status === 0 && !result.error) {
    const reply = parseJSON(result.stdout);
    if (reply?.name === 'pit-stop' && reply.version === version && reply.protocol === protocol) {
      return { mode: 'enhanced', engine, version, protocol };
    }
  }
  throw new Error('The engine protocol handshake failed.');
}

function inspect(base, root) {
  if (!directory(base)) throw new Error('Missing installation.');
  privateStat(base);
  const record = readReceipt(join(base, 'install.json'));
  // Compare both the invocation and the resolved module to catch redirected scripts.
  // Independent copies have their own trust source. Never walk a receipt-supplied path.
  const skill = [process.argv[1], fileURLToPath(import.meta.url)]
    .map(script => dirname(dirname(resolve(script))))
    .find(path => relative(path, record.skill) === '');
  if (skill && !same(inventory(skill, { expected: record.files }), record.files)) {
    throw new Error('The managed Skill has changed.');
  }
  if (!same(inventory(root, { expected: record.runtime }), record.runtime)
      || versionOf(root) !== record.version || stat(join(base, 'install.lock'))) {
    throw new Error('The engine is damaged, busy or incompatible.');
  }
  return record;
}

function locate(target = process.cwd()) {
  const basic = reason => ({ mode: 'basic', reason });
  if (Number(process.versions.node.split('.')[0]) < 22) return basic('Node.js 22 or newer is required.');
  try {
    const home = checkedDirectory(homedir()).path;
    const base = join(home, '.pit-stop');
    const root = join(base, 'engine');
    if (!directory(root)) return basic('The enhanced engine is not installed.');
    const project = realpathSync.native(target);
    if (!stat(project).isDirectory() || overlaps(project, realpathSync.native(base))) {
      return basic('The project and the private pit-stop directory must be separate.');
    }
    if (stat(join(base, 'install.lock'))) return basic('An installation is in progress or interrupted.');
    const record = inspect(base, root);
    let result;
    try {
      result = handshake(root, record.version);
    } catch {
      return basic('The engine protocol handshake failed.');
    }
    if (!same(record, inspect(base, root))) return basic('The engine changed during discovery.');
    if (stat(project).dev !== stat(base).dev) {
      return { ...result, dataHomeRequired:true,
        reason:'Publishing requires --data-home on the project volume, outside the project.' };
    }
    return result;
  } catch {
    return basic('Cannot verify the installed engine, Skill or project location.');
  }
}

if (import.meta.main ?? (process.argv[1] && stat(process.argv[1]) &&
    realpathSync.native(process.argv[1]) === realpathSync.native(fileURLToPath(import.meta.url)))) {
  console.log(JSON.stringify(locate(process.argv[2])));
}
