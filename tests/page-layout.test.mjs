import test from 'node:test';
import assert from 'node:assert/strict';
import { setupInstructions } from '../app/conversation.mjs';
import { boxedInstructions } from '../app/two-boxes.mjs';
import { pageRules } from '../app/page-layout.mjs';

test('the route rules stand once in what every page is written by, and nothing there disagrees with them', () => {
  for (const rules of [boxedInstructions, setupInstructions]) {
    assert.equal(rules.split(pageRules).length, 2);
    for (const old of [/each collectible, task or fight as its own short block/u, /never one long paragraph of turns/u, /at least twelve/u, /once per block or step/u]) assert.doesNotMatch(rules, old);
    for (const rule of [/open pages on at least two different sites/u, /Directions are complete enough to follow/u, /Video moments/u, /Never use a number as the name of a thing/u, /Save, then look/u]) assert.match(rules, rule);
  }
});
