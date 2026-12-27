import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import assert from 'node:assert/strict'

const root = resolve(import.meta.dirname,'..')
const files = []
function walk(folder) {
  for (const item of readdirSync(folder,{withFileTypes:true})) {
    const path = join(folder,item.name)
    if (item.isDirectory() && !['node_modules','__pycache__','release-notes'].includes(item.name)) walk(path)
    if (item.isFile()) files.push(path)
  }
}
for (const folder of ['engine','bin','skills','test','benchmark','hooks','scripts','docs','examples','.pi/extensions','.hermes-plugin','commands']) {
  walk(join(root,folder))
}
const pkg = JSON.parse(readFileSync(join(root,'package.json'),'utf8'))
for (const name of ['README.md','README.zh-CN.md','SECURITY.md','.pi/pit-stop.mjs','CHANGELOG.md',
  'docs/release-notes/v'+pkg.version+'.md','docs/release-notes/v'+pkg.version+'-zh-CN.md']) files.push(join(root,name))
const run = (file,...args) => execFileSync(process.execPath,[file,...args],{cwd:root,stdio:'inherit',windowsHide:true})
run('hooks/check-consistency.mjs')
run('scripts/architecture.mjs','--check')
for (const path of files) {
  if (/\.[cm]js$/.test(path)) run('--check',path)
  if (path.endsWith('.json')) JSON.parse(readFileSync(path,'utf8'))
  if (!path.endsWith('.md')) continue
  const source = readFileSync(path,'utf8')
  const text = path === join(root,'CHANGELOG.md') ? source.split(/\n## v0\./)[0] : source
  assert.ok(!/(?:[a-z]:[\\/](?:users|code)[\\/]|\/home\/[^ /\n]+\/|\/Users\/[^ /\n]+\/)/i.test(text),
    'Private location in ' + relative(root,path))
  assert.ok(!/(?:\bsix phases\b|六阶段|\.pit-stop\/run\.md)/i.test(text),'Obsolete workflow in ' + relative(root,path))
  for (const [,link] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^(?:https?:|#)/.test(link)) continue
    const target = resolve(dirname(path),decodeURIComponent(link.split('#')[0]))
    assert.ok(!relative(root,target).startsWith('..') && statSync(target,{throwIfNoEntry:false}),
      'Missing local link in ' + relative(root,path) + ' → ' + link)
  }
}
const python = process.platform === 'win32' ? 'python' : 'python3'
const scripts = files.filter(path => path.endsWith('.py') || path.endsWith('.toml'))
execFileSync(python,['-ISB','-c',[
  'import ast, pathlib, sys, tomllib',
  'for path in map(pathlib.Path, sys.argv[1:]):',
  '    source = path.read_text(encoding="utf-8")',
  '    if path.suffix == ".toml": tomllib.loads(source)',
  '    else: ast.parse(source, filename=str(path))',
].join('\n'),...scripts],{cwd:root,stdio:'inherit',windowsHide:true})
console.log('Source, generated diagrams, manifests and local documentation links passed.')
