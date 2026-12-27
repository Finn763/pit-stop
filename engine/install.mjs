import {
  mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, rmdirSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkedDirectory, directory, entry, handshake, inventory, overlaps, packageName, privateStat,
  protocol, readReceipt, readRegular, same, stat, versionOf,
} from '../skills/pit-stop/scripts/locate.mjs';

const source = fileURLToPath(new URL('../', import.meta.url));
const privateDir = { mode: 0o700 };

function copyTree(from, to, names) {
  mkdirSync(to, privateDir);
  function visit(relative, bytes) {
    const path = join(to, relative);
    // Windows archives have no reliable Unix mode bits. Only the direct
    // CLI and the legacy shell launcher are invoked as executables.
    const launcher = relative === entry || relative === 'block-destructive';
    if (bytes === null) mkdirSync(path, privateDir);
    else writeFileSync(path, bytes, { flag: 'wx', mode: launcher ? 0o700 : 0o600 });
  }
  inventory(from, { names, visit });
}

function describe(paths, skill, expected) {
  const runtime = inventory(paths.root, { expected: expected?.runtime });
  const files = inventory(paths.skill, { expected: expected?.files });
  return { name: packageName, version: versionOf(paths.root), protocol, skill, runtime, files };
}

function verify(paths, skill) {
  const record = readReceipt(paths.receipt);
  if (record.skill !== skill || !same(record, describe(paths, skill, record))) {
    throw new Error('Installation changed or belongs to another Skill directory. Files preserved.');
  }
  return record;
}

// These helpers are loaded only on specific platforms or at check time.
// A protocol handshake alone cannot detect an incomplete distribution.
const runtimeFiles = ['engine/runner-child.mjs','engine/observer.cjs','engine/observer.py',
  'engine/boundary.cjs','engine/metadata-windows.ps1'];
const skillFiles = ['SKILL.md','references/engine.md','references/guardrails.md','references/audit.md',
  'references/fix.md','references/ideas.md','references/report.md','references/review.md',
  'references/verification.md','templates/report.md','templates/run.md','scripts/locate.mjs'];

function prepare(paths, skill) {
  copyTree(source, paths.root, ['bin', 'engine', 'package.json']);
  copyTree(join(source, 'hooks'), join(paths.root, 'hooks'),
    ['block-destructive', 'run-hook.cmd', 'block-destructive.mjs', 'guard.mjs']);
  copyTree(join(source, 'skills/pit-stop'), paths.skill);
  for (const [base,files] of [[paths.root,runtimeFiles],[paths.skill,skillFiles]]) {
    for (const file of files) {
      if (!stat(join(base,file))?.isFile() || !readRegular(join(base,file)).length) throw new Error('Incomplete package component ' + file);
    }
  }
  // The installed CLI can manage itself after its source package is gone.
  const locator = 'scripts/locate.mjs';
  const internal = join(paths.root, 'skills/pit-stop', locator);
  mkdirSync(dirname(internal), { ...privateDir, recursive: true });
  writeFileSync(internal, readRegular(join(paths.skill, locator)), { flag: 'wx', mode: 0o600 });
  const record = describe(paths, skill);
  writeFileSync(paths.receipt, JSON.stringify(record), { flag: 'wx', mode: 0o600 });
  handshake(paths.root, record.version);
  if (!same(record, verify(paths, skill))) throw new Error('Staged installation changed during the probe.');
  return record;
}

function pin(path) {
  const original = stat(path);
  return () => {
    const current = directory(path) && stat(path);
    if (!current || current.dev !== original.dev || current.ino !== original.ino) {
      throw new Error('The installation directory was replaced. Files preserved.');
    }
  };
}

function move(from, to) {
  if (!directory(dirname(from)) || !directory(dirname(to))) throw new Error('Missing install directory.');
  if (stat(to)) throw new Error('Installation destination is occupied. Files preserved.');
  renameSync(from, to);
}

// Each rename stays on its own filesystem, including a custom Skill location.
function replace(active, previous, remove) {
  const engineTemp = mkdtempSync(join(dirname(active.root), '.pit-stop-'));
  const checkEngineTemp = pin(engineTemp);
  let skillTemp, checkSkillTemp, replacement;
  let preserve = false;
  const moves = [];
  function paths(name) {
    return {
      root: join(engineTemp, name), skill: join(skillTemp, name),
      receipt: join(engineTemp, name + '.json'),
    };
  }
  function transfer(from, to) {
    for (const key of ['root', 'skill', 'receipt']) {
      move(from[key], to[key]);
      moves.push([to[key], from[key]]);
    }
  }
  try {
    skillTemp = mkdtempSync(join(dirname(active.skill), '.pit-stop-'));
    checkSkillTemp = pin(skillTemp);
    const backup = paths('previous');
    const staged = paths('next');
    const next = remove ? null : prepare(staged, active.skill);
    checkEngineTemp();
    checkSkillTemp();
    if (previous && !same(verify(active, active.skill), previous)) {
      throw new Error('Installation changed during preparation.');
    }
    if (same(previous, next)) return { version: next?.version, changed: false };
    if (previous) transfer(active, backup);
    if (next) {
      replacement = next;
      transfer(staged, active);
      if (!same(verify(active, active.skill), next)) throw new Error('Installation changed.');
    }
    // A writer with an open file can still change the displaced installation.
    if (previous && !same(verify(backup, active.skill), previous)) throw new Error('Installation changed.');
    return { version: (next ?? previous).version, changed: true };
  } catch (error) {
    try {
      for (const [from, to] of moves.reverse()) move(from, to);
      if (replacement && !same(verify(paths('next'), active.skill), replacement)) {
        throw new Error('Replacement changed during rollback.');
      }
    } catch {
      preserve = true;
      throw new Error('Installation interrupted. Inspect retained .pit-stop-* directories before retrying.');
    }
    throw error;
  } finally {
    if (!preserve) {
      checkEngineTemp();
      rmSync(engineTemp, { recursive: true, force: true });
      if (skillTemp) {
        checkSkillTemp();
        rmSync(skillTemp, { recursive: true, force: true });
      }
    }
  }
}

export function manageInstall(action, { home = homedir(), skillsDir } = {}) {
  if (!['install', 'update', 'uninstall'].includes(action)) throw new Error('Unknown installation action.');
  if (Number(process.versions.node.split('.')[0]) < 22) throw new Error('Node.js 22 or newer is required.');
  const user = checkedDirectory(home).path;
  const base = join(user, '.pit-stop');
  const root = join(base, 'engine');
  const parent = skillsDir === undefined ? join(user, '.agents/skills') : checkedDirectory(skillsDir).path;
  const skill = join(parent, 'pit-stop');
  const receipt = join(base, 'install.json');
  const result = { action, engine: join(root, entry), skill, protocol };
  if (overlaps(base, skill)) throw new Error('The Skill must be outside the private engine and state directory.');
  if (action !== 'uninstall' && ['bin', 'engine', 'hooks', 'skills/pit-stop'].some(name =>
    overlaps(join(source, name), base) || overlaps(join(source, name), skill))) {
    throw new Error('Install or update from a separate trusted package.');
  }
  const hasBase = directory(base);
  const hasSkill = directory(skill);
  if (action === 'uninstall' && !hasBase && !hasSkill) return { ...result, changed: false };
  if (!hasBase) mkdirSync(base, { ...privateDir, recursive: true });
  privateStat(base);
  const lock = join(base, 'install.lock');
  try {
    mkdirSync(lock, privateDir);
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('An installation is in progress or interrupted.');
    throw error;
  }
  const checkLock = pin(lock);
  try {
    // Opt-in only. The host must honor direct argv, use a clean environment and
    // block launch failures. Never install project-relative hooks in user settings.
    if (action !== 'uninstall') result.claudeHook = {
      matcher: '^(Bash|PowerShell)$',
      hooks: [{
        type: 'command', command: realpathSync.native(process.execPath),
        args: [join(root, 'hooks/block-destructive.mjs')], timeout: 10, onFailure: 'block',
      }],
    };
    const active = { root, skill, receipt };
    const installed = stat(receipt);
    if (!installed && (stat(root) || stat(skill))) {
      throw new Error('Refusing to replace an unmanaged engine or Skill.');
    }
    if (!installed && action === 'uninstall') return { ...result, changed: false };
    if (!installed && action === 'update') throw new Error('Install pit-stop before updating.');
    const previous = installed ? verify(active, skill) : null;
    if (!hasSkill) mkdirSync(dirname(skill), { ...privateDir, recursive: true });
    return { ...result, ...replace(active, previous, action === 'uninstall') };
  } finally {
    checkLock();
    rmdirSync(lock);
  }
}
