import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const check = process.argv[2] === '--check'
const cli = !check && process.argv[2] && resolve(process.argv[2])
const read = file => readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
const digest = text => createHash('sha256').update(text).digest('hex')

// npm run diagrams -- /path/to/archify/bin/archify.mjs
// Keep browser receipts outside the published Pages tree. CI only needs the checked-in files.
function render(base, name, stamp) {
  const output = join(root, 'output')
  mkdirSync(output, { recursive: true })
  const cwd = mkdtempSync(join(output, name + '-'))
  mkdirSync(join(cwd, 'docs'))
  const page = join(cwd, 'docs', name + '.html')
  execFileSync(process.execPath, [cli, 'finalize', 'architecture', base + '.json', page,
    '--repo-root', root, '--quality', 'showcase', '--json'], { cwd, stdio: 'inherit' })
  const license = read(join(root, 'docs', 'ARCHIFY-LICENSE.txt')).trim()
  const html = read(page).replace(/^[ \t]+$/gm, '')
  return html + '<!--\n' + license + '\n-->\n' + stamp + '\n'
}

// Reuse Archify's routes, labels and node geometry. The README needs larger type
// than the zoomable viewer and must stay legible with scripting disabled.
function preview(html) {
  const svg = html.match(/<svg viewBox="[^"]+" role="img"[^>]*aria-labelledby="archify-diagram-title [^"]+"[^>]*>[\s\S]*?<\/svg>/)?.[0]
  if (!svg) throw Error('Expected an embedded Archify diagram')
  return svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ')
    .replace(/ tabindex="0" role="button"| aria-pressed="false"/g, '')
    .replace('<defs>', `<!-- Viewer SHA-256 ${digest(html)} -->
<style>
  svg { --mask:#fff; --ink:#142539; --sub:#354964; --blue:#0969da; --green:#00775b; --red:#b42347; --purple:#6939c6; --gold:#995500; }
  @media (prefers-color-scheme:dark) {
    svg { --mask:#101721; --ink:#f0f6fc; --sub:#c2cfe0; --blue:#76b9ff; --green:#53ddb0; --red:#ff8ca5; --purple:#c3a7ff; --gold:#ffc669; }
  }
  text { font:600 13px system-ui, "Microsoft YaHei", sans-serif; fill:var(--ink) }
  .t-primary { font-size:16px; font-weight:700 }
  [data-node-id] .t-muted { font-size:12px; font-weight:400; fill:var(--sub); transform:translateY(4px) }
  .c-grid, .c-mask { display:none }
  .c-region { stroke:var(--gold); stroke-dasharray:5 5; fill:var(--gold); fill-opacity:.04 }
  .t-cloud { fill:var(--gold) }
  [data-node-kind="frontend"] { color:var(--blue) }
  [data-node-kind="backend"] { color:var(--green) }
  [data-node-kind="security"] { color:var(--red) }
  [data-node-kind="database"] { color:var(--purple) }
  [data-node-kind="external"] { color:var(--sub) }
  [data-node-id] rect { stroke:currentColor; fill:currentColor; fill-opacity:.07 }
  .semantic-sigil { stroke:currentColor; fill:none; stroke-width:1.5; stroke-linecap:round; stroke-linejoin:round }
  .sigil-fill { fill:currentColor }
  .a-emphasis, .a-dashed, .a-security { fill:none; stroke:currentColor }
  .a-emphasis { color:var(--green) }
  .a-dashed { color:var(--purple); stroke-dasharray:6 4 }
  .a-security { color:var(--red); stroke-dasharray:6 4 }
  .m-emphasis, .t-edge-emphasis { fill:var(--green) }
  .m-dashed, .t-edge-dashed { fill:var(--purple) }
  .m-security, .t-edge-security { fill:var(--red) }
  [data-edge-from] text { paint-order:stroke; stroke:var(--mask); stroke-width:4px; stroke-linejoin:round }
  :is([data-edge-to="report"], [data-edge-to="state"], [data-edge-to="pending"], [data-edge-to="project"]) text { transform:translateX(-10px) }
</style>
<rect width="100%" height="100%" rx="16" fill="var(--mask)"/>
<defs>`) + '\n'
}

for (const name of ['architecture', 'architecture.zh-CN']) {
  const base = join(root, 'docs', name)
  const stamp = '<!-- Archify source SHA-256 ' + digest(read(base + '.json')) + ' -->'
  const html = cli ? render(base, name, stamp) : read(base + '.html')
  if (!html.trimEnd().endsWith(stamp)) throw Error('Run npm run diagrams -- /path/to/archify/bin/archify.mjs to update ' + name)
  const svg = preview(html)
  if (check) {
    if (svg !== read(base + '.svg')) throw Error('Run npm run diagrams to update ' + name)
  } else {
    if (cli) writeFileSync(base + '.html', html)
    writeFileSync(base + '.svg', svg)
  }
}
