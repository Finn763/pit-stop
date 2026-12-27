import { posix as path } from 'node:path';

// Extract static clues only. Identifiers are transient lookup keys, never report fields.
const MAX_REFS = 64;
const stem = file => file.slice(0, -path.extname(file).length);
const fields = value => value && typeof value === 'object' ? Object.keys(value) : [];

// Keep concrete public names separate from the package root. Conditional
// targets are entries, but a caller cannot be assigned to an ambiguous pair.
function publicEntries(value) {
  const keys = fields(value).filter(key => key === '.' || key.startsWith('./'));
  const entries = [];
  for (const name of (keys.length ? keys : ['.']).slice(0, MAX_REFS)) {
    const item = keys.length ? value[name] : value;
    const paths = [item, item?.import, item?.require, item?.default].filter(p =>
      typeof p === 'string' && p.startsWith('./') && p.length <= 512 && !p.includes('*') && !p.split('/').includes('..'));
    if (paths.length) entries.push([name === '.' ? '' : name.slice(2), paths]);
  }
  return entries;
}

function manifestInfo(file, text) {
  const name = path.basename(file).toLowerCase();
  const dependencies = new Set();
  const entries = [];
  let alias, exports;
  if (name === 'package.json' || name === 'composer.json') {
    let data;
    try { data = JSON.parse(text); } catch { return {}; }
    if (!data || typeof data !== 'object') return {};
    alias = data.name;
    for (const group of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies', 'require', 'require-dev']) {
      for (const key of fields(data[group])) dependencies.add(key);
    }
    if (name === 'package.json' && data.exports !== undefined) exports = publicEntries(data.exports);
    entries.push(data.main, data.module, data.bin, ...fields(data.bin).map(k => data.bin[k]));
  } else if (name.endsWith('.toml') || name === 'pipfile') {
    let section = '';
    let list = false;
    for (const line of text.split('\n')) {
      if (list || /^\s*dependencies\s*=\s*\[/.test(line)) {
        list = true;
        for (const token of line.matchAll(/"([^"]*)"|'([^']*)'|#|\]/g)) {
          if (token[0] === '#') break;
          if (token[0] === ']') { list = false; break; }
          const name = /^[\w.-]+/.exec(token[1] ?? token[2])?.[0];
          if (name) dependencies.add(name);
        }
        continue;
      }
      const header = /^\s*\[([^\]]+)\]/.exec(line);
      if (header) section = header[1];
      const key = /^\s*["']?([\w.-]+)["']?\s*=/.exec(line)?.[1];
      if (!key) continue;
      if (/^(?:package|project)$/.test(section) && key === 'name') alias = /["']([^"']+)["']/.exec(line)?.[1];
      if (/(?:^|[.-])(?:dependencies|packages)$/.test(section)) dependencies.add(key);
    }
  } else if (name === 'go.mod') {
    alias = /^[ \t]*module[ \t]+(\S+)/m.exec(text)?.[1];
    let block = false;
    for (const line of text.split('\n')) {
      if (/^\s*require\s+\(/.test(line)) block = true;
      if (/^\s*\)/.test(line)) block = false;
      const key = (block ? /^\s*(\S+)\s+v\d/ : /^\s*require\s+(\S+)\s+v\d/).exec(line)?.[1];
      if (key) dependencies.add(key);
    }
  } else if (name.startsWith('requirements')) {
    for (const line of text.split('\n')) {
      const key = /^\s*([\w][\w.-]*)/.exec(line)?.[1];
      if (key) dependencies.add(key);
    }
  } else {
    const count = text.match(/<(?:dependency|PackageReference)\b|^[ \t]*(?:implementation|testImplementation|api|gem)[ \t]*[( '"]/gm)?.length;
    return { count };
  }
  return { alias, entries, exports, count: dependencies.size, refs: [...dependencies].slice(0, MAX_REFS) };
}

// Consume comments and strings as tokens. Searching inside them invents
// edges from examples, disabled imports and test diagnostics.
function jsImports(text) {
  const refs = new Set();
  const tokens = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\\r\n])*"?|'(?:\\[\s\S]|[^'\\\r\n])*'?|\x60(?:\\[\s\S]|[^\x60\\])*\x60?|[\w$]+|\S/g;
  let previous;
  for (const [token] of text.matchAll(tokens)) {
    if (token.startsWith('//') || token.startsWith('/*')) continue;
    if (token === '(' && (previous === 'require' || previous === 'import')) {
      previous = true;
      continue;
    }
    if ((previous === 'from' || previous === 'import' || previous === true) &&
        (token[0] === '"' || token[0] === "'") && token.endsWith(token[0]) &&
        token.length > 2 && token.length <= 514 && !token.includes('\\')) {
      refs.add(token.slice(1,-1));
    }
    previous = token;
  }
  return refs;
}

function imports(file, text) {
  if (javascript.test(file)) return jsImports(text);
  const refs = new Set();
  const python = /\.py[iw]?$/i.test(file);
  const rust = file.endsWith('.rs');
  const go = file.endsWith('.go');
  let block = false;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('//')) continue;
    if (python) {
      const match = /^(?:from|import)\s+([\w.]+)(?:\s+import\s+(\w+))?/.exec(line);
      if (!match) continue;
      const dots = match[1].match(/^\.+/)?.[0].length ?? 0;
      const base = (dots ? './' + '../'.repeat(dots - 1) : '') + match[1].slice(dots).replaceAll('.', '/');
      if (match[2]) refs.add(base + '/' + match[2]);
      refs.add(base);
    } else if (rust) {
      const mod = /\bmod\s+(\w+)\s*;/.exec(line)?.[1];
      if (mod) refs.add('./' + mod);
      const use = /\buse\s+([\w:]+)/.exec(line)?.[1];
      if (use) refs.add(use.replace(/^crate::/, 'src::').replaceAll('::', '/'));
    } else if (go) {
      if (/^import\s*\(/.test(line)) block = true;
      if (line.startsWith(')')) block = false;
      const spec = (block || line.startsWith('import ')) && /"([^"]+)"/.exec(line)?.[1];
      if (spec) refs.add(spec);
    } else {
      const dotted = /^import\s+([\w.]+);?$/.exec(line)?.[1];
      if (dotted) refs.add(dotted.replaceAll('.', '/'));
      for (const match of line.matchAll(/(?:\b(?:from|import|require)\s*(?:\(\s*)?|#include\s*)["']([^'"\r\n]{1,512})["']/g)) {
        refs.add(match[1]);
      }
    }
  }
  return refs;
}

export function analyze(record, text) {
  if (record.manifest) {
    const { alias, entries, exports, count, refs } = manifestInfo(record.path, text);
    if (typeof alias === 'string' && alias.length <= 512 && /^[\w@.-]+(?:\/[\w.-]+)*$/.test(alias)) record.alias = alias;
    record.exports = exports;
    record.entries = entries?.filter(p => typeof p === 'string' && p.length <= 512).slice(0, MAX_REFS);
    record.owner.dependencyCount += count ?? 0;
    record.refs = refs;
  } else {
    record.complexity = text.match(/\b(?:if|elif|for|while|case|catch|except|match)\b|&&|\|\|/g)?.length ?? 0;
    // The scan bounds source text. A local import following a long list
    // of external packages still contributes to the graph.
    record.refs = imports(record.path, text);
  }
}

// Ambiguous aliases and basenames provide no evidence of a link.
function unique(index, key, value) {
  index.set(key, index.has(key) && index.get(key) !== value ? null : value);
}

const javascript = /\.[cm]?[jt]sx?$/i;

function testKey(record) {
  const family = javascript.test(record.path) ? '.js' : path.extname(record.path);
  let name = path.basename(stem(record.path));
  if (record.isTest) name = name.replace(/^test[_-]/i, '').replace(/[._-](?:tests?|spec)$/i, '').replace(/(?:Tests?|Spec)$/, '');
  return name.toLowerCase() + family;
}

function workspace(ref, aliases) {
  if (ref.startsWith('.')) return;
  for (let end = ref.length; end > 0; end = ref.lastIndexOf('/', end - 1)) {
    const key = ref.slice(0, end);
    if (aliases.has(key)) return { peer: aliases.get(key), subpath: ref.slice(end + 1) };
  }
}

export function link(records, sampleSize, maxPath) {
  const aliases = new Map(), stems = new Map(), names = new Map();
  const mirrored = new Map(), goPackages = new Map();
  for (const r of records.values()) {
    if (r.manifest) r.owner.hasManifest = true;
    if (r.alias) unique(aliases, r.alias, r.owner);
    if (!r.code || r.isTest) continue;
    unique(stems, stem(r.path), r);
    const key = testKey(r);
    unique(names, path.join(r.owner.path, key), r);
    if (/^(src|lib)\//.test(r.path)) unique(mirrored, path.join(path.dirname(r.path).slice(4), key), r);
    if (r.path.endsWith('.go')) unique(goPackages, path.dirname(r.path), r);
    if (r.entry) r.owner.entry ??= r;
  }
  function lookup(p) {
    if (p.endsWith('/')) return stems.get(path.join(p,'index')) ?? stems.get(path.join(p,'__init__'));
    const result = records.get(p) ?? stems.get(p) ?? stems.get(p + '/index') ?? stems.get(p + '/__init__')
      ?? stems.get(p + '/mod') ?? (/\.[cm]?js$/.test(p) ? stems.get(stem(p)) : undefined);
    if (result && javascript.test(p) && !javascript.test(result.path)) return;
    return result;
  }
  function resolve(r, ref, peer, subpath) {
    if (ref.startsWith('.')) return lookup(path.join(path.dirname(r.path), ref));
    if (peer) {
      if (peer.exports) return peer.exports.get(subpath);
      if (!subpath) return peer.entry;
      const file = path.join(peer.path, subpath);
      const target = lookup(file) ?? goPackages.get(file);
      return target?.owner === peer ? target : undefined;
    }
    if (javascript.test(r.path)) return;
    if (/\.py[iw]?$/i.test(r.path)) {
      for (const base of [r.owner.path, path.join(r.owner.path, 'src'), '.', 'src']) {
        const item = lookup(path.join(base, ref));
        if (item && /\.py[iw]?$/i.test(item.path)) return item;
      }
      return;
    }
    return lookup(path.join(r.owner.path, ref)) ?? lookup(path.join(r.owner.path, 'src', ref))
      ?? lookup(path.join(r.owner.path, 'src/main/java', ref));
  }
  for (const r of records.values()) {
    if (r.exports) {
      r.owner.exports = new Map();
      for (const [name, paths] of r.exports) for (const file of paths) {
        const target = lookup(path.join(r.owner.path, file));
        if (target?.owner !== r.owner || !target.code || target.isTest) continue;
        target.entry = true;
        unique(r.owner.exports, name, target);
      }
    }
    for (const entry of r.entries ?? []) {
      const target = lookup(path.join(r.owner.path, entry));
      if (target?.owner !== r.owner || !target.code || target.isTest) continue;
      target.entry = true;
      r.owner.entry = target;
    }
  }
  for (const r of records.values()) {
    const targets = new Set();
    for (const ref of r.refs ?? []) {
      if (!ref || ref.length > 512) continue;
      const { peer, subpath } = workspace(ref, aliases) ?? {};
      if (peer && peer !== r.owner) r.owner.dependencies.add(peer.path);
      if (r.manifest || peer === null) continue;
      const target = resolve(r, ref, peer, subpath);
      if (!target || target === r || !target.code || target.isTest) continue;
      if (javascript.test(r.path) && !javascript.test(target.path) && !/\.(?:vue|svelte)$/i.test(target.path)) continue;
      if (/\.py[iw]?$/i.test(r.path) && !/\.py[iw]?$/i.test(target.path)) continue;
      targets.add(target);
    }
    if (r.code && r.isTest && !targets.size) {
      const key = testKey(r);
      let match = names.get(path.join(r.owner.path, key));
      // A null match is ambiguous. Use a conventional mirror only when
      // neither side declared a package boundary.
      if (match === undefined && !r.owner.hasManifest && /^(?:tests?|specs?|__tests__)\//.test(r.path)) {
        const source = mirrored.get(path.join(path.dirname(r.path.replace(/^[^/]+\//, '')), key));
        if (source && !source.owner.hasManifest) match = source;
      }
      if (match) targets.add(match);
    }
    for (const target of targets) {
      const owner = target.owner;
      if (owner !== r.owner) r.owner.dependencies.add(owner.path);
      if (!r.isTest) {
        target.callers++;
        continue;
      }
      target.linked = true;
      if (owner.testLinks.length < sampleSize && target.path.length <= maxPath && r.path.length <= maxPath) {
        owner.testLinks.push({ source: target.path, test: r.path });
      }
    }
  }
}
