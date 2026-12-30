import test from 'node:test';
import assert from 'node:assert/strict';
import { hasChatGpt, createChatGPT, ConnectionStore } from '../base/chatgpt-sign-in.mjs';
import { everythingItUses } from '../tools/get-chatgpt-sign-in.mjs';

test('without the kit the app starts, and says how to get it', { skip: hasChatGpt && 'the kit is on this PC' }, () => {
  assert.throws(() => createChatGPT({}), /Connect ChatGPT/u);
  assert.throws(() => new ConnectionStore('x'), /Connect ChatGPT/u);
});
test('the kit gets what it uses, and what that uses, and nothing else', () => {
  const list = { 'node_modules/a': { dependencies: { b: '1' } }, 'node_modules/b': { dependencies: { a: '1' } }, 'node_modules/c': {} };
  assert.deepEqual(everythingItUses(list, ['a']).sort(), ['a', 'b']);
  assert.throws(() => everythingItUses(list, ['d']), /not in the list/u);
});
