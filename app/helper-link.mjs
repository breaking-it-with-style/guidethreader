// The door on the server where the helper knocks on the home network.
import { createServer } from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { demand } from '../base/contracts.mjs';

export const helperLinkPort = 18778;
const OPERATIONS = new Set(['guide.device.report', 'guide.device.watch', 'guide.device.live', 'guide.device.memory', 'guide.device.save']);
const LIMIT = 128 * 1024 * 1024, KEYS = 64;
const keysFor = profile => 'guide.helper-keys.' + profile;
const digest = key => createHash('sha256').update(key).digest('hex');

export function helperLink({ db, address, proxy, host = '127.0.0.1', port = helperLinkPort, run }) {
  const name = new URL(address).host;
  const rows = profile => { const kept = db.setting(keysFor(profile)); return Array.isArray(kept) ? kept : []; };
  function playerOf(header) {
    const key = /^Bearer ([\w-]{43})$/u.exec(header ?? '')?.[1];
    if (!key) return null;
    const asked = Buffer.from(digest(key), 'hex');
    for (const player of db.all('SELECT id,name FROM profiles')) {
      const kept = rows(player.id), row = kept.find(entry => timingSafeEqual(Buffer.from(entry.digest, 'hex'), asked));
      if (!row) continue;
      if (!row.used) { row.used = Date.now(); db.set(keysFor(player.id), kept); }
      return { ...player, device: row.digest.slice(0, 16) };
    }
    return null;
  }
  const server = createServer(async (request, response) => {
    const send = (status, data) => {
      response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify(data));
    };
    try {
      const from = request.socket.remoteAddress?.replace(/^::ffff:/u, '');
      if (from !== proxy || request.headers.host !== name || request.headers.origin !== undefined) return send(403, { error: 'Only a game helper may use this address.' });
      if (request.method !== 'POST' || request.headers['content-type'] !== 'application/json') return send(405, { error: 'Unsupported request.' });
      const player = playerOf(request.headers.authorization);
      if (!player) return send(401, { error: 'This game helper is not linked to a guide.' });
      let size = 0;
      const parts = [];
      for await (const part of request) {
        if ((size += part.length) > LIMIT) return send(413, { error: 'That is more than a helper may send at once.' });
        parts.push(part);
      }
      const input = JSON.parse(Buffer.concat(parts).toString('utf8'));
      if (input?.op === 'hello') return send(200, { player: player.name });
      if (!OPERATIONS.has(input?.op)) return send(404, { error: 'A game helper can\'t do this.' });
      send(200, await run(player.id, input, player.device));
    } catch (error) {
      if (response.headersSent) return response.end();
      send(error?.status ?? 400, { error: error?.status ? error.message : 'This could not be read.', code: error?.code });
    }
  });
  return {
    offer(profile, label) {
      const key = randomBytes(32).toString('base64url');
      const kept = rows(profile).filter(row => row.used).sort((a, b) => a.since - b.since).slice(1 - KEYS);
      db.set(keysFor(profile), [...kept, { digest: digest(key), label: String(label ?? '').slice(0, 80), since: Date.now() }]);
      return { address: new URL(address).origin, at: proxy, key };
    },
    async start() {
      demand(new URL(address).protocol === 'https:', 'helper_link', 'The helper address must be https.');
      await new Promise((done, fail) => { server.once('error', fail); server.listen(port, host, done); });
      return server.address().port;
    },
    close: () => new Promise(done => { server.close(done); server.closeAllConnections(); }),
  };
}
