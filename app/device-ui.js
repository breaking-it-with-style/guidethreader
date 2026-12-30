// In the browser: talks to the helper.
import { api } from '/companion.js';
import { createRelay } from '/guide-device-relay.js';

const HELPER = 'http://127.0.0.1:18777';
const PROTOCOL = 'ggc-game-helper-v1';
let started = false, offered = 0;
let waits = false;

export async function helper(path, body = {}) {
  const response = await fetch(HELPER + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, mode: 'cors',
    targetAddressSpace: 'loopback', body: JSON.stringify({ protocol: PROTOCOL, ...body }) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(result.error ?? 'The game helper did not answer.'), { status: response.status });
  return result;
}

function announce(state) {
  const line = document.getElementById('settings-device'), steps = document.getElementById('settings-device-steps');
  const outdated = state.state === 'connected' && state.outdated === true;
  if (line) line.textContent = state.state === 'linked' ? 'Connected: ' + state.label + '. It sends this PC\'s saves to ' + state.player + '\'s guide by itself, also when the guide is closed.'
    : state.state === 'connected' ? 'Connected: ' + state.label + ' · ' + state.games + ' installed ' + (state.games === 1 ? 'game' : 'games') +
      ' found. Saves of games with a tracker are copied while this page is open.' +
      (outdated ? ' A newer game helper is ready: download it below and run Install Game Helper.cmd again to update.' : '') + (state.problem ? ' ' + state.problem : '')
    : state.state === 'local' ? 'This PC runs the app, so its games are read directly. No helper is needed here.'
      : document.body.dataset.openAccounts ? 'On a Mac or Linux the app can\'t look for your games yet. Type the name when you add one. There is no helper to install.'
      : 'The game helper isn\'t running on this device. Install it on your gaming PC to pick your installed games and track your saves.';
  if (steps) {
    steps.hidden = state.state !== 'missing' && !outdated || Boolean(document.body.dataset.openAccounts);
    const link = steps.querySelector('a');
    if (link) link.textContent = outdated ? 'Download the updated game helper' : 'Download the game helper';
  }
  document.dispatchEvent(new CustomEvent('guide-device', { detail: state }));
}

async function pause(ms) {
  if (waits && document.hidden) {
    const started = Date.now();
    await helper('/saves', { watches: [], wait: ms }).catch(() => null);
    if (Date.now() - started >= ms / 2) return;
  }
  await new Promise(done => setTimeout(done, ms));
}

async function linked(hello) {
  waits = hello.waits === true;
  if (hello.link !== true) return false;
  if (!hello.linked && Date.now() - offered > 10 * 60_000) {
    offered = Date.now();
    const offer = await api('guide.device.link', { label: hello.label }).catch(() => null);
    if (offer?.key) hello = { ...hello, linked: (await helper('/link', offer).catch(() => null))?.linked };
  }
  if (hello.linked) announce({ state: 'linked', label: hello.label, player: hello.linked });
  return Boolean(hello.linked);
}

export function startDeviceRelay() {
  if (started) return;
  started = true;
  createRelay({ helper, api, pause, onState: announce, standBy: linked, hidden: () => document.hidden }).start();
}
