// Turns MANUAL.md into manual.html.
// Turns MANUAL.md into manual.html, the pretty one. Change the words in MANUAL.md, then run:
//   node tools/make-manual.mjs
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
export const anchor = title => title.toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').trim().replaceAll(' ', '-');

function inline(text) {
  const kept = [], keep = html => '\u0000' + (kept.push(html) - 1) + '\u0000';
  return escape(text.replace(/`([^`]+)`/gu, (_, code) => keep('<code>' + escape(code) + '</code>')))
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/gu, (_, alt, src) => keep('<img src="' + src + '" alt="' + alt + '">'))
    .replace(/\[([^\]]+)\]\(([^)]+)\)/gu, (_, label, href) => '<a href="' + href + '">' + label + '</a>')
    .replace(/\*\*([^*]+)\*\*/gu, '<strong>$1</strong>')
    .replace(/\u0000(\d+)\u0000/gu, (_, n) => kept[n]);
}

const cells = row => row.trim().replace(/^\||\|$/gu, '').split('|').map(cell => cell.trim());

function blocks(lines) {
  const out = [];
  for (let n = 0; n < lines.length;) {
    const line = lines[n];
    if (!line.trim()) { n++; continue; }
    if (line.startsWith('```')) {
      const from = ++n;
      while (n < lines.length && !lines[n].startsWith('```')) n++;
      out.push('<div class="code"><button type="button">Copy</button><pre>' + escape(lines.slice(from, n++).join('\n')) + '</pre></div>');
      continue;
    }
    const heading = line.match(/^(#{1,4}) (.+)$/u);
    if (heading) { out.push('<h' + heading[1].length + ' id="' + anchor(heading[2]) + '">' + inline(heading[2]) + '</h' + heading[1].length + '>'); n++; continue; }
    if (line.startsWith('>')) {
      const quoted = [];
      while (n < lines.length && lines[n].startsWith('>')) quoted.push(lines[n++].replace(/^> ?/u, ''));
      const kind = quoted[0].match(/^\[!(\w+)\]$/u)?.[1].toLowerCase();
      out.push('<aside class="' + (kind ?? 'note') + '"><strong>' + ({ tip: 'Good to know', warning: 'Careful' }[kind] ?? 'Note') + '</strong>' + blocks(kind ? quoted.slice(1) : quoted) + '</aside>');
      continue;
    }
    if (line.startsWith('|')) {
      const rows = [];
      while (n < lines.length && lines[n].startsWith('|')) rows.push(cells(lines[n++]));
      const [head, , ...body] = rows, row = (list, tag) => '<tr>' + list.map(cell => '<' + tag + '>' + inline(cell) + '</' + tag + '>').join('') + '</tr>';
      out.push('<div class="table"><table><thead>' + row(head, 'th') + '</thead><tbody>' + body.map(list => row(list, 'td')).join('') + '</tbody></table></div>');
      continue;
    }
    const item = /^(\d+\.|-) (.*)$/u;
    if (item.test(line)) {
      const tag = line.startsWith('-') ? 'ul' : 'ol', items = [];
      while (n < lines.length && (item.test(lines[n]) || /^ {2,}\S/u.test(lines[n]) || (!lines[n].trim() && /^ {2,}\S/u.test(lines[n + 1] ?? '')))) {
        const start = lines[n].match(item);
        if (start) items.push([start[2]]); else items.at(-1).push(lines[n].replace(tag === 'ol' ? /^ {1,3}/u : /^ {1,2}/u, ''));
        n++;
      }
      out.push('<' + tag + '>' + items.map(([first, ...rest]) => '<li>' + inline(first) + (rest.length ? blocks(rest) : '') + '</li>').join('') + '</' + tag + '>');
      continue;
    }
    const text = [];
    while (n < lines.length && lines[n].trim() && !/^(#|>|\||```|- |\d+\. )/u.test(lines[n])) text.push(lines[n++]);
    if (!text.length) text.push(lines[n++]);
    const html = inline(text.join(' '));
    out.push(/^<img [^>]+>$/u.test(html) ? '<figure>' + html + '<figcaption>' + html.match(/alt="([^"]*)"/u)[1] + '</figcaption></figure>' : '<p>' + html + '</p>');
  }
  return out.join('\n');
}

export function makeManual(markdown) {
  const lines = markdown.replaceAll('\r\n', '\n').split('\n'), title = lines.find(line => line.startsWith('# ')).slice(2);
  const parts = lines.filter(line => line.startsWith('## ')).map(line => line.slice(3));
  const intro = lines.slice(lines.indexOf('# ' + title) + 1, lines.findIndex(line => line.startsWith('## ')));
  const rest = lines.slice(lines.findIndex(line => line.startsWith('## ')));
  return `<!doctype html>
<!-- Made from MANUAL.md by tools/make-manual.mjs. Change MANUAL.md, not this. -->
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<style>
  :root { color-scheme: dark; --ground: #100f16; --panel: #191822; --line: #34303f; --text: #e9e5da; --soft: #b3adbd; --gold: #f3dca6; --go: #7fd0a4; --care: #f0a35e; }
  * { box-sizing: border-box; }
  html { scroll-behavior: smooth; scroll-padding-top: 24px; }
  body { margin: 0; background: var(--ground); color: var(--text); font: 17px/1.65 "Segoe UI", system-ui, sans-serif; }
  .all { display: grid; grid-template-columns: 270px minmax(0, 800px); gap: 56px; max-width: 1180px; margin: 0 auto; padding: 48px 28px 120px; }
  nav { position: sticky; top: 32px; align-self: start; max-height: calc(100vh - 64px); overflow: auto; font-size: 15px; }
  nav p { margin: 0 0 8px; color: var(--soft); }
  nav a { display: block; padding: 6px 12px; border-left: 2px solid var(--line); color: var(--soft); text-decoration: none; }
  nav a:hover, nav a:focus-visible { color: var(--gold); border-color: var(--gold); }
  h1, h2, h3 { font-family: Georgia, "Times New Roman", serif; color: var(--gold); line-height: 1.25; text-wrap: balance; }
  h1 { font-size: 42px; margin: 0 0 8px; }
  h2 { font-size: 29px; margin: 72px 0 12px; padding-top: 28px; border-top: 1px solid var(--line); }
  h3 { font-size: 21px; margin: 34px 0 8px; }
  p { margin: 12px 0; }
  a { color: var(--gold); }
  li { margin: 7px 0; }
  ol, ul { padding-left: 26px; }
  ol > li::marker { color: var(--gold); font-weight: 700; }
  code { padding: 2px 6px; border-radius: 5px; background: #262433; font: 0.88em Consolas, "Courier New", monospace; overflow-wrap: anywhere; }
  .code { position: relative; margin: 14px 0; }
  pre { margin: 0; padding: 16px 84px 16px 18px; overflow-x: auto; border: 1px solid var(--line); border-radius: 10px; background: #0b0a10; font: 14.5px/1.6 Consolas, "Courier New", monospace; }
  .code button { position: absolute; top: 9px; right: 9px; padding: 5px 11px; border: 1px solid var(--line); border-radius: 7px; background: var(--panel); color: var(--text); font: inherit; font-size: 13px; cursor: pointer; }
  .code button:hover { border-color: var(--gold); color: var(--gold); }
  .table { overflow-x: auto; margin: 16px 0; border: 1px solid var(--line); border-radius: 10px; }
  table { width: 100%; border-collapse: collapse; font-size: 16px; }
  th, td { padding: 10px 14px; text-align: left; vertical-align: top; }
  th { background: var(--panel); color: var(--soft); font-weight: 600; }
  tr + tr td { border-top: 1px solid var(--line); }
  aside { margin: 18px 0; padding: 14px 18px; border: 1px solid var(--line); border-radius: 10px; background: var(--panel); }
  aside > strong { display: block; color: var(--go); }
  aside.warning > strong { color: var(--care); }
  aside p { margin: 4px 0 0; }
  figure { margin: 22px 0; }
  img { display: block; max-width: 100%; height: auto; border: 1px solid var(--line); border-radius: 10px; }
  figcaption { margin-top: 7px; color: var(--soft); font-size: 14.5px; }
  @media (max-width: 900px) { .all { display: block; padding: 28px 18px 80px; } nav { position: static; max-height: none; margin-bottom: 40px; } h1 { font-size: 33px; } h2 { font-size: 25px; } }
  @media print { :root { color-scheme: light; --ground: #fff; --panel: #f4f2ec; --line: #ccc; --text: #111; --soft: #444; --gold: #6b4e00; } nav, .code button { display: none; } .all { display: block; } pre, code { background: #f4f2ec; } }
</style>
</head>
<body>
<div class="all">
<nav aria-label="Contents"><p>Contents</p>${parts.map(part => '<a href="#' + anchor(part) + '">' + inline(part) + '</a>').join('')}</nav>
<main>
<h1>${inline(title)}</h1>
${blocks(intro)}
${blocks(rest)}
</main>
</div>
<script>
  for (const button of document.querySelectorAll('.code button')) button.addEventListener('click', async () => {
    const text = button.nextElementSibling;
    try { await navigator.clipboard.writeText(text.textContent); button.textContent = 'Copied'; }
    catch { getSelection().selectAllChildren(text); button.textContent = 'Press Ctrl+C'; }
    setTimeout(() => { button.textContent = 'Copy'; }, 1800);
  });
</script>
</body>
</html>
`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const at = name => new URL('../' + name, import.meta.url);
  await writeFile(at('manual.html'), makeManual(await readFile(at('MANUAL.md'), 'utf8')));
  console.log('manual.html is made.');
}
