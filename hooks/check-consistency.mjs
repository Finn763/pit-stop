#!/usr/bin/env node
// Structural release checks only. Never execute a repository program to inspect it.
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const skill = 'skills/pit-stop';
const entry = 'bin/pit-stop.mjs';
const hookFiles = ['block-destructive.mjs', 'guard.mjs', 'run-hook.cmd', 'block-destructive'];
const failures = new Set();

function check(file, condition, reason) {
  if (!condition) failures.add(file + ' — ' + reason);
}
function read(file) {
  try {
    const path = join(root, file);
    if (lstatSync(path).isFile()) return readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
  } catch {}
  check(file, false, 'missing or unreadable file');
  return '';
}
function json(file) {
  try {
    const value = JSON.parse(read(file));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {}
  check(file, false, 'expected a JSON object');
  return {};
}
function current(file, text) {
  check(file, !/\b(?:five|six)[ -]phase|load\s*[,→]\s*find\s*[,→]\s*propose|\.pit-stop\/run\.md/i.test(text),
    'obsolete workflow or project ledger');
}

const pkg = json('package.json');
const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.['pit-stop'];
check('package.json', pkg.name === '@finn763/pit-stop' && /^1\.\d+\.\d+$/.test(pkg.version),
  'expected a v1 release of @finn763/pit-stop');
check('package.json', pkg.type === 'module' && bin?.replace?.(/^\.\//, '') === entry &&
  /^>=\s*22(?:\.0){0,2}$/.test(pkg.engines?.node) && !Object.keys(pkg.dependencies ?? {}).length,
  'expected the Node 22+ ESM CLI without runtime dependencies');
check(entry, read(entry).trim(), 'empty CLI entry point');
const piEntry = '.pi/extensions/pit-stop.ts';
check('package.json', pkg.pi?.extensions?.includes?.('./' + piEntry) &&
  pkg.pi?.skills?.some?.(path => /^\.\/skills\/?$/.test(path)), 'Pi package discovery paths');
check(piEntry, read(piEntry).includes('../pit-stop.mjs'), 'missing Pi extension export');
check('.pi/pit-stop.mjs', read('.pi/pit-stop.mjs').includes('resources_discover'), 'missing Pi registration');

const core = skill + '/SKILL.md';
const text = read(core);
const front = text.match(/^---\n([\s\S]+?)\n---\n/)?.[1] ?? '';
check(core, /^name: *pit-stop *$/m.test(front) &&
  ['description', 'argument-hint', 'allowed-tools'].every(key => new RegExp('^' + key + ': +\\S', 'm').test(front)),
  'incomplete skill frontmatter');
check(core, text.trim().split(/\s+/).length < 500, 'must stay below 500 words');
check(core, text.includes('references/engine.md'), 'missing shared engine reference');
current(core, text);
const engine = skill + '/references/engine.md';
const reference = read(engine);
check(engine, /\bprotocol 1\b/i.test(reference) && (text + reference).includes('scripts/locate.mjs'),
  'expected protocol 1 discovery instructions');
for (const path of [entry, piEntry, '.pi/pit-stop.mjs', core, engine, ...hookFiles.map(name => 'hooks/' + name)]) {
  check('package.json', Array.isArray(pkg.files) && pkg.files.some(value =>
    typeof value === 'string' && (value === path || path.startsWith(value.replace(/\/$/, '') + '/'))),
  'files must include ' + path);
}
const locator = skill + '/scripts/locate.mjs';
check(locator, /\bprotocol\s*=\s*1\b/.test(read(locator)), 'expected protocol 1');
function scanSkill(dir) {
  let entries;
  try { entries = readdirSync(join(root, dir), { withFileTypes: true }); }
  catch { return check(dir, false, 'missing skill directory'); }
  for (const item of entries) {
    const file = dir + '/' + item.name;
    if (item.isDirectory()) scanSkill(file);
    else check(file, !/(^|[^a-z0-9])sudo([^a-z0-9]|$)/i.test(read(file)), 'privileged command in skill bundle');
  }
}
scanSkill(skill);

function identity(file, data) {
  check(file, data?.name === 'pit-stop' && data.version === pkg.version && data.description?.trim?.(),
    'expected pit-stop with a description and the package version');
  current(file, JSON.stringify(data));
}
const hosts = ['claude', 'codex', 'cursor', 'devin', 'kimi'];
for (const host of hosts) {
  const file = '.' + host + '-plugin/plugin.json';
  const data = json(file);
  identity(file, data);
  const implicit = host === 'claude' || host === 'devin';
  check(file, (implicit && data.skills === undefined) || /^\.\/skills\/?$/.test(data.skills),
    'must use the bundled skills directory');
}
const market = '.claude-plugin/marketplace.json';
const catalog = json(market);
const listing = catalog.plugins?.[0];
identity(market, listing);
check(market, catalog.name === 'pit-stop' && catalog.plugins?.length === 1 && listing?.source === './',
  'marketplace must point at this plugin');
const gemini = 'gemini-extension.json';
const extension = json(gemini);
identity(gemini, extension);
check(gemini, extension.contextFileName === 'GEMINI.md', 'invalid context file');
const hermes = '.hermes-plugin/plugin.yaml';
const yaml = read(hermes);
identity(hermes, Object.fromEntries([...yaml.matchAll(/^([a-z]+): +(.+)$/gm)]
  .map(([, key, value]) => [key, value.trim().replace(/^["']|["']$/g, '')])));
const module = '.hermes-plugin/__init__.py';
check(module, /def register\(\w+\):[\s\S]+\.register_skill\(["']pit-stop["']/.test(read(module)),
  'missing Hermes skill registration');
for (const name of readdirSync(root)) {
  if (/^\..+-plugin$/.test(name) && ![...hosts, 'hermes'].includes(name.slice(1, -7)) ||
      /-extension\.json$/.test(name) && name !== gemini) {
    check(name, false, 'unlisted host adapter');
  }
}

for (const [file, token] of [
  ['GEMINI.md'], ['.cursor/rules/pit-stop.mdc'], ['.windsurf/rules/pit-stop.md'],
  ['commands/pit-stop.toml', '{{args}}'], ['.opencode/command/pit-stop.md', '$ARGUMENTS'],
]) {
  const body = read(file);
  current(file, body);
  check(file, body.includes(core) && body.includes('references/engine.md') && /\bprotocol 1\b/.test(body),
    'must route to the installed skill and protocol 1');
  if (token) check(file, body.split(token).length === 2 && !/!\{|!`/.test(body),
    'expected one argument placeholder outside shell interpolation');
}

const settings = '.claude/settings.json';
const groups = json(settings).hooks?.PreToolUse;
const guard = Array.isArray(groups) && groups.find(g => g?.matcher === '^(Bash|PowerShell)$')?.hooks?.[0];
check(settings, guard?.type === 'command' && guard.shell === 'bash' && guard.args === undefined &&
  guard.command === ('[[ "$CLAUDE_PROJECT_DIR" = /* || ( ( "$OSTYPE" = cygwin || "$OSTYPE" = msys* ) && ' +
    String.raw`"$CLAUDE_PROJECT_DIR" = [a-zA-Z]:['\'/]* ) ]] && "$CLAUDE_PROJECT_DIR/hooks/block-destructive" || exit 2`) &&
  guard.onFailure === 'block' && guard.timeout === 10 && !guard.async && !guard.if,
  'expected the trusted checkout launcher for both Bash and PowerShell');
for (const name of hookFiles) {
  const file = 'hooks/' + name;
  check(file, read(file).trim(), 'empty hook');
}

for (const failure of failures) console.error('FAIL ' + failure);
if (failures.size) process.exitCode = 1;
else console.log('consistency PASS (' + pkg.version + ', protocol 1)');
