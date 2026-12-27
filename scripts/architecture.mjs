import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const output = resolve(import.meta.dirname,'../docs')
const escape = value => value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
function svg(d) {
  const ink = '#112e34', blue = '#0e5577', green = '#086b57', brown = '#84471e'
  const text = (x,y,line,size=19,color=ink,weight=400) =>
    '<text x="'+x+'" y="'+y+'" fill="'+color+'" font-size="'+size+'" font-weight="'+weight+'">'+escape(line)+'</text>'
  const list = (x,y,lines,dy=34) => lines.map((line,i) => text(x,y+dy*i,line)).join('\n')
  const rect = (x,y,w,h,fill,stroke='none') =>
    '<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="14" fill="'+fill+'" stroke="'+stroke+'"/>'
  const arrow = (path,color) => '<path d="'+path+'" stroke="'+color+'" stroke-width="2.7" fill="none" marker-end="url(#tip)"/>'
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 712" role="img" lang="'+d.lang+'" aria-labelledby="title desc">',
    '<title id="title">'+escape(d.title)+'</title><desc id="desc">'+escape(d.summary)+'</desc>',
    '<defs><marker id="tip" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path fill="'+ink+'" d="M0 0 10 5 0 10Z"/></marker></defs>',
    '<rect width="1280" height="712" rx="22" fill="#f5f6f2"/>',
    '<g font-family="Inter,Segoe UI,Arial,PingFang SC,Microsoft YaHei,sans-serif">',
    '<path fill="#df572e" d="M47 37h12l-8 19H39zM65 37h12l-8 19H57z"/>',
    text(90,53,'PIT-STOP    /    1.0',18,ink,700),
    text(40,111,d.title,41,ink,680),
    '<path d="M40 137H1240" stroke="#c4d3ce"/>',
    rect(40,168,318,248,'#ffffff','#ccdbd9'),
    text(64,215,d.host,28,ink,680),
    list(64,261,d.hostSteps,37),
    '<path d="M199 416v27" stroke="#647d7a" stroke-width="2" stroke-dasharray="5 4" marker-end="url(#tip)"/>',
    rect(40,450,318,142,'#e6ebe9'),
    text(64,490,d.basic,23,ink,650),
    list(64,529,d.basicSteps,32),
    arrow('M358 270H417',blue),
    rect(424,168,432,424,'#123441'),
    text(452,216,d.engine,28,'#ffffff',650),
    ...d.steps.flatMap(([label,note],i) => {
      const y = 266+i*88
      return [
        '<path d="M452 '+(y-27)+'H826" stroke="#335461"/>',
        '<circle cx="462" cy="'+(y+1)+'" r="5" fill="#75d6be"/>',
        text(480,y+7,label,22,'#ffffff',650),
        text(480,y+37,note,18,'#cee3e8'),
      ]
    }),
    arrow('M856 346H888V270H915',green),
    arrow('M856 418H888V494H915',brown),
    rect(922,168,318,200,'#d9f1e7','#afd9c6'),
    text(946,212,d.write,26,green,670),
    list(946,257,d.writeSteps,35),
    rect(922,392,318,200,'#fff0db','#ecd5b4'),
    text(946,438,d.keep,25,brown,670),
    list(946,482,d.keepSteps,35),
    '<path d="M640 592v24" stroke="#667f80" stroke-width="2"/>',
    rect(40,616,1200,64,'#e2ecee'),
    text(64,656,d.storage,21,blue,680),
    text(425,656,d.storageSteps,19,ink,500),
    '</g></svg>',
  ].join('\n')+'\n'
}

function page(d,name) {
  const details = d.details.map(([title,desc]) => '<details><summary>'+escape(title)+'</summary><p>'+escape(desc)+'</p></details>').join('\n')
  const other = d.lang === 'en' ? '<a href="architecture.zh-CN.html">简体中文</a>' : '<a href="architecture.html">English</a>'
  return [
    '<!doctype html><html lang="'+d.lang+'"><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<title>Pit-stop · '+escape(d.title)+'</title>',
    '<style>body{font:18px/1.55 system-ui,sans-serif;color:#112e34;max-width:1200px;padding:20px 4vw;margin:auto}header{display:flex;justify-content:space-between;margin:0 0 24px}a{color:#085873}img{width:100%;height:auto}details{padding:16px 0;border-bottom:1px solid #cadad4}summary{font-weight:650;cursor:pointer}p{max-width:76ch}summary:focus-visible,a:focus-visible{outline:3px solid #14674f;outline-offset:4px}@media(max-width:720px){figure{overflow-x:auto}img{min-width:900px}}figure{margin:0}</style>',
    '<header><a href="https://github.com/Finn763/pit-stop">Pit-stop</a>'+other+'</header>',
    '<main><figure><img src="'+name+'.svg" alt="'+escape(d.title)+'"></figure>',
    '<p>'+escape(d.summary)+'</p>',details,'</main></html>','',
  ].join('\n')
}
for (const name of ['architecture','architecture.zh-CN']) {
  const base = resolve(output,name)
  const data = JSON.parse(readFileSync(base+'.json','utf8'))
  for (const [ext,render] of [['svg',svg],['html',page]]) {
    const path = base+'.'+ext
    const content = render(data,name)
    if (!process.argv.includes('--check')) writeFileSync(path,content)
    else if (readFileSync(path,'utf8').replaceAll('\r\n','\n') !== content) throw Error('Run npm run diagrams to update ' + name)
  }
}
