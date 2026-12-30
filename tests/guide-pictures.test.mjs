import assert from 'node:assert/strict';
import test from 'node:test';
import { bestPicture, missingPictures, pagePictures, pictureFinder, pictureWords } from '../app/guide-pictures.mjs';

const harbor = `<html><body><img src="/up/site-logo.png" alt="Lantern Guides"><img src="/icons/star.svg">
<nav><img src="/up/nav-arrow.png"><img src="/up/nav-arrow.png"><img src="/up/nav-arrow.png"></nav>
<h2>Harbor chests</h2>
<p>Chest #2 sits on the crane's top arm.</p>
<a href="/up/HarborChest2.jpg"><img src="/up/HarborChest2-300x169.jpg" alt="Lanternfall screenshot" width="300" height="169"></a>
<p>Chest #12 is under the pier.</p>
<a href="/up/HarborChest12.jpg"><img src="/up/HarborChest12-300x169.jpg" alt="Lanternfall screenshot" width="300" height="169"></a>
<h3>The Bell Tower</h3><p>Climb the vines on the west wall.</p>
<figure><img data-src="/up/tower-west-wall.jpg" src="data:image/gif;base64,R0lGOD" alt=""><figcaption>Vines on the west wall</figcaption></figure>
<img src="/up/tiny.png" width="16" height="16" alt="Chest 2">
</body></html>`;
const market = `<html><body><h2>Market stalls</h2><p>The lantern seller.</p>
<img srcset="/m/lantern-seller-480.jpg 480w, /m/lantern-seller-1200.jpg 1200w" src="/m/lantern-seller-480.jpg" alt="Lantern seller stall"></body></html>`;

function site(pages, { robots = 'User-agent: *\nAllow: /\n' } = {}) {
  const asked = [];
  const fetcher = async url => {
    const href = String(url);
    asked.push(href);
    if (href.endsWith('/robots.txt')) return new Response(robots, { status: 200, headers: { 'content-type': 'text/plain' } });
    const body = pages[href];
    return body ? new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }) :
      new Response('missing', { status: 404, headers: { 'content-type': 'text/html' } });
  };
  return { asked, find: pictureFinder({ fetcher, publicHost: async host => host.endsWith('.example') }) };
}
const HARBOR = 'https://guides.example/lanternfall/harbor', MARKET = 'https://wiki.example/lanternfall/market';

test('picture words split file names at case and digit changes and drop leading zeros and plurals', () => {
  assert.deepEqual([...pictureWords('HarborChest02-full')], ['harbor', 'chest', '2']);
  assert.deepEqual([...pictureWords('Lucky charms on the crane')], ['lucky', 'charm', 'crane']);
});

test('the pictures a page holds leave out icons, tiny images and site furniture, and prefer the full-size file', () => {
  const pictures = pagePictures(harbor, HARBOR);
  assert.deepEqual(pictures.map(row => row.src), ['https://guides.example/up/HarborChest2.jpg', 'https://guides.example/up/HarborChest12.jpg',
    'https://guides.example/up/tower-west-wall.jpg']);
  assert.equal(pagePictures(market, MARKET)[0].src, 'https://wiki.example/m/lantern-seller-1200.jpg', 'the largest of a srcset');
});

test('a named picture is found by its number among look-alike pictures, and by its heading or caption otherwise', () => {
  const pictures = pagePictures(harbor, HARBOR);
  assert.equal(bestPicture('Chest 2 on the crane', pictures)?.src, 'https://guides.example/up/HarborChest2.jpg');
  assert.equal(bestPicture('Chest 12 under the pier', pictures)?.src, 'https://guides.example/up/HarborChest12.jpg');
  assert.equal(bestPicture('Bell tower west wall vines', pictures)?.src, 'https://guides.example/up/tower-west-wall.jpg');
  assert.equal(bestPicture('Chest 7', pictures), null, 'no chest 7 picture: nothing rather than a wrong one');
  assert.equal(bestPicture('Ferry ticket booth', pictures), null);
});

test('a reply\'s pictures are shown from the guide pages it names, and a missing one becomes a link to its page', async () => {
  const { find, asked } = site({ [HARBOR]: harbor, [MARKET]: market });
  const reply = [
    '## 1.2 — Lantern Harbor', `![Chest 2 on the crane](${HARBOR}) ![Chest 12 under the pier](${HARBOR})`,
    '**Chest 02/14 — Brass key**', `Climb the crane. ([guides.example](${HARBOR}))`,
    `![Ferry ticket booth](${HARBOR})`,
    `![Lantern seller stall](${HARBOR})`, `See also [the market](${MARKET}).`,
    '![Already a file](https://img.example/shot.jpg)'].join('\n');
  const shown = await find(reply);
  assert.match(shown, /!\[Chest 2 on the crane\]\(https:\/\/guides\.example\/up\/HarborChest2\.jpg\) !\[Chest 12 under the pier\]\(https:\/\/guides\.example\/up\/HarborChest12\.jpg\)/u);
  assert.match(shown, new RegExp('\\[Ferry ticket booth \\(picture on this page\\)\\]\\(' + HARBOR.replace(/[./]/gu, '\\$&') + '\\)'));
  assert.match(shown, /!\[Lantern seller stall\]\(https:\/\/wiki\.example\/m\/lantern-seller-1200\.jpg\)/u,
    'not on the page it named, but on another page the reply cites');
  assert.match(shown, /!\[Already a file\]\(https:\/\/img\.example\/shot\.jpg\)/u, 'an image file stays as it is');
  assert.equal(asked.filter(url => url === HARBOR).length, 1, 'each page is read once');
});

test('a page whose robots rules exclude it is not read, and its pictures stay links', async () => {
  const { find, asked } = site({ [HARBOR]: harbor }, { robots: 'User-agent: *\nDisallow: /\n' });
  const shown = await find(`![Chest 2](${HARBOR})`);
  assert.equal(shown, `[Chest 2 (picture on this page)](${HARBOR})`);
  assert.ok(!asked.includes(HARBOR));
});

test('a reply with no pictures to find reads no pages', async () => {
  const { find, asked } = site({});
  const text = 'There are **14** chests. ([guides.example](https://guides.example/x)) ![Shot](https://img.example/a.png)';
  assert.equal(await find(text), text);
  assert.deepEqual(asked, []);
});

test('a number only finds a picture of the same kind of thing, and a general view never gets a numbered one', () => {
  const picture = (name, text) => `<h3>${text}</h3><p>${text}</p><img src="/w/${name}.jpg" alt="Lanternfall" width="900" height="500">`;
  const mixed = pagePictures('<html><body>' + [1, 3, 6, 9].map(n => picture(`Charms_Harbor_${n}`, `Lucky charm ${n}, seen over the ice on the north road`)).join('') +
    [2, 8, 9].map(n => picture(`Chests_Harbor_${n}`, `Chest ${n} lies on the north road`)).join('') + '</body></html>', HARBOR);
  const name = caption => bestPicture(caption, mixed)?.src.split('/').pop() ?? null;
  assert.equal(name('Chest 6 — Silver Ring on the ledge across from the charm viewpoint'), null);
  assert.equal(name('Chest #6 — Silver Ring across the gap from lucky charm #9'), null);
  assert.equal(name('Chest #8 — Silver Ring across the gap from lucky charm #9'), 'Chests_Harbor_8.jpg');
  assert.equal(name('Chest 9 — Brass Key beside a charm'), 'Chests_Harbor_9.jpg');
  assert.equal(name('Harbor lucky charm #9 — painted above a chest'), 'Charms_Harbor_9.jpg');
  assert.equal(name('Lucky charm on the north road (#3 in the album)'), 'Charms_Harbor_3.jpg');
  assert.equal(name('Painted shape on the ice (#9 in the album)'), null, 'either kind could be meant');
  assert.equal(name('North road into the harbor'), null);
  const charms = pagePictures('<html><body>' + [1, 3, 6].map(n => picture(`Harbor_Charm_${n}`, `Lucky charm ${n}`)).join('') + '</body></html>', HARBOR);
  assert.equal(bestPicture('Harbor chest 6 — Silver Ring', charms), null);
  assert.match(bestPicture('Lucky charm 6 — on the mast', charms).src, /Harbor_Charm_6/u);
});

test('a number in every file name belongs to the title, and says nothing about which picture it is', () => {
  const html = '<h1>Shrines</h1>' + [1, 2, 3, 4].map(n => `<p>Shrine ${n} stands by the road.</p><img src="/up/Lantern-Coast-2-Shrines-${n}.jpg" alt="Lantern Coast 2">`).join('') +
    '<img src="/up/Lantern-Coast-2-Shrines.jpg" alt="Lantern Coast 2">';
  const pictures = pagePictures(html, 'https://guides.example/coast/shrines');
  for (const n of [1, 2, 3, 4]) assert.equal(bestPicture('Shrine ' + n, pictures)?.src, `https://guides.example/up/Lantern-Coast-2-Shrines-${n}.jpg`);
  assert.equal(bestPicture('Shrine 5', pictures), null);
});

test('a place with "ad" in its name is no advert', () => {
  const html = '<img src="/up/Chest_3_Scala_Ad_Lumen.jpg" alt="Up the wall"><img src="/up/ad-300x250.jpg" alt=""><img src="/up/Chest_4_Scala_Ad_Lumen.jpg" alt="">';
  assert.deepEqual(pagePictures(html, 'https://guides.example/x').map(row => row.src.split('/').pop()), ['Chest_3_Scala_Ad_Lumen.jpg', 'Chest_4_Scala_Ad_Lumen.jpg']);
});

test('a name with brackets of its own never stands there raw, and a picture missed earlier is found again', async () => {
  const { find } = site({ [HARBOR]: harbor });
  assert.equal(await find(`![Shell [1]](${HARBOR})`), `[Shell 1 (picture on this page)](${HARBOR})`);
  const missed = `Climb up. [Chest 2 on the crane (picture on this page)](${HARBOR}) ([guides.example](${HARBOR}))`;
  assert.equal(missingPictures(missed), true);
  const found = await find(missed);
  assert.equal(found, `Climb up. ![Chest 2 on the crane](https://guides.example/up/HarborChest2.jpg) ([guides.example](${HARBOR}))`);
  assert.equal(missingPictures(found), false);
});

test('a page that moved is followed to its new address, also from the address without www', async () => {
  const moved = async url => {
    const { hostname, pathname, href } = new URL(url);
    if (hostname === 'guides.example') return new Response(null, { status: 301, headers: { location: 'https://www.guides.example' + pathname } });
    if (pathname === '/robots.txt') return new Response('User-agent: *\nAllow: /\n', { status: 200, headers: { 'content-type': 'text/plain' } });
    if (pathname === '/old/pier') return new Response(null, { status: 301, headers: { location: '/new/pier' } });
    return new Response(href.endsWith('/new/pier') ? harbor : 'x', { status: 200, headers: { 'content-type': 'text/html' } });
  };
  const find = pictureFinder({ fetcher: moved, publicHost: async host => host.endsWith('.example') });
  assert.match(await find('![Chest 2 on the crane](https://guides.example/old/pier)'), /HarborChest2\.jpg/u);
});

test('a picture is what the page calls it right above it, whatever its file is named', () => {
  const pictures = pagePictures(`<h2>Photo Mission #3 - Fish-shaped Kites</h2><p><img src="/x/T7YXtBdh8K.jpg"></p>
    <ul><li><strong>Chest #33 &#8211; Ink Boost:</strong> On the roof.<br><a href="/x/spot-1.jpg"><img src="/x/spot-1-300x169.jpg"></a></li>
    <li><strong>Charm #2:</strong> No picture of this one.</li><li><strong>Charm #11:</strong> Behind the shop.<img src="/x/spot-2.jpg"><img src="/x/spot-3.jpg"></li>
    <li><strong>Chest #6 &#8211; Ether:</strong> By the gate.<img src="/x/spot-4.jpg"></li></ul>`, 'https://guides.example/x');
  const name = caption => bestPicture(caption, pictures)?.src.split('/').pop() ?? null;
  assert.equal(name('Fish-shaped Kites'), 'T7YXtBdh8K.jpg');
  assert.equal(name('Chest #33 - Ink Boost'), 'spot-1.jpg');
  assert.equal(name('Charm #11'), 'spot-2.jpg');
  assert.equal(name('Charm #2'), null, 'the page has no picture of it');
  assert.equal(name('Chest #6 - Electrum'), null, 'chest 6 of another list');
});

test('a page that writes the names below its pictures gets them right, also when two pictures share one name', () => {
  const block = (name, n, files) => `<p>Walk on.</p><div class="statue"><a href="/s/${name}">${files.map(file => `<img src="/s/${file}.jpg" alt="${file.length > 3 ? name : ''}">`).join('')}</a>
    <div><strong>Statue #0${n}/80 - ${name}</strong><br>Location - by the road</div></div>`;
  const pick = (html, caption) => bestPicture(caption, pagePictures(html, 'https://guides.example/statues'))?.src.split('/').pop() ?? null;
  const page = files => '<h2>Harbor</h2>' + ['Bramwick', 'Odalric', 'Pellam'].map((name, n) => block(name, n + 1, files(name, n))).join('');
  const said = page(name => [name.toLowerCase() + 'statue01', name.toLowerCase() + 'statue']), silent = page((name, n) => ['x' + n]);
  for (const [n, name] of ['Bramwick', 'Odalric', 'Pellam'].entries()) {
    assert.equal(pick(said, `Statue #${n + 1} - ${name}`), name.toLowerCase() + 'statue01.jpg');
    assert.equal(pick(silent, `Statue #${n + 1} - ${name}`), `x${n}.jpg`, 'file names that say nothing: the name in the picture\'s own block');
  }
});

test('a description copied from the next paragraph, a console\'s number and the title of a list say nothing about a picture', () => {
  const pick = (html, caption) => bestPicture(caption, pagePictures(html, 'https://guides.example/x'))?.src.split('/').pop() ?? null;
  const copied = [['p1', 'You start the level on a large clearing'], ['p2', 'You leave the well by standing above its exit'], ['p3', 'Only the last passage remains to be explored']]
    .map(([file, text]) => `<img src="/x/${file}.jpg" alt="${text} - Fern Hill | Lanternfall Guide"><p>${text}. Then go on to the next part of the level.</p>`).join('') + '<img src="/x/p4.jpg" alt="1 - Fern Hill | Lanternfall Guide">';
  assert.equal(pick(copied, 'Fern Hill - the large clearing at the start'), null);
  assert.equal(pick(copied, 'Fern Hill - leaving the well'), null);
  assert.equal(pick('<img src="/x/cover.jpg" alt="Lanternfall: All Statue Locations Guide, PlayStation 4">', 'Statue #4 - Bramwick'), null);
  const list = '<title>Lanternfall All Skill Points Guide</title><p>Reach the tricky platform.</p><h3>Castle: hidden stump</h3><img src="/x/hidden-stump-skill-point.jpg">';
  assert.equal(pick(list, 'Harbor skill point - Reach the tricky platform'), null);
  assert.equal(pick(list, 'Skill point - Hidden stump'), 'hidden-stump-skill-point.jpg');
});

test('a picture is what the paragraph right before it says, and the step tells two of the same thing apart', () => {
  const part = (text, file) => `<p>${text}</p><p><a href="/w/${file}.jpg"><img src="/w/${file}-300x169.jpg" alt=""></a></p>`;
  const html = '<h2>Escape</h2>' + part('In the tunnel, before turning right, a chest contains <strong>2 Tonics</strong>.', 'Way-1') + part('Past the arcade beside the van is a chest containing <strong>2 Tonics</strong>.', 'Way-2') +
    part('Behind the crates pick up the orb: <strong>HP Up Stone</strong>.', 'Way-3') + part('Down the alley, blocked at the end, a chest has a <strong>Hi-Tonic</strong>.', 'Way-4') +
    part('Beat the shield trooper and two hounds. The short side road past them has a chest, which contains a Hi-Tonic.', 'Way-5') + '<p>On the train a chest has <strong>100 Coins</strong>.</p><p>That is the end.</p>';
  const pictures = pagePictures(html, 'https://guides.example/way'), pick = (caption, step) => bestPicture(caption, pictures, new Set(), step)?.src.split('/').pop() ?? null;
  assert.equal(pick('Chest - 2 Tonics', 'Run down the tunnel. Before turning right, open it.'), 'Way-1.jpg');
  assert.equal(pick('Chest - 2 Tonics', 'By the van in front of the arcade.'), 'Way-2.jpg');
  assert.equal(pick('Chest - 2 Tonics', 'Open it.'), null, 'either could be meant');
  assert.equal(pick('HP Up Stone', ''), 'Way-3.jpg');
  assert.equal(pick('Chest - Hi-Tonic', 'Beat the trooper and his two hounds, then take the side road.'), 'Way-5.jpg', 'the one the page does not write in bold');
  assert.equal(pick('Chest - Hi-Tonic', 'Into the alley, to its blocked end.'), 'Way-4.jpg');
  assert.equal(pick('Chest - 100 Coins', 'On the train.'), null, 'the page has no picture of it');
  const list = pagePictures('<title>Lanternfall: All Skill Points</title>' + ['Reach the high ledge', 'Burn the hidden fern'].map((name, n) => `<div><b>Harbor ${n}:</b></div><p><i><b>${name}</b></i></p><p>How to do it.</p><p><img src="/w/s${n}.jpg" alt="Lanternfall: All Skill Points"></p>`).join(''), 'https://guides.example/list');
  assert.equal(bestPicture('Harbor skill point - Burn the hidden fern', list)?.src, 'https://guides.example/w/s1.jpg');
});

test('a wiki picture is the image, never the wiki page about it', async () => {
  const page = 'https://wiki.example/Bogfin', shown = 'https://wiki.example/images/Bogfin_LF.png';
  const html = '<a href="/File:Bogfin_LF.png"><img src="/images/Bogfin_LF.png" alt="Bogfin LF.png" width="350" height="190"></a>';
  const { find } = site({ [page]: html, 'https://wiki.example/File:Bogfin_LF.png': html });
  assert.equal(await find(`![Bogfin](${page})`), `![Bogfin](${shown})`);
  assert.equal(await find('![Bogfin](https://wiki.example/File:Bogfin_LF.png)'), `![Bogfin](${shown})`, 'one written down wrong earlier');
});

test('a picture whose address ends with how it is served is a picture', async () => {
  const page = 'https://maps.example/harbor', map = 'https://img.maps.example/7/0da475f8.png/show', wiki = 'https://img.wiki.example/a/Lantern_Hall.png/revision/latest?cb=2';
  const { find, asked } = site({ [page]: `<h2>Harbor Run</h2><p><img data-src="${map}" alt="Harbor Run Map" width="440" height="440"></p>`, 'https://wiki.example/Hall': `<img src="${wiki}" alt="" width="400" height="300">` });
  assert.equal(await find(`![Harbor Run Map](${page})`), `![Harbor Run Map](${map})`);
  assert.equal(await find('![Lantern Hall](https://wiki.example/Hall)'), `![Lantern Hall](${wiki})`, 'named by its file, not by the last word of its address');
  const before = asked.length;
  assert.equal(missingPictures(`![Harbor Run Map](${map})`), false);
  assert.equal(await find(`![Harbor Run Map](${map})`), `![Harbor Run Map](${map})`);
  assert.equal(asked.length, before, 'a picture already found is not looked for again');
});
