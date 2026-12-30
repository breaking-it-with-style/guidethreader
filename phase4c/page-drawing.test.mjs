import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

class Node {
  constructor(tag) { this.tagName = tag.toUpperCase(); this.nodes = []; this.className = ''; }
  appendChild(node) { this.nodes.push(node); return node; }
  append(...nodes) { this.nodes.push(...nodes); }
  get lastElementChild() { return this.nodes.filter(node => node.nodes).at(-1) ?? null; }
  addEventListener() {}
  set textContent(value) { this.nodes = [{ text: value }]; }
  get textContent() { return this.nodes.map(node => node.text ?? node.textContent).join(''); }
}
const page = { createElement: tag => new Node(tag), createTextNode: text => ({ text }) };
const source = readFileSync(new URL('../phase4b/player-ui.js', import.meta.url), 'utf8').replace(/\r\n/gu, '\n');
const code = source.slice(source.indexOf('function inlineMarkdown('), source.indexOf('\nfunction showCustomizations(')).replaceAll('export function', 'function');
const renderMarkdown = new Function('document', code + '\nreturn renderMarkdown;')(page);
const outline = markdown => {
  const lines = [], walk = (node, depth) => { for (const child of node.nodes) {
    if (!child.nodes) continue;
    if (child.tagName === 'LI') lines.push('  '.repeat(depth) + '- ' + child.nodes.filter(part => !['UL', 'OL', 'P'].includes(part.tagName)).map(part => part.text ?? part.textContent).join(''));
    else if (child.tagName === 'P') lines.push('  '.repeat(depth) + (child.className === 'guide-gallery' ? '[picture]' : child.textContent));
    if (['LI', 'UL', 'OL'].includes(child.tagName)) walk(child, child.tagName === 'LI' ? depth + 1 : depth);
  } };
  walk(renderMarkdown(new Node('div'), markdown), 0);
  return lines;
};
const shot = '![Harbor](https://guides.example/harbor.jpg)';

test('the points of a step stand at the same depth before and after a picture', () => {
  assert.deepEqual(outline(`8. **Harbor**\n   - Go to the crane.\n     - **In the chest:** Tonic\n\n   ${shot}\n\n   - Go on to the pier.\n     - **In the chest:** 5 Coins\n   - So far: 2 of 9.`),
    ['- Harbor', '  - Go to the crane.', '    - In the chest: Tonic', '  [picture]', '  - Go on to the pier.', '    - In the chest: 5 Coins', '  - So far: 2 of 9.']);
  assert.deepEqual(outline(`8. **Harbor**\n   - First.\n\n   - Second, after an empty line.\n   ${shot}\n   ${shot}\n   - Third.`), ['- Harbor', '  - First.', '  - Second, after an empty line.', '  [picture]', '  [picture]', '  - Third.']);
});

test('a line under a step\'s points stands on its own, and a point that runs on keeps its second line', () => {
  assert.deepEqual(outline('1. **Harbor**\n   - Behind the boat, chest:\n     - **Brass Key**\n   ([one](https://a.example/x), [two](https://b.example/x))\n\n---\n\n2. **Pier**'), ['- Harbor', '  - Behind the boat, chest:', '    - Brass Key', '(one, two)', '- Pier']);
  assert.deepEqual(outline('1. **Harbor**\n   - Behind the boat\n     and under the net.\n   - Go on.\n2. **Pier**\n   by the lamp.'), ['- Harbor', '  - Behind the boat and under the net.', '  - Go on.', '- Pier by the lamp.']);
});

test('a picture or an empty line still ends a list when nothing of it follows', () => {
  assert.deepEqual(outline(`- One\n\n${shot}\n\nWords after it.\n\n- A new list`), ['- One', '[picture]', 'Words after it.', '- A new list']);
  assert.deepEqual(outline('1. **Harbor**\n   - Go.\n\n---\n\n2. **Pier**\n   - Stop.'), ['- Harbor', '  - Go.', '- Pier', '  - Stop.']);
  assert.deepEqual(outline(`1. **Harbor**\n   - Go.\n\n   ${shot}\n\n2. **Pier**`), ['- Harbor', '  - Go.', '  [picture]', '- Pier']);
});
