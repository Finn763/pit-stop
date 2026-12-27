import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs, {
  chmodSync, copyFileSync, cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, parse, toNamespacedPath } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const locator = 'skills/pit-stop/scripts/locate.mjs';
const installer = 'engine/install.mjs';
const entry = 'bin/pit-stop.mjs';
const read = file => readFileSync(file, 'utf8');

function write(file, contents) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, contents);
}

function fixture(t, { packaged = false } = {}) {
  const temp = mkdtempSync(join(tmpdir(), 'pit-stop install '));
  const dir = realpathSync.native(temp);
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const home = join(dir, 'home');
  // Windows can return an 8.3 parent for the temporary home.
  const profile = process.platform === 'win32' ? join(temp, 'home') : home;
  const project = join(dir, 'project');
  const source = join(dir, 'npm cache', 'node_modules', '@finn763', 'pit-stop');
  const engine = join(home, '.pit-stop', 'engine');
  const skill = join(home, '.agents', 'skills', 'pit-stop');
  const standalone = join(dir, 'standalone', 'scripts', 'locate.mjs');
  mkdirSync(home);
  mkdirSync(project);
  mkdirSync(dirname(standalone), { recursive: true });
  const files = packaged ? ['package.json', 'bin', 'engine', 'skills/pit-stop'] : [installer,'skills/pit-stop','engine/runner-child.mjs','engine/observer.cjs',
    'engine/observer.py','engine/boundary.cjs','engine/metadata-windows.ps1'];
  files.push('hooks/block-destructive.mjs', 'hooks/guard.mjs', 'hooks/run-hook.cmd', 'hooks/block-destructive');
  for (const name of files) {
    cpSync(join(root, name), join(source, name), { recursive: true });
  }
  copyFileSync(join(source, locator), standalone);

  function release(version, probe = '') {
    write(join(source, 'package.json'), JSON.stringify({ name: '@finn763/pit-stop', version }));
    write(join(source, 'skills/pit-stop/SKILL.md'), `Skill ${version}`);
    write(join(source, 'skills/pit-stop/references/engine.md'), `Protocol ${version}`);
    write(join(source, 'engine/version.mjs'), `export default '${version}';`);
    write(join(source, entry), `
      import { manageInstall } from '../engine/install.mjs';
      import version from '../engine/version.mjs';
      import { existsSync, writeFileSync } from 'node:fs';
      const action = process.argv[2];
      if (action === 'protocol') { ${probe} }
      console.log(JSON.stringify(action === 'protocol'
        ? { name: 'pit-stop', version, protocol: 1 } : manageInstall(action)));
    `);
  }
  if (!packaged) release('1.0.0');

  function run(script, ...args) {
    const result = spawnSync(process.execPath, [script, ...args], {
      cwd: project, encoding: 'utf8', timeout: 15000,
      env: { HOME: profile, USERPROFILE: profile, PATH: '', PIT_STOP_ENGINE: join(project, entry) },
    });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    return JSON.parse(result.stdout);
  }
  const load = () => import(pathToFileURL(join(source, installer)));
  const locate = (target = project) => run(standalone, target);
  return { dir, home, profile, project, source, engine, skill, standalone, release, run, load, locate };
}

function basic(result) {
  assert.equal(result.mode, 'basic');
  assert.match(result.reason, /\S/);
  assert.equal(result.engine, undefined);
}

test('discovery flags a required data home on a different publication volume without writing to the target', async t => {
  const { home, locate, load } = fixture(t,{packaged:true});
  const volume = process.platform === 'win32' ? process.env.PIT_STOP_TEST_OTHER_TMP : '/dev/shm';
  if (!volume || !parse(volume).root || parse(volume).root === volume || !existsSync(volume) ||
      statSync(volume).dev === statSync(home).dev) return t.skip('no second temporary volume');
  let target;
  try { target = mkdtempSync(join(volume,'pit-stop-target-')); }
  catch (e) {
    if (e.code === 'EACCES' || e.code === 'EPERM') return t.skip('second volume read-only');
    throw e;
  }
  t.after(() => fs.rmdirSync(target));
  const { manageInstall } = await load();
  manageInstall('install',{home});
  const result = locate(target);
  assert.equal(result.mode,'enhanced');
  assert.equal(result.dataHomeRequired,true);
  assert.match(result.reason,/--data-home/);
  assert.deepEqual(readdirSync(target),[]);
});

if (process.platform !== 'win32') test('Unix installation restores both launchers from an archive without execute bits', async t => {
  const { home, project, source, load, engine } = fixture(t,{packaged:true});
  for (const file of [entry,'hooks/block-destructive']) chmodSync(join(source,file),0o644);
  const { manageInstall } = await load();
  manageInstall('install',{home});
  const env = { HOME:home, PATH:process.env.PATH, CLAUDE_PROJECT_DIR:project };
  const launch = (file,args,input) => spawnSync(join(engine,file),args,{cwd:project,env,input,encoding:'utf8',timeout:10000});
  const protocol = launch(entry,['protocol']);
  assert.equal(protocol.status,0,protocol.error?.message || protocol.stderr);
  assert.equal(JSON.parse(protocol.stdout).protocol,1);
  for (const [command,code] of [['git status',0],['git push',2]]) {
    const verdict = launch('hooks/block-destructive',[],JSON.stringify({tool_input:{command}}));
    assert.equal(verdict.status,code,verdict.error?.message || verdict.stderr);
  }
  assert.equal(statSync(join(engine,'package.json')).mode & 0o111,0);
});

test('an incomplete update cannot replace a working installation even if the protocol entry still loads', async t => {
  const { source, home, load, locate, engine } = fixture(t,{packaged:true});
  const { manageInstall } = await load();
  manageInstall('install',{home});
  const component = 'engine/runner-child.mjs';
  const expected = read(join(engine,component));
  rmSync(join(source,component));
  assert.throws(() => manageInstall('update',{home}));
  assert.equal(locate().mode,'enhanced');
  assert.equal(read(join(engine,component)),expected);
});

test('a copied Skill stays read-only without a home engine and ignores project decoys', t => {
  const { home, project, run, standalone } = fixture(t);
  const marker = join(project, 'executed');
  write(join(project, '.pit-stop/engine', entry),
    `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(marker)}, 'ran')`);
  basic(run(standalone));
  if (process.platform === 'win32') basic(run(standalone.toLowerCase()));
  assert.equal(existsSync(marker), false);
  assert.equal(existsSync(join(home, '.pit-stop')), false);
});

test('one command installs a self-contained engine and Skill that outlive the npm cache', t => {
  const { source, engine, skill, project, run, locate } = fixture(t, { packaged: true });
  const document = read(join(source, 'skills/pit-stop/SKILL.md'));
  write(join(source, 'unrelated.md'), 'excluded');
  const result = run(join(source, entry), 'install');
  assert.equal(result.action, 'install');
  assert.equal(result.skill, skill);
  assert.equal(result.engine, join(engine, entry));
  rmSync(source, { recursive: true });
  assert.equal(read(join(skill, 'SKILL.md')), document);
  assert.equal(existsSync(join(engine, 'unrelated.md')), false);
  const expected = { mode: 'enhanced', engine: join(engine, entry), version: '1.0.0', protocol: 1 };
  assert.deepEqual(locate(), expected);
  assert.deepEqual(run(join(skill, 'scripts/locate.mjs'), project), expected);
  assert.equal(run(join(engine, entry), 'uninstall').action, 'uninstall');
  basic(locate());
});

test('install and update offer a pinned hook that works independently of the project and package', t => {
  const { source, engine, project, home, run, locate } = fixture(t, { packaged: true });
  const install = run(join(source, entry), 'install');
  assert.ok(install.claudeHook);
  const { matcher, hooks: [hook] } = install.claudeHook;
  assert.deepEqual(run(join(source, entry), 'update').claudeHook, install.claudeHook);
  assert.equal(existsSync(join(home, '.claude')), false);
  assert.equal(hook.type, 'command');
  assert.equal(hook.onFailure, 'block');
  assert.equal(hook.command, realpathSync.native(process.execPath));
  assert.deepEqual(hook.args, [join(engine, 'hooks/block-destructive.mjs')]);
  rmSync(source, { recursive: true });
  write(join(project, 'hooks/block-destructive.mjs'), 'process.exit(0)');
  write(join(project, process.platform === 'win32' ? 'node.exe' : 'node'), '');
  for (const [name, command, status] of [
    ['PowerShell', '$null = Remove-Item sample', 2], ['Bash', 'git push', 2], ['Bash', 'git status', 0],
  ]) {
    assert.match(name, new RegExp(matcher));
    const result = spawnSync(hook.command, hook.args, {
      cwd: project, env: { HOME: home, USERPROFILE: home, PATH: project, SystemRoot: process.env.SystemRoot },
      input: JSON.stringify({ tool_name: name, tool_input: { command } }), timeout: 10000, windowsHide: true,
    });
    assert.equal(result.status, status, result.stderr?.toString());
  }
  assert.equal(locate().mode, 'enhanced');
  write(join(engine, 'hooks/guard.mjs'), 'changed');
  basic(locate());
});

test('a synchronous managed update replaces both trees and uninstall preserves state', async t => {
  const { home, skill, source, engine, release, load, locate } = fixture(t);
  const state = join(home, '.pit-stop/state/run.json');
  mkdirSync(dirname(state), { recursive: true, mode: 0o700 });
  write(state, 'keep');
  write(join(source, 'engine/obsolete.mjs'), 'export {};');
  const { manageInstall } = await load();
  const manage = action => manageInstall(action, { home });
  assert.equal(manage('install').changed, true);
  assert.equal(manage('install').changed, false);
  release('1.1.0');
  rmSync(join(source, 'engine/obsolete.mjs'));
  assert.equal(manage('update').changed, true);
  assert.equal(locate().version, '1.1.0');
  assert.equal(read(join(skill, 'SKILL.md')), 'Skill 1.1.0');
  assert.equal(read(join(skill, 'references/engine.md')), 'Protocol 1.1.0');
  assert.equal(existsSync(join(engine, 'engine/obsolete.mjs')), false);
  assert.equal(manage('uninstall').changed, true);
  assert.equal(manage('uninstall').changed, false);
  assert.equal(existsSync(engine), false);
  assert.equal(existsSync(skill), false);
  assert.equal(read(state), 'keep');
});

test('a target containing the engine cannot supply even a matching protocol handshake', async t => {
  const { home, dir, load, release, locate } = fixture(t);
  const marker = join(dir, 'probe');
  release('1.0.0', `writeFileSync(${JSON.stringify(marker)}, 'ran')`);
  const { manageInstall } = await load();
  manageInstall('install', { home });
  rmSync(marker, { force: true });
  const alias = join(dir, 'alias');
  symlinkSync(home, alias, 'junction');
  const privateProject = join(home, '.pit-stop/private-project');
  mkdirSync(privateProject);
  for (const target of [home, alias, dir, parse(dir).root, privateProject]) basic(locate(target));
  assert.equal(existsSync(marker), false);
  assert.equal(locate().mode, 'enhanced');
  assert.equal(read(marker), 'ran');
});

test('discovery validates all installed files before starting the engine', async t => {
  const { home, engine, dir, load, release, locate } = fixture(t);
  const marker = join(dir, 'probe');
  const probe = `writeFileSync(${JSON.stringify(marker)}, 'ran')`;
  release('1.0.0', probe);
  const { manageInstall } = await load();
  manageInstall('install', { home });
  rmSync(marker, { force: true });
  const dependency = join(engine, 'engine/version.mjs');
  const originalBytes = read(dependency);
  write(dependency, originalBytes.replace('export ', 'export\t'));
  basic(locate());
  assert.equal(existsSync(marker), false);
  write(dependency, originalBytes);
  for (const name of [entry, 'engine/version.mjs', 'package.json', 'bin/extra.mjs']) {
    const file = join(engine, name);
    const original = existsSync(file) ? read(file) : null;
    const mode = original === null ? null : statSync(file).mode;
    write(file, (original ?? '') + '\n');
    basic(locate());
    assert.equal(existsSync(marker), false, name);
    rmSync(file);
    if (original !== null) {
      basic(locate());
      assert.equal(existsSync(marker), false, name);
      write(file, original);
      chmodSync(file, mode);
    }
  }
  assert.equal(locate().mode, 'enhanced');
});

for (const custom of [false, true]) {
  test(`the ${custom ? 'custom' : 'default'} managed locator checks its own Skill before probing`, async t => {
    const { dir, home, project, load, release, run, locate } = fixture(t);
    const marker = join(dir, 'probe');
    release('1.0.0', `writeFileSync(${JSON.stringify(marker)}, 'ran')`);
    const { manageInstall } = await load();
    const { skill } = manageInstall('install', { home, skillsDir: custom ? join(dir, 'Other Skills') : undefined });
    const script = join(skill, 'scripts/locate.mjs');
    const copied = join(dir, 'independent', 'pit-stop');
    cpSync(skill, copied, { recursive: true });
    assert.equal(run(script, project).mode, 'enhanced');
    rmSync(marker);
    const damaged = () => {
      basic(run(script, project));
      if (process.platform === 'win32') basic(run(script.toLowerCase(), project));
      assert.equal(existsSync(marker), false, 'a damaged managed Skill must stop before the handshake');
    };
    const doc = join(skill, 'references/engine.md');
    const saved = read(doc);
    const mode = statSync(doc).mode;
    write(doc, ' '.repeat(saved.length));
    damaged();
    rmSync(doc);
    damaged();
    write(doc, saved);
    chmodSync(doc, mode);
    const extra = join(skill, 'extra.md');
    write(extra, 'local change');
    damaged();
    assert.equal(locate().mode, 'enhanced');
    assert.equal(run(join(copied, 'scripts/locate.mjs'), project).mode, 'enhanced');
    rmSync(extra);
    assert.equal(run(script, project).mode, 'enhanced');
    rmSync(marker);
    const scripts = join(skill, 'scripts');
    const moved = join(dir, 'relocated scripts');
    renameSync(scripts, moved);
    symlinkSync(moved, scripts, 'junction');
    damaged();
  });
}

test('managed discovery rechecks the Skill after a successful protocol probe', async t => {
  const { home, skill, load, release, project, run } = fixture(t);
  const doc = join(skill, 'SKILL.md');
  release('1.0.0', `if (existsSync(${JSON.stringify(doc)})) writeFileSync(${JSON.stringify(doc)}, 'changed')`);
  const { manageInstall } = await load();
  manageInstall('install', { home });
  basic(run(join(skill, 'scripts/locate.mjs'), project));
  assert.equal(read(doc), 'changed');
});

test('a changed permission or redirected engine path invalidates the installation', async t => {
  const { home, engine, dir, load, locate } = fixture(t);
  const { manageInstall } = await load();
  manageInstall('install', { home });
  if (process.platform !== 'win32') {
    for (const path of [join(engine, entry), join(engine, 'engine'), engine,
      join(home, '.pit-stop/install.json'), join(home, '.pit-stop')]) {
      const mode = statSync(path).mode;
      chmodSync(path, 0o777);
      basic(locate());
      assert.throws(() => manageInstall('update', { home }));
      chmodSync(path, mode);
    }
  }
  const moved = join(dir, 'redirected');
  renameSync(engine, moved);
  symlinkSync(moved, engine, 'junction');
  basic(locate());
  assert.throws(() => manageInstall('uninstall', { home }));
  assert.equal(existsSync(join(moved, entry)), true);
});

test('the handshake does not inherit project configuration or run in the project', async t => {
  const { home, project, load, locate, release } = fixture(t);
  release('1.0.0', `
    if (process.env.PIT_STOP_ENGINE || process.env.PATH ||
        process.cwd() === ${JSON.stringify(project)}) process.exit(9);
  `);
  const { manageInstall } = await load();
  manageInstall('install', { home });
  assert.equal(locate().mode, 'enhanced');
});

test('a change during a successful protocol probe invalidates the returned path', async t => {
  const { home, engine, load, locate, release } = fixture(t);
  const file = join(engine, 'engine/version.mjs');
  release('1.0.0', `
    if (existsSync(${JSON.stringify(file)})) writeFileSync(${JSON.stringify(file)}, 'changed');
  `);
  const { manageInstall } = await load();
  manageInstall('install', { home });
  basic(locate());
  assert.equal(read(file), 'changed');
});

test('discovery checks the live protocol, package version, identity and exit status', async t => {
  const { home, dir, load, release, locate } = fixture(t);
  const flag = join(dir, 'probe-config');
  release('1.0.0', `
    if (existsSync(${JSON.stringify(flag)})) {
      const value = (await import('node:fs')).readFileSync(${JSON.stringify(flag)}, 'utf8');
      if (value === 'error') process.exitCode = 1;
      else { console.log(value); process.exit(0); }
    }
  `);
  const { manageInstall } = await load();
  manageInstall('install', { home });
  assert.equal(locate().mode, 'enhanced');
  const valid = { name: 'pit-stop', version: '1.0.0', protocol: 1 };
  for (const output of ['error', 'invalid', '{}', ...[{ protocol: 2 }, { protocol: '1' },
    { version: '1.0.1' }, { name: 'other' }].map(diff => JSON.stringify({ ...valid, ...diff }))]) {
    write(flag, output);
    basic(locate());
  }
});

test('a broken package update leaves the working engine and Skill intact', async t => {
  const { home, skill, load, release, locate } = fixture(t);
  const { manageInstall } = await load();
  manageInstall('install', { home });
  release('1.2.0', 'process.exit(7)');
  assert.throws(() => manageInstall('update', { home }));
  assert.equal(locate().version, '1.0.0');
  assert.equal(read(join(skill, 'SKILL.md')), 'Skill 1.0.0');
});

test('an edit during update is preserved even after the replacement passes its handshake', async t => {
  const { home, skill, load, release, locate } = fixture(t);
  const { manageInstall } = await load();
  manageInstall('install', { home });
  const doc = join(skill, 'SKILL.md');
  release('1.1.0', `writeFileSync(${JSON.stringify(doc)}, 'concurrent edit')`);
  assert.throws(() => manageInstall('update', { home }));
  assert.equal(read(doc), 'concurrent edit');
  assert.equal(locate().version, '1.0.0');
});

for (const tree of ['previous', 'replacement']) {
  test(`update keeps a late edit to the ${tree} Skill during the swap`, async t => {
    const { home, skill, load, release, locate } = fixture(t);
    const { manageInstall } = await load();
    manageInstall('install', { home });
    release('1.1.0');
    // Insert an actual write at the rename boundary, without timing a background process.
    let previous, edited = false;
    const realRename = renameSync;
    fs.renameSync = (from, to) => {
      realRename(from, to);
      if (from === skill) previous = to;
      if (to === skill && !edited) {
        edited = true;
        write(join(tree === 'previous' ? previous : skill, 'notes.txt'), 'keep');
      }
    };
    syncBuiltinESMExports();
    try {
      assert.throws(() => manageInstall('update', { home }));
    } finally {
      fs.renameSync = realRename;
      syncBuiltinESMExports();
    }
    const parent = dirname(skill);
    const notes = readdirSync(parent, { recursive: true }).filter(file => file.endsWith('notes.txt'));
    assert.equal(notes.length, 1);
    assert.equal(read(join(parent, notes[0])), 'keep');
    assert.equal(locate().version, '1.0.0');
  });
}

test('a new Skill at the destination stops the second rename and rolls back the first', async t => {
  const { home, engine, skill, load, release } = fixture(t);
  const doc = join(skill, 'manual.txt');
  release('1.0.0', `
    (await import('node:fs')).mkdirSync(${JSON.stringify(skill)});
    writeFileSync(${JSON.stringify(doc)}, 'manual');
  `);
  const { manageInstall } = await load();
  assert.throws(() => manageInstall('install', { home }));
  assert.equal(existsSync(engine), false);
  assert.equal(read(doc), 'manual');
});

test('cleanup refuses to follow a redirected staging parent', async t => {
  const { dir, home, skill, engine, load, release } = fixture(t);
  const outside = join(dir, 'outside');
  mkdirSync(outside);
  release('1.0.0', `
    const fs = await import('node:fs');
    const { join } = await import('node:path');
    const parent = ${JSON.stringify(dirname(skill))};
    const [temporary] = fs.readdirSync(parent);
    const outside = ${JSON.stringify(outside)};
    fs.renameSync(parent, ${JSON.stringify(join(dir, 'moved'))});
    fs.symlinkSync(outside, parent, 'junction');
    fs.mkdirSync(join(outside, temporary));
    writeFileSync(join(outside, temporary, 'user.txt'), 'keep');
  `);
  const { manageInstall } = await load();
  assert.throws(() => manageInstall('install', { home }));
  assert.equal(existsSync(engine), false);
  const names = readdirSync(outside);
  assert.equal(names.length, 1);
  assert.equal(read(join(outside, names[0], 'user.txt')), 'keep');
});

test('unknown, damaged and busy installations never authorize a probe or deletion', async t => {
  const { home, dir, engine, load, release, locate } = fixture(t);
  const marker = join(dir, 'probe');
  release('1.0.0', `writeFileSync(${JSON.stringify(marker)}, 'ran')`);
  const { manageInstall } = await load();
  manageInstall('install', { home });
  rmSync(marker, { force: true });
  const receipt = join(home, '.pit-stop/install.json');
  const lock = join(home, '.pit-stop/install.lock');
  const saved = read(receipt);
  const expectSafe = () => {
    basic(locate());
    assert.throws(() => manageInstall('uninstall', { home }));
    assert.equal(existsSync(join(engine, entry)), true);
    assert.equal(existsSync(marker), false);
  };
  mkdirSync(lock);
  expectSafe();
  assert.throws(() => manageInstall('update', { home }), /progress|busy|interrupted/i);
  rmSync(lock, { recursive: true });
  const incompatible = JSON.stringify({ ...JSON.parse(saved), protocol: 2 });
  const incomplete = JSON.stringify({ ...JSON.parse(saved), files: undefined });
  for (const bad of ['{', '{}', incompatible, incomplete]) {
    write(receipt, bad);
    expectSafe();
  }
  rmSync(receipt);
  expectSafe();
});

test('unmanaged trees and edited installs survive every action', async t => {
  const { home, skill, engine, load, release } = fixture(t);
  const { manageInstall } = await load();
  const actions = ['install', 'update', 'uninstall'];
  const refuse = () => {
    for (const action of actions) assert.throws(() => manageInstall(action, { home }));
  };
  const doc = join(skill, 'SKILL.md');
  write(doc, 'manual copy');
  refuse();
  assert.equal(read(doc), 'manual copy');
  assert.equal(existsSync(engine), false);
  rmSync(skill, { recursive: true });
  manageInstall('install', { home });
  release('1.1.0');
  for (const file of [doc, join(engine, entry), join(skill, 'local.txt'), join(engine, 'new.txt')]) {
    const original = existsSync(file) ? read(file) : null;
    write(file, 'local edit');
    refuse();
    assert.equal(read(file), 'local edit');
    if (original === null) rmSync(file);
    else write(file, original);
    assert.equal(read(doc), 'Skill 1.0.0');
  }
});

test('a custom skills directory cannot redirect cleanup or overlap private state', async t => {
  const { home, profile, dir, skill, source, engine, load } = fixture(t);
  const { manageInstall } = await load();
  const skillsDir = join(dir, 'custom');
  const doc = join(skillsDir, 'pit-stop/SKILL.md');
  const state = join(home, '.pit-stop/state');
  assert.throws(() => manageInstall('install', { home, skillsDir: state }));
  assert.throws(() => manageInstall('install', { home: profile, skillsDir: state }));
  if (process.platform === 'win32') {
    assert.throws(() => manageInstall('install', { home, skillsDir: toNamespacedPath(state) }));
  }
  assert.equal(existsSync(state), false);
  const nested = join(source, 'engine/custom');
  assert.throws(() => manageInstall('install', { home, skillsDir: nested }));
  assert.equal(existsSync(nested), false);
  manageInstall('install', { home, skillsDir });
  assert.equal(read(doc), 'Skill 1.0.0');
  assert.equal(existsSync(skill), false);
  assert.throws(() => manageInstall('uninstall', { home }));
  assert.equal(existsSync(engine), true);
  manageInstall('uninstall', { home, skillsDir });
  assert.equal(existsSync(doc), false);
});

test('a different package identity or incompatible major version cannot run a probe', async t => {
  const { home, dir, engine, source, release, load } = fixture(t);
  const marker = join(dir, 'probe');
  const probe = `writeFileSync(${JSON.stringify(marker)}, 'ran')`;
  const { manageInstall } = await load();
  release('2.0.0', probe);
  assert.throws(() => manageInstall('install', { home }));
  release('1.0.0', probe);
  write(join(source, 'package.json'), JSON.stringify({ name: 'pit-stop', version: '1.0.0' }));
  assert.throws(() => manageInstall('install', { home }));
  assert.equal(existsSync(marker), false);
  assert.equal(existsSync(engine), false);
});

test('symlinked parents, linked package contents and hard-linked installed files fail closed', async t => {
  const { home, dir, engine, source, load, locate } = fixture(t);
  const { manageInstall } = await load();
  const outside = join(dir, 'outside');
  mkdirSync(outside);
  for (const target of [join(home, '.pit-stop'), join(home, '.agents'), join(source, 'engine/extra')]) {
    symlinkSync(outside, target, 'junction');
    assert.throws(() => manageInstall('install', { home }));
    assert.equal(existsSync(join(outside, 'engine')), false);
    assert.equal(existsSync(join(outside, 'skills')), false);
    rmSync(target);
  }
  manageInstall('install', { home });
  linkSync(join(engine, entry), join(outside, 'same.mjs'));
  basic(locate());
  assert.throws(() => manageInstall('uninstall', { home }));
  assert.equal(read(join(outside, 'same.mjs')), read(join(source, entry)));
});
