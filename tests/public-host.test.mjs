import assert from 'node:assert/strict';
import test from 'node:test';
import { BoundedSources, isPublicHost } from '../app/research.mjs';
import { searchLeads } from '../app/library-research.mjs';

const dns = table => async name => { if (!table[name]) throw new Error('not found'); return table[name]; };
const v4 = (...addresses) => addresses.map(address => ({ address, family: 4 }));
const v6 = (...addresses) => addresses.map(address => ({ address, family: 6 }));

test('a page found by web search is read only from a public site, never this PC or the home network', async () => {
  const resolve = dns({
    'guides.example.com': v4('93.184.216.34'), 'router.example.com': v4('192.168.1.1'), 'loop.example.com': v4('127.0.0.1'),
    'mixed.example.com': [...v4('93.184.216.34'), ...v4('10.0.0.5')], 'cloud.example.com': v4('169.254.169.254'),
    'cgnat.example.com': v4('100.64.1.1'), 'six.example.com': v6('2606:2800:220:1:248:1893:25c8:1946'),
    'six-local.example.com': v6('fd00::1'), 'mapped.example.com': v6('::ffff:127.0.0.1'), 'link.example.com': v6('fe80::1'),
  });
  for (const host of ['guides.example.com', 'six.example.com']) assert.equal(await isPublicHost(host, { resolve }), true, host);
  for (const host of ['router.example.com', 'loop.example.com', 'mixed.example.com', 'cloud.example.com', 'cgnat.example.com',
    'six-local.example.com', 'mapped.example.com', 'link.example.com', 'missing.example.com', 'localhost', 'printer.local',
    'nas.lan', '127.0.0.1', '192.168.1.1', '[::1]', 'intranet', 'a.internal'])
    assert.equal(await isPublicHost(host, { resolve }), false, host);
});

test('only search-found pages use the public check; other reads stay on the approved list, over https without ports or logins', async () => {
  const asked = [];
  const sources = new BoundedSources(async url => { asked.push(String(url)); return new Response('<html></html>', { headers: { 'content-type': 'text/html' } }); },
    { limit: 10, publicHost: async host => host === 'guides.example.com' });
  await assert.rejects(sources.get('https://guides.example.com/a', { kind: 'html' }), { code: 'source_not_permitted' });
  assert.equal((await sources.get('https://guides.example.com/a', { kind: 'html', open: true })).url, 'https://guides.example.com/a');
  for (const url of ['http://guides.example.com/a', 'https://guides.example.com:8443/a', 'https://user:pw@guides.example.com/a', 'https://other.example.com/a'])
    await assert.rejects(sources.get(url, { kind: 'html', open: true }), { code: 'source_not_permitted' }, url);
  assert.deepEqual(asked, ['https://guides.example.com/a']);
});

test('pages a web search read come from the search record or the answer, https only, once each, at most twelve', () => {
  const leads = searchLeads([{ url: 'https://a.example/one#top', title: 'One' }],
    [{ url: 'https://a.example/one', title: 'Again' }, { url: 'https://b.example/two', title: 'Two' }, { url: 'http://c.example/', title: 'Plain' },
      { url: 'https://user:pw@d.example/', title: 'Login' }, { url: 'https://e.example:8443/', title: 'Port' }, { url: 'nonsense', title: 'Bad' }, null]);
  assert.deepEqual(leads, [{ url: 'https://a.example/one', title: 'One' }, { url: 'https://b.example/two', title: 'Two' }]);
  assert.deepEqual(searchLeads(undefined, 'not a list'), []);
  assert.equal(searchLeads([], Array.from({ length: 20 }, (_, n) => ({ url: 'https://g.example/' + n, title: '' }))).length, 12);
});