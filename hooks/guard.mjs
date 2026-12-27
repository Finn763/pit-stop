// A command-position tripwire. Never evaluate the command or read its targets.
const invalid = 'Unrecognized or ambiguous hook input.';
const destructive = 'Destructive command or publication request.';

// JSON.parse accepts repeated keys. Reject them even when a spelling uses escapes.
function parseInput(text) {
  const data = JSON.parse(text);
  const keys = [];
  for (const [token, colon] of text.matchAll(/"(?:[^"\\]|\\.)*"\s*(:)?|[{}]/g)) {
    if (token === '{') keys.push(new Set());
    if (token === '}') keys.pop();
    if (colon) {
      const key = JSON.parse(token.slice(0, -1));
      if (keys.at(-1).has(key)) throw new Error();
      keys.at(-1).add(key);
    }
  }
  const command = data?.tool_input?.command;
  if (typeof command !== 'string' || !command.trim() || command.includes('\0') ||
      !command.isWellFormed()) throw new Error();
  // Legacy callers omit tool_name. Recognize common PowerShell-only forms there.
  const powershell = /^(?:powershell|pwsh)$/i.test(data.tool_name) ||
    (!data.tool_name && /\$[\w:]+\s*=|\bForEach-Object\b|%\s*\{|\\Remove-Item\b/i.test(command));
  return { command, powershell };
}

const basename = word => word.split(/[\\/]/).at(-1).toLowerCase().replace(/\.(exe|cmd|bat)$/, '');
const assignment = /^[A-Za-z_]\w*=/;
const prefixes = /^(?:if|then|elif|else|while|until|do|!|\{|busybox|nohup|setsid|sudo|command|env|exec|time|timeout|xargs|nice)$/;
const values = {
  sudo: /^(-[ugChprTt]|--user|--group|--chdir|--host|--prompt|--role|--command-timeout)$/,
  env: /^(-[uC]|--unset|--chdir)$/,
  time: /^(-[fo]|--format|--output)$/,
  timeout: /^(-[sk]|--signal|--kill-after)$/,
  xargs: /^(-[aEILnPs]|--arg-file|--eof|--replace|--max-lines|--max-args|--max-procs|--max-chars)$/,
  nice: /^(-n|--adjustment)$/,
  exec: /^-a$/,
  git: /^(-[Cc]|--git-dir|--work-tree|--namespace|--config-env|--super-prefix)$/,
  npm: /^(-[wC]|--workspace|--prefix|--filter|--dir|--registry)$/,
};

function afterOptions(words, index, tool) {
  while (words[index]?.startsWith('-')) {
    const flag = words[index++];
    if (flag === '--') break;
    if (values[tool]?.test(flag)) index++;
  }
  return index;
}

function destructiveGit(words, start, depth) {
  const index = afterOptions(words, start, 'git');
  const sub = words[index]?.toLowerCase();
  const args = words.slice(index + 1);
  const force = args.some(a => a === '--force' || /^-[a-zA-Z]*f[a-zA-Z]*$/.test(a));
  // Inline aliases can change both the executable and the subcommand.
  const alias = value => inspect(value.startsWith('!') ? value.slice(1) : 'git ' + value, depth + 1);
  for (const opt of words.slice(start, index)) {
    const match = /^(?:-c)?alias\.([^=]+)=(.*)$/is.exec(opt);
    if (match && sub === match[1].toLowerCase() && alias(match[2])) return true;
  }
  switch (sub) {
    case 'push':
    case 'rm': return true;
    case 'reset': return args.includes('--hard');
    case 'clean': return force;
    case 'branch': return force || args.some(a => /^-[a-zA-Z]*D/.test(a));
    case 'stash': return ['drop', 'clear', 'pop'].includes(args[0]);
    case 'update-ref': return args.includes('-d');
    case 'config': {
      const name = args.findIndex(a => /^alias\./i.test(a));
      return name !== -1 && !!args[name + 1] && alias(args[name + 1]);
    }
    case 'worktree': return args[0] === 'remove';
    case 'switch': return force || args.includes('--discard-changes') ||
      args.some(a => a === '--force-create' || a.startsWith('-C'));
    case 'checkout':
    case 'restore':
      return force || args.includes('--discard-changes') ||
        (sub === 'checkout' && args.some(a => a.startsWith('-B'))) ||
        args.some(arg => {
          const a = arg.replaceAll('\\', '/');
          return /^(?::\/|:\(top\)|(?:\.\/)*\.\/*)$/.test(a) ||
            /^(?::\/|:\((?:top|glob)(?:,glob)?\)|(?:\.\/)*)\*{1,2}$/.test(a);
        });
    default: return false;
  }
}

function dangerous(words, depth, powershell) {
  if (depth > 16) throw new Error();
  let i = 0;
  while (i < words.length) {
    if (assignment.test(words[i])) { i++; continue; }
    const tool = basename(words[i++]);
    if (prefixes.test(tool)) {
      if (tool === 'command' && /^-[vV]$/.test(words[i])) return false;
      if (tool === 'env' && ['-S', '--split-string'].includes(words[i])) {
        return inspect(words.slice(i + 1).join(' '), depth + 1);
      }
      if (tool === 'env' && words[i]?.startsWith('--split-string=')) {
        return inspect(words.slice(i).join(' ').slice('--split-string='.length), depth + 1);
      }
      i = afterOptions(words, i, tool);
      if (tool === 'timeout') i++;
      continue;
    }
    if (powershell && (tool === '.' || tool === 'return')) continue;
    if (/^(?:rm|rmdir|unlink|del|erase|rd|remove-item|ri|truncate|clear-content|clc)$/.test(tool)) return true;
    if (tool === 'git') return destructiveGit(words, i, depth);
    const args = words.slice(i);
    if (tool === 'find') {
      if (args.includes('-delete')) return true;
      for (let p = 0; p < args.length; p++) {
        if (!/^-(?:exec|ok)(?:dir)?$/.test(args[p])) continue;
        const start = ++p;
        while (p < args.length && args[p] !== ';' && args[p] !== '+') p++;
        if (dangerous(args.slice(start, p), depth + 1)) return true;
      }
      return false;
    }
    if (/^(?:hg|svn|bzr|fossil|pijul|darcs)$/.test(tool)) {
      return args.includes('push') && args.some(a => a === '--force' || a === '-f');
    }
    if (tool === 'eval' || tool === 'invoke-expression' || tool === 'iex') {
      return inspect(args.join(' '), depth + 1, tool !== 'eval');
    }
    if (/^(?:sh|bash|dash|zsh|ksh|ash|fish)$/.test(tool)) {
      const flag = args.findIndex(a => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(a));
      return flag !== -1 && inspect(args[flag + 1] ?? '', depth + 1);
    }
    if (/^(?:cmd|pwsh|powershell)$/.test(tool)) {
      if (args.some(a => /^-(?:e|enc|encodedcommand)$/i.test(a))) return true;
      const flag = args.findIndex(a => /^(?:\/[ck]|-c|-command)$/i.test(a));
      return flag !== -1 && inspect(args.slice(flag + 1).join(' '), depth + 1, tool !== 'cmd');
    }
    if (/^(?:python(?:\d+(?:\.\d+)?)?|py)$/.test(tool)) {
      const flag = args.indexOf('-c');
      return flag !== -1 && /\b(?:os\.(?:remove|unlink|rmdir)|shutil\.rmtree|unlink|rmdir)\s*\(/.test(args[flag + 1]);
    }
    if (tool === 'node') {
      const flag = args.findIndex(a => a === '-e' || a === '--eval');
      return flag !== -1 && /\b(?:rm|rmdir|unlink)(?:Sync)?\s*\(/.test(args[flag + 1]);
    }
    if (/^(?:npm|pnpm|yarn|cargo|gem)$/.test(tool)) {
      return ['publish', 'unpublish', 'push'].includes(words[afterOptions(words, i, 'npm')]);
    }
    if (tool === 'gh') return args[0] === 'release' && ['create', 'upload', 'delete'].includes(args[1]);
    if (tool === 'twine') return args[0] === 'upload';
    if (tool === 'docker') return args[0] === 'push';
    return false;
  }
  return false;
}

// Preserve quoted arguments, but inspect executable substitutions and nested shells.
// Keep the outer command intact across substitutions, e.g. git checkout $(...) -- .
function inspect(text, depth = 0, powershell = false) {
  if (depth > 16) throw new Error();
  const forkBomb = /:\s*\(\s*\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/y;
  let pos = 0;
  function list(stop, level) {
    if (level > 16) throw new Error();
    let words = [], word = '', quote = '', quoted = false;
    let windowsPath = false, redirect = '', overwrite = false, assigned = false;
    function finishWord() {
      if (!word && !quoted) return;
      if (!redirect) words.push(assigned && !words.length && quoted ? '_' : word);
      if (redirect === '>' && !/^(?:\/dev\/null|nul)$/i.test(word)) overwrite = true;
      word = '';
      quoted = false;
      windowsPath = false;
      redirect = '';
    }
    function finishCommand() {
      finishWord();
      if (overwrite && (!words.length || words[0] === ':' ||
          (words[0] === 'printf' && words[1] === ''))) return true;
      return dangerous(words, level, powershell);
    }
    while (pos < text.length) {
      const ch = text[pos++];
      const next = text[pos];
      if (ch === quote) { quote = ''; continue; }
      if (quote === "'") { word += ch; continue; }
      if (powershell && ch === '`') {
        if (!next) throw new Error();
        if (next !== '\n') word += next;
        pos++;
        continue;
      }
      if (!powershell && ch === '\\') {
        if (next === undefined) throw new Error();
        // Inspect only the prefix. Rechecking a growing escaped word takes quadratic time.
        if (word.length <= 2 && /^(?:[A-Za-z]:|\.{1,2})$/.test(word)) windowsPath = true;
        if (windowsPath || (quote && !/["$\\`\n]/.test(next))) word += ch;
        else { pos++; if (next !== '\n') word += next; }
        continue;
      }
      if (!quote && ch === stop) return finishCommand();
      if ((ch === '$' && next === '(') || ch === '`') {
        if (ch === '$') pos++;
        if (list(ch === '$' ? ')' : '`', level + 1)) return true;
        word += '_';
        continue;
      }
      if (quote) { word += ch; continue; }
      if (ch === '"' || ch === "'") { quote = ch; quoted = true; continue; }
      if (powershell && ch === '=' && !quoted &&
          ((!words.length && /^\$[\w:]+$/.test(word)) ||
           (words.length === 1 && !word && /^\$[\w:]+$/.test(words[0])))) {
        // The right-hand side can be a command pipeline or a quoted literal.
        word = '';
        words = [];
        assigned = true;
        continue;
      }
      if (powershell && ch === '{' && !word.endsWith('$')) {
        if (list('}', level + 1)) return true;
        word += '_';
        continue;
      }
      if (ch === ':' && !word) {
        forkBomb.lastIndex = pos - 1;
        if (forkBomb.test(text)) return true;
      }
      if (ch === '#' && !word && !quoted) {
        while (pos < text.length && !/[\r\n]/.test(text[pos])) pos++;
        continue;
      }
      if (ch === '>' || ch === '<') {
        if (/^\d+$/.test(word)) word = '';
        finishWord();
        redirect = next === ch || next === '&' ? ch + text[pos++] : ch;
        continue;
      }
      if (/[;&|()\r\n]/.test(ch)) {
        if (finishCommand()) return true;
        words = [];
        assigned = false;
        redirect = '';
        overwrite = false;
      } else if (/\s/.test(ch)) finishWord();
      else word += ch;
    }
    if (stop || quote) throw new Error();
    return finishCommand();
  }
  return list('', depth);
}

export function blockReason(text) {
  try {
    const { command, powershell } = parseInput(text);
    return inspect(command.replace(/\r\n/g, '\n'), 0, powershell) ? destructive : null;
  } catch {
    return invalid;
  }
}
