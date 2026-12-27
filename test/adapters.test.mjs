import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { closeSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';

const root = resolve(import.meta.dirname, '..');
const read = file => readFileSync(join(root, file), 'utf8');
const json = file => JSON.parse(read(file));
const payload = command => JSON.stringify({ tool_input: { command } });
const windows = process.platform === 'win32';
const nodeDir = dirname(process.execPath);

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'pit-stop test '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function launch(exe, args, cwd, input, path = nodeDir, { env: overrides, ...extra } = {}) {
  const env = { PATH: path, SystemRoot: process.env.SystemRoot, TEMP: cwd, TMP: cwd,
    HOME: cwd, USERPROFILE: cwd, ...overrides };
  const options = { cwd, env, encoding: 'utf8', timeout: 10000, windowsHide: true, ...extra };
  let result;
  if (!windows && exe !== process.execPath) {
    // A shell can reject an invalid runtime before reading stdin. Give it
    // a complete descriptor so the parent's pipe cannot race that exit.
    const file = join(cwd,'.guard-input');
    writeFileSync(file, input, { flag: 'wx', mode: 0o600 });
    const fd = openSync(file, 'r');
    try {
      unlinkSync(file);
      result = spawnSync(exe, args, { ...options, stdio: [fd, 'pipe', 'pipe'] });
    } finally { closeSync(fd); }
  } else result = spawnSync(exe, args, { ...options, input });
  assert.ifError(result.error);
  return result;
}

function verdict(result, code) {
  assert.equal(result.status, code, result.stderr);
  assert.equal(result.stdout, '');
  if (code === 0) assert.equal(result.stderr, '');
  else assert.match(result.stderr, /blocked/i);
}

const shells = windows
  ? ['sh', 'bash'].map(name => join(process.env.ProgramFiles, 'Git', 'bin', name + '.exe'))
  : ['/bin/sh', '/bin/bash'];
const [sh, bash] = shells;

test('guard extensionless entry runs directly and under sh, including without Node', t => {
  if (!existsSync(sh)) return t.skip('No POSIX shell executable');
  const cwd = scratch(t);
  const hooks = join(cwd, 'hooks');
  cpSync(join(root, 'hooks'), hooks, { recursive: true });
  const script = join(hooks, 'block-destructive');
  const direct = windows ? [sh, ['-c', 'exec ./hooks/block-destructive']] : [script, []];
  for (const [exe, args] of [direct, [sh, [script]]]) {
    verdict(launch(exe, args, cwd, payload('git status')), 0);
    verdict(launch(exe, args, cwd, payload('git push')), 2);
    verdict(launch(exe, args, cwd, payload('git status'), join(cwd, 'empty')), 2);
  }
  rmSync(join(hooks, 'run-hook.cmd'));
  verdict(launch(sh, [script], cwd, payload('git status')), 2);
});

test('guard legacy script withholds command text and rejects malformed input', t => {
  if (!existsSync(bash)) return t.skip('No Bash executable');
  const cwd = scratch(t);
  cpSync(join(root, 'hooks'), join(cwd, 'hooks'), { recursive: true });
  for (const input of [
    payload('rm -rf sensitive-fixture'),
    '{"tool_input":{"command":"echo sensitive-fixture","bad":}}',
    payload('env A=1 rm sensitive-fixture'),
    payload('git -C sensitive-fixture push'),
  ]) {
    const result = launch(bash, ['hooks/block-destructive'], cwd, input);
    assert.doesNotMatch(result.stdout + result.stderr, /sensitive-fixture/);
    verdict(result, 2);
  }
  verdict(launch(bash, ['hooks/block-destructive'], cwd, payload('git status')), 0);
});

for (const shell of [...shells, ...(windows ? [process.env.ComSpec] : [])]) {
  test('guard wrapper handles paths with spaces, missing runtimes and bad labels via ' +
    shell.split(/[\\/]/).at(-1), t => {
    if (!existsSync(shell)) return t.skip('Shell unavailable');
    const cwd = scratch(t);
    const dir = join(cwd, 'trusted hooks');
    cpSync(join(root, 'hooks'), dir, { recursive: true });
    const wrapper = join(dir, 'run-hook.cmd');
    function invoke(command, name = 'block-destructive', path = nodeDir) {
      if (windows && shell === process.env.ComSpec) {
        return launch(shell, ['/d', '/s', '/c', '""' + wrapper + '" ' + name + '"'],
          cwd, payload(command), path, { windowsVerbatimArguments: true });
      }
      return launch(shell, [wrapper, name], cwd, payload(command), path);
    }
    verdict(invoke('git status'), 0);
    const denied = invoke('rm sensitive-fixture');
    assert.doesNotMatch(denied.stdout + denied.stderr, /sensitive-fixture/);
    verdict(denied, 2);
    verdict(invoke('git status', '../other'), 2);
    verdict(invoke('git status', ''), 2);
    verdict(invoke('git status', 'block-destructive', join(cwd, 'empty')), 2);
    rmSync(join(dir, 'block-destructive.mjs'));
    verdict(invoke('git status'), 2);
  });
}

test('guard wrappers refuse project runtimes, relative lookup and redirected PATH entries', t => {
  const dir = scratch(t);
  const project = join(dir, 'project');
  const bin = join(project, 'bin');
  const hooks = join(dir, 'trusted', 'hooks');
  const alias = join(dir, 'outside');
  mkdirSync(bin, { recursive: true });
  cpSync(join(root, 'hooks'), hooks, { recursive: true });
  symlinkSync(bin, alias, 'junction');
  if (windows) copyFileSync(process.execPath, join(bin, 'node.exe'));
  else writeFileSync(join(bin, 'node'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  const wrapper = join(hooks, 'run-hook.cmd');
  for (const shell of [...shells, ...(windows ? [process.env.ComSpec] : [])]) {
    if (!existsSync(shell)) continue;
    const cmd = windows && shell === process.env.ComSpec;
    const args = cmd ? ['/d', '/s', '/c', '""' + wrapper + '" block-destructive"'] : [wrapper, 'block-destructive'];
    const options = { windowsVerbatimArguments: cmd, env: { CLAUDE_PROJECT_DIR: project } };
    for (const [cwd, path] of [[bin, '.'], [bin, bin], [project, 'bin'], [project, bin], [project, alias]]) {
      const result = launch(shell, args, cwd, payload('git status'), path, options);
      assert.equal(result.status, 2, `${shell} accepted runtime from ${path}`);
      verdict(result, 2);
    }
    verdict(launch(shell, args, bin, payload('git status'), nodeDir, options), 0);
    verdict(launch(shell, args, bin, payload('git push'), nodeDir, options), 2);
  }
});

test('guard repository settings invoke the trusted checkout wrapper from a different working directory', t => {
  if (!existsSync(bash)) return t.skip('Repository hook requires Bash or Git Bash');
  const cwd = scratch(t);
  const repo = join(scratch(t), 'trusted checkout');
  cpSync(join(root, 'hooks'), join(repo, 'hooks'), { recursive: true });
  mkdirSync(join(cwd, 'hooks'));
  writeFileSync(join(cwd, 'hooks/block-destructive.mjs'), 'process.exit(0)');
  const options = { env: { CLAUDE_PROJECT_DIR: repo, NODE_OPTIONS: '--invalid-option', NODE_PATH: cwd } };
  const groups = json('.claude/settings.json').hooks.PreToolUse;
  for (const [name, bad, good] of [
    ['Bash', 'git push sensitive-fixture', 'git status'],
    ['PowerShell', 'Remove-Item sensitive-fixture', 'Get-ChildItem'],
  ]) {
    const guard = groups.find(group => new RegExp(group.matcher).test(name))?.hooks[0];
    assert.equal(guard?.type, 'command');
    assert.equal(guard.shell, 'bash');
    assert.equal(guard.args, undefined);
    assert.equal(guard.onFailure, 'block');
    const args = ['-c', guard.command];
    for (const [command, code] of [[bad, 2], [good, 0]]) {
      const input = JSON.stringify({ tool_name: name, tool_input: { command } });
      const result = launch(bash, args, cwd, input, nodeDir, options);
      assert.doesNotMatch(result.stdout + result.stderr, /sensitive-fixture/);
      verdict(result, code);
    }
    for (const input of ['', 'invalid sensitive-fixture', Buffer.from([0xff]), payload('x'.repeat(1048577))]) {
      const result = launch(bash, args, cwd, input, nodeDir, options);
      assert.doesNotMatch(result.stdout + result.stderr, /sensitive-fixture/);
      verdict(result, 2);
    }
  }
  const args = ['-c', groups[0].hooks[0].command];
  writeFileSync(join(cwd, 'hooks', 'block-destructive'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  const relative = launch(bash, args, cwd, payload('git status'), nodeDir, { env: { CLAUDE_PROJECT_DIR: '.' } });
  assert.equal(relative.status, 2, 'a relative checkout path must not run a hook from cwd');
  rmSync(join(repo, 'hooks', 'guard.mjs'));
  const failed = launch(bash, args, cwd, payload('git status'), nodeDir, options);
  verdict(failed, 2);
  assert.doesNotMatch(failed.stderr, /ERR_MODULE|node:internal/);
  rmSync(join(repo, 'hooks', 'block-destructive'));
  assert.equal(launch(bash, args, cwd, payload('git status'), nodeDir, options).status, 2);
});

test('guard direct Node entry rejects malformed input without shell assistance', t => {
  const cwd = scratch(t);
  const args = [join(root, 'hooks/block-destructive.mjs')];
  for (const input of ['', 'invalid sensitive-fixture', Buffer.from([0xff]), payload('x'.repeat(1048577))]) {
    const result = launch(process.execPath, args, cwd, input);
    assert.doesNotMatch(result.stdout + result.stderr, /sensitive-fixture/);
    verdict(result, 2);
  }
});

test('guard preserves the original command matrix and checks nested commands and JSON', async () => {
  const { blockReason } = await import('../hooks/guard.mjs');
  const lines = read('hooks/guard-cases.tsv').trimEnd().split(/\r?\n/);
  assert.ok(lines.length >= 150);
  const mismatches = [];
  for (const [index, line] of lines.entries()) {
    const [label, value] = line.split('\t');
    assert.match(label, /^(block|pass)(-json)?$/);
    assert.ok(value, 'missing guard case ' + (index + 1));
    const input = label.endsWith('-json') ? value : payload(value);
    if (Boolean(blockReason(input)) !== label.startsWith('block')) mismatches.push(index + 1);
  }
  assert.deepEqual(mismatches, [], 'wrong decisions on guard-cases.tsv lines ' + mismatches.join(', '));
});

test('guard checks the final command after a long sequence of escapes within the hook timeout', t => {
  const input = payload('echo ' + '\\x'.repeat(330000) + '; git push');
  const script = join(root, 'hooks/block-destructive.mjs');
  const result = launch(process.execPath, [script], scratch(t), input, nodeDir, { timeout: 5000 });
  verdict(result, 2);
  assert.match(result.stderr, /destructive/i);
});

const pluginFiles = ['claude', 'codex', 'cursor', 'devin', 'kimi'].map(
  host => '.' + host + '-plugin/plugin.json',
);
const contexts = ['GEMINI.md', '.cursor/rules/pit-stop.mdc', '.windsurf/rules/pit-stop.md'];
const commands = ['commands/pit-stop.toml', '.opencode/command/pit-stop.md'];

test('adapter manifests point to one versioned skill and a local marketplace source', () => {
  for (const path of [...pluginFiles, 'gemini-extension.json']) {
    const manifest = json(path);
    assert.equal(manifest.name, 'pit-stop', path);
    assert.equal(manifest.version, '1.0.0', path);
    const skills = manifest.skills ?? './skills/';
    assert.equal(resolve(root, skills, manifest.name, 'SKILL.md'),
      resolve(root, 'skills/pit-stop/SKILL.md'), path);
    assert.ok(existsSync(join(root, skills, manifest.name, 'SKILL.md')), path);
    assert.doesNotMatch(JSON.stringify(manifest), /load, find|six phases|no mid-run/i, path);
  }
  const { plugins } = json('.claude-plugin/marketplace.json');
  assert.equal(plugins.length, 1);
  assert.equal(plugins[0].source, './');
  assert.equal(plugins[0].name, 'pit-stop');
  assert.equal(plugins[0].version, '1.0.0');
  assert.equal(json('gemini-extension.json').contextFileName, 'GEMINI.md');
  assert.match(read('.hermes-plugin/plugin.yaml'), /^version: ["']?1\.0\.0["']?\s*$/m);
  const prompts = json('.codex-plugin/plugin.json').interface.defaultPrompt;
  assert.ok(prompts.some(s => /read-only/i.test(s) && !/repair|fix/i.test(s)));
  assert.ok(prompts.some(s => /repair|fix/i.test(s)));
});

test('adapter rules and slash commands preserve intent and pass arguments as data', () => {
  const [gemini, openCode] = commands.map(read);
  const toml = Object.fromEntries(gemini.trimEnd().split(/\r?\n/).map(line => {
    const [, key, value] = line.match(/^(\w+) = (".*")$/);
    return [key, JSON.parse(value)];
  }));
  assert.ok(toml.description);
  assert.equal(toml.prompt.split('{{args}}').length, 2);
  assert.equal(openCode.split('$ARGUMENTS').length, 2);
  assert.doesNotMatch(toml.prompt + openCode, /!\{|!`/);
  for (const body of [...contexts.map(read), toml.prompt, openCode]) {
    for (const pointer of ['SKILL.md', 'references/engine.md', 'read-only', 'repair', 'candidate']) {
      assert.ok(body.includes(pointer), 'missing ' + pointer);
    }
    assert.doesNotMatch(body, /six phases|\.pit-stop\/run\.md|load → find|--max-rounds\s+\d/i);
  }
});

test('adapter Pi discovery resolves only the shipped skill from its installation', async () => {
  const { default: register } = await import('../.pi/pit-stop.mjs');
  const events = new Map();
  register({ on: (name, handle) => events.set(name, handle) });
  const result = await events.get('resources_discover')();
  assert.deepEqual(result.skillPaths, [join(root, 'skills/pit-stop')]);
  assert.ok(existsSync(join(result.skillPaths[0], 'SKILL.md')));
});

test('adapter consistency gate rejects drift in an isolated copy', t => {
  const dir = scratch(t);
  for (const name of ['package.json', 'bin/pit-stop.mjs', 'skills/pit-stop', 'hooks', '.claude/settings.json',
    '.claude-plugin', '.codex-plugin', '.cursor-plugin', '.devin-plugin', '.kimi-plugin',
    '.hermes-plugin', '.pi/pit-stop.mjs', '.pi/extensions/pit-stop.ts',
    'gemini-extension.json', ...contexts, ...commands]) {
    cpSync(join(root, name), join(dir, name), { recursive: true });
  }
  const changed = [
    ['package.json', source => source.replace('"hooks/guard.mjs"', '"hooks/missing.mjs"')],
    ['.codex-plugin/plugin.json', source => JSON.stringify({ ...JSON.parse(source), skills: '../fake' })],
    ['.kimi-plugin/plugin.json', () => '{broken'],
    ['.hermes-plugin/plugin.yaml', source => source.replace('1.0.0', '9.9.9')],
    ['.claude-plugin/marketplace.json', source => source.replace('"./"', '"../"')],
    ['.claude/settings.json', source => source.replace('"block"', '"continue"')],
    ['commands/pit-stop.toml', source => source.replace('{{args}}', '')],
    ['.opencode/command/pit-stop.md', source => source.replace('$ARGUMENTS', '')],
    ['.cursor/rules/pit-stop.mdc', source => source + '\nSix phases in order\n'],
    ['skills/pit-stop/SKILL.md', source => source + '\n' + 'word '.repeat(500)],
    ['skills/pit-stop/references/engine.md', source => source.replace(/protocol 1/gi, 'protocol 9')],
  ];
  for (const [name, update] of changed) writeFileSync(join(dir, name), update(read(name)));
  const result = launch(process.execPath, ['hooks/check-consistency.mjs'], dir, '');
  assert.equal(result.status, 1);
  for (const [name] of changed) {
    assert.ok(result.stderr.includes(name), 'missed drift in ' + name + '\n' + result.stderr);
  }
  const settings = json('.claude/settings.json');
  const guard = settings.hooks.PreToolUse[0].hooks[0];
  guard.command = 'node';
  guard.args = ['${CLAUDE_PROJECT_DIR}/hooks/block-destructive.mjs'];
  delete guard.shell;
  writeFileSync(join(dir, '.claude/settings.json'), JSON.stringify(settings));
  const unsafe = launch(process.execPath, ['hooks/check-consistency.mjs'], dir, '');
  assert.match(unsafe.stderr, /\.claude\/settings\.json/);
});

test('adapter consistency gate passes on the actual release tree from another directory', t => {
  const result = launch(process.execPath, [join(root, 'hooks/check-consistency.mjs')], scratch(t), '');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /PASS/);
});
