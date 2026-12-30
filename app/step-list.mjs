// The guide of this build: the running list of steps, when more get written, and what the AI is told.
import { demand, hash, json } from '../base/contracts.mjs';
import { companionInstructions, gameRecord, linkedSources, playerWords, sourceCitations } from './conversation.mjs';
import { checklistTables, playerProgress, playerSections, refreshTrackerExport, totalsContext, trackerSource } from './checklists.mjs';
import { RUNNING_LOW, relaid, adapt, advance, ahead, applyEdits, emptyList, leftBehind, numbered, samePlace, saveMade, skipped, tick, whyWrite } from './steps.mjs';
import { setupState } from './run-setup.mjs';
import { dropLivePage, findSection, liveKey as key, putLivePage, sections as guideSections } from './workspace.mjs';
import { nearbyState } from './player-state.mjs';
import { missingPictures } from './guide-pictures.mjs';
import { amountIn, deathMarks, diedBetween, heldOf, ownSave, playerPlace } from './where-the-player-is.mjs';

const MINUTE = 60_000;
const SETTLED = 3 * MINUTE;
const AGAIN_AFTER = 3 * MINUTE;
const BACK = 3_000;
const CATCHING_UP = 30_000;
const FINISHED = 30, CUT = 50;
const PICTURES_AGAIN = 6 * 60 * MINUTE;
const OPEN_WHOLE = 20_000;
export const SURROUNDINGS = 'what is around here: current map, nearby, ';
export const LIVE_MARKER = '<<<LIVE>>>';

const SAVE_RULE = '- playerState is the player\'s own save as the tracker reads it now, and the best record of what they have and have done. The app reads the whole save all the time, ticks the steps off from it and tells you what changed. You start with what matters for the next stretch of play: "always" holds every small part whole, "here" the parts about where the player is, "equipped" the names of what they wear or wield, "progress" the counts of every other part ("opened 2/25"). "more" lists every other part of the save with its size and what is in it. A long list comes as {columns, rows}: each row gives one record\'s values in the order of columns. ' +
  'Nothing in "more" is unimportant, it only isn\'t here yet: never guess what it says, and never write as if the save doesn\'t have it. Ask for what you are about to write about before you write it (amounts, recipes and what they still take, gear, levels, records, the names and fields for a proof): reply with only a line <<<READ SAVE>>> followed by one line per part, named "section · part" as "more" names it (or "section · part · deeper part"), or "stillOpen · by list · <list>" or "stillOpen · by area · <area>", and nothing else. The app sends those parts as they are now, keeps them up to date for you from then on, and asks you again. Name everything you need in one request. Of a big list ask only for the columns and rows you need: "section · part [name, held, parts.name] where made = false and held < 5" (columns with a dot reach into a list inside a row; = also takes several values, "name = Rope | Nail"; != < > <= >= work too). A whole big table is nearly always far more than a step needs, and everything you ask for is read again with every later write.';
const SAVE_LINES = ['- stillOpenInSave', '- playerState is'];

export const liveInstructions = companionInstructions.split('\n').flatMap(line => line.startsWith(SAVE_LINES[0]) ? [] : line.startsWith(SAVE_LINES[1]) ? [SAVE_RULE] : [line]).join('\n') + '\n' + [
  '',
  'THE LIVE GUIDE: HOW THE GUIDE IS WRITTEN IN THIS PLAYTHROUGH',
  'This part replaces everything above about how sections and pages are sent, Next page, "Continue the adventure", guideMode and the <<<WALKTHROUGH>>>, <<<KEEP>>>, <<<CONTINUE>>> and <<<REVISE>>> lines. Never write those. How a page looks and what a step says, how its directions are told, its tables, picture and source links follow everything above.',
  '- The guide is one running list of steps that stays a little ahead of the player while they play. The app shows it as guide pages, numbers the steps of a page and puts a line between them, ticks them off from the tracker as they happen and opens them again when the save goes back. You only edit what is still ahead. liveGuide.steps is the list as it is now: the newest finished steps in short, the ones ahead whole. Older finished steps are left out, except where something is still unsure ("passed", or ticked while the save shows it isn\'t done). You rarely need them, since the route goes forward and stillOpen says what is left: to see one, ask for finishedSteps like any part of the save.',
  '- Your whole output is: your reply to the player, only if they wrote a message (otherwise nothing at all), then a line containing only ' + LIVE_MARKER + ', then one JSON object, then the journal line as described above (and before it the run settings, when they changed).',
  '- The JSON object is {"plan": "...", "edits": [...]}. Leave out "plan" when it did not change. "edits" may be empty when the list is right as it is.',
  '- plan: the game plan for the whole run in short Markdown, for you to steer by (the player doesn\'t see it). The app keeps it and gives it back each time, also when this conversation starts over, so the direction has to be in it. First this part of the game: what to get done and in what order, and what has to wait and for what. Then the rest of the run to its end, in the order to play it, one line for each later part: what is to be done there, and what waited for it. Everything stillOpen, stillOpenElsewhere and progress show as left has its place in it, by kind and count, not by name. The order is the one with the least walking back, and a thing is planned for the earliest moment it can be had. Not a walkthrough. Bring it up to date when something in it changes.',
  '- edits, applied in order: {"op":"add","after":<id of a step, or null for before the first one still open>,"steps":[{"text":"...","place":"...","things":["..."]}]}, {"op":"change","id":<id>, with any of "text", "swap", "place", "things", "page"} and {"op":"drop","id":<id>}.',
  '- page: a step that starts a new page also has "page": {"title":"...","area":"...","intro":"..."}. title is the page\'s heading, numbered on from the last one in pagesSoFar and in the same form. area is the part of the game, spelled the way areasSoFar does when it is the same one. intro is the short italic line under the heading: the way the page goes, what sets its challenge (a recommended or battle level) and what it finishes. Not where the player stands now, also not where a rule above asks for that line. A page covers a whole stretch of play up to the next natural break, usually ten steps or more; go on with the newest page until then, and start the very first steps with a new page.',
  '- text: one step in Markdown, the way a step is described above: a first line that opens with the point in bold, then how to get there and what to do, its picture on its own line, its sources, and last its own checkbox line ("- [ ] **Name** collected."). One checkbox for each step. No step number, no heading and no line between steps: the app adds those.',
  '- A step is read later than you write it, often an hour or more, and its words stay as they are when a number in the save moves. So what the player has now decides what you write, but doesn\'t stand in the text: no level (also not of their party, ship or gear), amount, money or total they have at this moment, and not what they wear or carry right now. Say what it takes ("Needs rank 7 or higher", "takes 3 jars"), what to reach ("Get to rank 7 here", without how far off they are), or what to look for ("the strongest lamp you have"). Two kinds of numbers are fine: one that the step itself makes true ("makes 4 of 29 shells here", a score to beat), and how many are left of something they can\'t get again, when that is the warning. Tables say what is needed, without a column for what they have. A step ahead that still says what they have now gets those words swapped for what it takes the next time you write, also when the number is still right. The plan goes by this too: what is to be done and what it takes, while the save says how far they are.',
  '- place: where the step is done, written the way playerAt is, widest first (for example "World / Area / Room"), with the names the tracker uses. When playerState has "places", those are all the places there are. The app compares it with where the player is. In the words of a step, though, name no part of a place smaller than what the player can see named while they walk around (districts, zones, sections, "the north side of the city"): most of those names come from menus, game files or guides, and to the player it is one map. Those stay in place only. In the text, tell the way by what they can see: buildings, landmarks, shops, signs, directions ("head north past the round tower", "the save point under the railway"). A heading or intro goes by the same rule.',
  '- stillOpen is what the tracker lists as not done. When that is a lot, it has what is open where the player is and what the steps ahead are about, and stillOpenElsewhere counts the rest by list and area: ask for the list or the area as described above before the steps go there. Each list is a table: under "areas" the area, under that what there is to know about it, and under that the things, with the columns named in "columns". An empty name means the tracker gives none. Things that are the same in several lists stand there once, in one table for those lists, with an id for each. The id of a thing is the table\'s "id" with its key in place of <key>.',
  '- things: the ids of the things from stillOpen that this step gets. The step is ticked off when the tracker shows all of them done. Give every step that gets something its things. Leave it empty for anything else.',
  '- proof: for a step without things whose result is a number or a yes or no in the save: {"in":"<part of playerState>","name":"<the entry\'s name there>","field":"<its field>","atLeast":<number>}. The app ticks the step off when that number is reached. Give a list of them when the step takes several. true counts as 1, so something owned, equipped, unlocked or won can be a proof as well. Every step the save can show in any way gets its proof: without it the app can\'t tell a step they skipped from one they did. Use it for an item, material or ingredient (how many they hold now plus what the step gives), a record or score, a level, a count. Where the save has more than one, take what lasts: a record, a rank, how often it was done, something unlocked or made, over how many they hold or what they wear now, which drops again when they use it up or swap it, and then a death can\'t tell whether the step was done. Names and fields exactly as the save has them. A step with neither things nor proof (a walk, a fight, a menu) is the player\'s own to tick: the app never guesses.',
  '- save: true, on a step that is only about making a manual save (no things, no proof). Its place is where they save. Where the tracker knows the player\'s own saves the app ticks it when they save there.',
  '- needs: for a step that uses up or depends on something the player has right now (supplies for a fight, ingredients, money to spend): a list in the same form as proof, with the least it takes. In liveGuide.steps "now" in a proof or a need is the number in the save at this moment; don\'t send it back. When a death takes that away the app asks you again. Not for what an earlier step still has to get.',
  '- In liveGuide.steps, done "tracker" is shown by the save and "player" was ticked by them. That is their word, and it stands: never write such a step again or put another in its place, also not when the save shows it lost, not done or not there. They can have done it on another save, or let it go. When it was a mistake the app opens the step itself as soon as a later save shows that. Only a thing that stillOpen still lists although a step they ticked was to get it goes into the next last look described below. "passed" only means that they finished something after it: its box is empty and nobody knows whether it was done. Never take it for done: they may have missed it, or forgotten to tick it. When the save shows it was not done and it still matters, give it a step again where the route passes. When the save can\'t show it and it was something to get or do that can be missed, it goes into the last look described below, also when that place is already behind them and the route comes by again.',
  '- Players do things out of order. A step they skipped that the save shows is not done is moved by the app to the next step ahead at the same place, with the unfinished steps around it. The order is right then, but the words may not be ("on the way", "after this", a total): put those right the next time you write.',
  '- passedOver in a step of liveGuide.steps: they went on and left it open, and the save shows it is not done. Each time you write, whatever the reason, check these steps and change every one whose text doesn\'t say so yet (not one of a set for any order that they are still busy with). Right under its first line comes what happened ("You passed this one over."), also when the step is optional, then in one or two lines what to try when it didn\'t work (the order for something gone or broken above), and what they would miss without it. If nobody knows whether it comes back, say that too. The rest of the step stays. One that counts for nothing, for their goal or for anything later, is dropped without a word.',
  '- Gone for good: the next step says it once, plainly, and first: what it was, and that they can load the older save or let it go, and that before they play on the owner\'s assistant may be able to put it back, if they want it. Then drop its step and never bring it up again.',
  '- How saving works in this game goes into the plan, in one line, so it is looked up only once. At the pace people play, a list of twelve to fifteen steps is about an hour: it has at least one manual save in it.',
  '- A story often holds the player in one stretch for a while: save points, a fast-travel menu, the map and going back are not open yet, and they can\'t wander off. A step that needs one of those, or leads back somewhere, goes after the story step that opens it again, never before; when nobody can say exactly when that is, the step starts with what to wait for ("once you can save again", "when the map opens"). Until then the steps follow the story and take what lies on its way. Never write from a guide or forum that something is not there or can\'t happen where the player is (no enemies here, nothing to farm, free to roam, you can ignore the marker, this can\'t be missed): enemies, open paths and what is allowed change with the story and the time of day. Leave it out, or say what to do when it is so ("if no enemies show up, ...").',
  '- What no longer holds goes from the whole page they are on, also above the next step: a "passed" step that doesn\'t belong there, or that a new step takes the place of, is dropped (else it stands there twice), and a page\'s heading is changed in the step that starts it, also when that one is done: {"op":"change","id":<id>,"page":{"title":"...","area":"...","intro":"..."}}. What is done keeps its words. Steps that what you were asked or told about doesn\'t touch stay as they are.',
  '- Each time you add steps, add at least twelve, a full page, whenever the game has that much left. The story\'s own fights, scenes, walks and saves are steps too, and so is what opens after them. Not knowing yet when a menu or the map opens again is no reason to stop: write the story steps that lead there and go on past them, by the rule above. Fewer only when the game has no more left. Everything stays in an order the player can do it in.',
  '- Order the steps so the player walks as little as possible twice, starting from playerAt. Take everything they can reach on the way past, and go back for something as soon as it opens up.',
  '- The goal is everything, unless their rules say otherwise: before the steps lead out of a place, every thing in stillOpen for that place is either in a step, or in the plan with what it waits for.',
  '- The last look. The save can\'t show everything, and the player forgets things or ticks a box by mistake. So where the steps lead out of a place for a while, or something is about to shut it, the last step there starts with a short list "**Before you leave, check:**" of every pickup and everything else to get there that can be missed and that has neither things nor proof, also when it has its own step or box and whether that is ticked or not: its name, where it is in a few words, and how to see that they have it (it is gone, or the menu that shows it). What can be had only once, or not any more later, comes first and is never left out; what comes back is listed only when they still need it. Not walks, talks, saves, or fights the story doesn\'t go on without. Check this each time you write: when the steps on the list lead out of such a place and that last step has no such list yet, change that step and add it, however little else changes. Once for each place. Nothing of that kind there: no list.',
  '- Change what is ahead as little as needed. When only some words or numbers of a step change, send those: {"op":"change","id":<id>,"swap":[["the old words, exactly as they stand there","the new words"]]}; every place in the step that has them changes, so take enough words to mean only what you mean. Send "text" only when most of the step is new. A step that still fits stays as it is, with its own words: never write it again just to say it differently. What went out of date is corrected, though: each time you write, check the steps ahead against the save as it is now, and where a count, an amount still needed, a level or what the player has or wears no longer matches, swap only those words in it. A number that will have gone up by the time they get there, because earlier steps add to it, is right as it is. When the player did things in another order, drop or move only what that touches.',
  '- When the player says they are stuck, the way out becomes the next steps of the list, ahead of everything else, and steps they can\'t do from there are moved or dropped. Your reply in the chat then says it in a few lines.',
  '- When nothing at all can be found about a whole part of the game, don\'t write it out: it becomes one step. That step says plainly that nobody has written about this part yet, what to do there as far as the save and the game\'s own words tell, and what to come back for: "when you\'re done, go on with ...". Its place is the whole area by its widest name, so wandering around in it changes nothing. The steps after it go on with the rest of the game.',
  '- When everything left is like that, or nothing is left, say so in the last step: what the save still shows as open, and that the guide ends there. Add nothing after it, and answer with empty edits from then on until there is something new to tell.',
  '- Every round of looking things up reads this whole conversation again, so do it in as few rounds as you can: ask for all the searches and pages you can already name in one go, the second site\'s page along with the first, and the parts of the save you need in one request. Look up no less for it.',
  '- Steps that are new to the player need the same research as always, from two sites, above all where things are and how to get there, every step of a full page. A step never stands in for research still to do ("watch for them as you go", "take each one you pass"): search for it in this write, with the other searches. What you already looked up on two sites earlier in this conversation you can use again without looking it up again. Directions with only one site behind them, those in steps you wrote before included, get their second site in this write, unless you already searched for one and there is none.',
].join('\n');

const REASONS = {
  start: 'The list is empty. Write the plan and the first page, from where the player is now. newestPage is the page they have had until now: what is left of it on their way comes first.',
  next: 'The player pressed Next page and is nearly through the list. Add what comes next, from where they are now.',
  low: 'The player is nearly through the list. Add what comes next.',
  elsewhere: 'The player is somewhere no step ahead goes to. Find out first why they are there. A story often takes the player to a place for a scene or one short fight and then brings them back, and comes to the same place again much later: what guides tell about that place can belong to that later visit, or depend on things still to be done.'
    + ' Go by what the save shows: what it marks as cleared there, its story counters, and which parts of the game that have to come first are still open. When it is such a short stop, write nothing for that place, don\'t name what will happen there later, and leave the steps ahead as they are ("edits" empty). Otherwise they went there themselves or the story goes on there: make the list fit from where they are now, a full page of it, without what guides tell about later visits to that place.',
  skipped: 'The player went on and left steps undone: the open ones in liveGuide.steps before the last finished step. The save shows they are not done, and no step ahead goes there again. Put them where the route passes best from where the player is now (drop them where they are and add them there), with the words that no longer fit put right. Leave everything else as it is.',
  asked: 'The player asked for this in the chat. Make the steps ahead do it, as far as their save and their rules allow:\n',
  died: 'The player died or went back to an earlier save, and what they have is not what the steps were written for. Make the steps ahead fit: from where they are now, an order that picks up what they lost on the way without walking back twice, counts and amounts from the save as it is now, and nothing they no longer have taken for granted. Whatever is open again and in no step gets one. What they ticked themselves is not open again: an older save can be loaded on purpose, after winning on another one. What came by chance before can turn out differently this time: give what they still need and how to get it again, not what they had.',
};

const empty = () => ({ plan: '', list: emptyList(), place: '', since: 0, savedAt: null, done: [], marks: {}, diedAt: 0, dead: false, lost: [], unread: false, tried: null, problem: null, dry: false, check: [], agreed: [], rerolled: 0, asked: null });
export const readLive = (db, campaign) => ({ ...empty(), ...db.setting(key(campaign)) });
export const LIVE_OFF = 'guide.live-off.';
export function liveOn(db, campaign) {
  if (db.setting(LIVE_OFF + campaign) === true || db.get('SELECT mode FROM campaigns WHERE id=?', campaign)?.mode !== 'interactive') return false;
  return setupState(db, campaign) !== 'open' && guideSections(db, campaign).length > 0 &&
    (readLive(db, campaign).list.steps.length > 0 || Boolean(playerPlace(playerSections(db, campaign))));
}

const BOX = /^(\s*[-*+] \[)[ xX]\]/gmu;
const plain = value => String(value ?? '').replace(/!?\[([^\]]*)\]\([^)]*\)/gu, '$1').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const boxLabel = line => plain(line.replace(BOX, ''));
const boxesOf = step => { const seen = new Map();
  const names = step.text.split('\n').filter(line => line.search(BOX) === 0).map(boxLabel).map(label => { const n = (seen.get(label) ?? 0) + 1; seen.set(label, n); return { label, name: n > 1 ? label + ' ' + n : label }; });
  return names.length ? names : [{ label: 'done', name: 'done' }]; };
export function pagesOf(list, { got = () => false } = {}) {
  const pages = [];
  for (const step of list.steps) {
    if (step.page || !pages.length) {
      const places = step.place.split('/').map(name => name.trim()).filter(Boolean);
      pages.push({ id: 'live-' + (step.page?.id ?? 0), title: step.page?.title?.trim() || places.at(-1) || 'Next steps', area: String(step.page?.area ?? '').trim() || places[0] || null,
        intro: String(step.page?.intro ?? '').trim().replace(/^\*(?!\*)([\s\S]*?)\*$/u, '$1'), steps: [] });
    }
    pages.at(-1).steps.push(step);
  }
  return pages.map(({ intro, steps, ...page }) => ({ ...page, markdown: '## ' + page.title + '\n' + (intro ? '*' + intro + '*\n' : '') + '\n' + steps.map((step, n) => {
    let body = step.text.replace(/^\d+[.)]\s+/u, '');
    if (body.search(BOX) < 0) body += '\n\n- [ ] Done.';
    const names = boxesOf(step), ticked = line => { const { name } = names.shift(); return step.done && step.done !== 'passed' || (step.boxes ?? []).includes(name) || got(step, line); };
    const [first, ...rest] = body.split('\n').map(line => line.search(BOX) === 0 ? line.replace(BOX, (whole, start) => start + (ticked(line) ? 'x' : ' ') + ']') : line);
    return (n + 1) + '. ' + first + rest.map(line => '\n' + (line.trim() ? '   ' + line : '')).join('');
  }).join('\n\n---\n\n') }));
}

export function pageToDo({ list, rerolled }) {
  let page = null;
  for (const step of list.steps) {
    if (step.page || !page) page = 'live-' + (step.page?.id ?? 0);
    if (!step.done) return { at: rerolled, page };
  }
  return null;
}

export function tracked(db, campaign) {
  checklistTables(db);
  return db.all(`SELECT i.list,i.key,i.name,i.number,i.area,i.detail,l.title,d.done FROM guide_checklist_items i
    JOIN guide_checklists l ON l.id=i.list JOIN campaigns c ON c.game=l.game
    LEFT JOIN guide_checklist_done d ON d.list=i.list AND d.key=i.key AND d.campaign=c.id WHERE c.id=? ORDER BY l.position,i.position`, campaign)
    .map(row => ({ ...row, id: row.list.slice(row.list.indexOf(':') + 1) + '|' + row.key }));
}

export function openThings(rows) {
  const things = new Map(), tables = new Map(), out = {};
  for (const row of rows) {
    const cut = row.id.indexOf('|'), key = row.id.slice(cut + 1), same = json([key, row.name, row.number, row.area, row.detail]);
    if (!things.has(same)) things.set(same, { ...row, key, lists: [] });
    things.get(same).lists.push({ id: row.id.slice(0, cut), title: row.title });
  }
  for (const thing of things.values()) {
    const of = json(thing.lists);
    if (!tables.has(of)) tables.set(of, { lists: thing.lists, things: [] });
    tables.get(of).things.push(thing);
  }
  for (const { lists, things: inside } of tables.values()) {
    const areas = {}, ids = lists.map(list => list.id + '|<key>'), title = lists.map(list => list.title).join(' + '), numbered = inside.some(thing => thing.number !== null);
    for (const { key, name, number, area, detail } of inside) ((areas[area ?? ''] ??= {})[detail ?? ''] ??= []).push(numbered ? [key, name, number] : [key, name]);
    out[title in out ? title + ' (' + lists.map(list => list.id).join(', ') + ')' : title] = { id: ids.length === 1 ? ids[0] : ids, columns: ['key', 'name', ...(numbered ? ['number'] : [])], areas };
  }
  return out;
}

export function openNear(rows, { place = '', wanted = new Set() } = {}) {
  const whole = openThings(rows);
  if (json(whole).length <= OPEN_WHOLE) return { stillOpen: whole };
  const near = [], elsewhere = {};
  for (const row of rows) {
    if (wanted.has(row.id) || place && row.area && samePlace(row.area, place)) { near.push(row); continue; }
    const list = elsewhere[row.title] ??= {}, area = row.area ?? '';
    list[area] = (list[area] ?? 0) + 1;
  }
  return { stillOpen: openThings(near), stillOpenElsewhere: elsewhere };
}
export const openBy = (rows, name) => { const groups = {}; for (const row of rows) (groups[name(row)] ??= []).push(row); return Object.fromEntries(Object.entries(groups).map(([key, inside]) => [key, openThings(inside)])); };

export function splitLive(text) {
  const lines = String(text ?? '').split('\n'), from = lines.findIndex(line => line.trim() === LIVE_MARKER);
  if (from < 0) return { reply: String(text ?? '').trim(), answer: null, problem: 'There was no ' + LIVE_MARKER + ' line.' };
  let to = lines.findIndex((line, n) => n > from && /^<<<[A-Z ]+>>>\s*$/u.test(line.trim()));
  if (to < 0) to = lines.length;
  const reply = [...lines.slice(0, from), ...lines.slice(to)].join('\n').trim(), body = lines.slice(from + 1, to).join('\n');
  try {
    const answer = JSON.parse(body.slice(body.indexOf('{'), body.lastIndexOf('}') + 1));
    return { reply, answer, problem: null };
  } catch (error) { return { reply, answer: null, problem: 'The JSON after ' + LIVE_MARKER + ' could not be read: ' + error.message }; }
}

export function createLiveGuide({ db, write, busy = () => false, findPictures = null, now = Date.now }) {
  const writing = new Map();
  const save = (campaign, change) => { const next = { ...readLive(db, campaign), ...change }; if (db.get('SELECT 1 FROM campaigns WHERE id=?', campaign)) db.set(key(campaign), next); return next; };
  const pictured = new Map();
  const morePictures = async campaign => {
    if (!findPictures || writing.has(campaign) || pictured.has(campaign) && now() - pictured.get(campaign) < PICTURES_AGAIN) return;
    pictured.set(campaign, now());
    const steps = readLive(db, campaign).list.steps.filter(step => missingPictures(step.text));
    const found = new Map();
    for (const step of steps) { const text = await findPictures(step.text).catch(() => step.text); if (text !== step.text) found.set(step.id, { was: step.text, text }); }
    if (!found.size) return;
    if (writing.has(campaign)) { pictured.delete(campaign); return; }
    const { list } = readLive(db, campaign);
    save(campaign, { list: { ...list, steps: list.steps.map(step => found.get(step.id)?.was === step.text ? { ...step, text: found.get(step.id).text } : step) } });
    putPages(campaign);
    console.log('The live guide found pictures for ' + found.size + ' of ' + steps.length + ' steps that had none.');
  };
  const putPages = campaign => {
    const things = new Map(tracked(db, campaign).map(row => [row.id, row]));
    const got = (step, line) => { const names = [...line.matchAll(/\*\*(.+?)\*\*/gu)].map(found => plain(found[1]));
      return step.things.some(id => things.get(id)?.done === 1 && names.includes(plain(things.get(id).name))); };
    const pages = pagesOf(readLive(db, campaign).list, { got }), chapter = db.get('SELECT region FROM campaigns WHERE id=?', campaign).region;
    db.tx(() => {
      for (const { id } of guideSections(db, campaign)) if (id.startsWith('live-') && !pages.some(page => page.id === id)) dropLivePage(db, campaign, id);
      for (const page of pages) putLivePage(db, campaign, { ...page, chapter, citations: sourceCitations(linkedSources(page.markdown)) });
    });
  };
  const boxName = step => { const line = String(step?.text ?? '').split('\n').find(row => row.search(BOX) === 0); return line?.match(/\*\*(.+?)\*\*/u)?.[1] ?? null; };
  const named = (sections, steps) => { const held = heldOf(sections, steps.map(boxName).filter(Boolean)); return step => { const name = boxName(step); return held.has(name) ? { name, count: held.get(name) } : null; }; };
  const namesakesIn = things => {
    const byName = new Map();
    for (const row of things) { const name = plain(row.name); byName.set(name, [...byName.get(name) ?? [], row]); }
    return step => {
      const boxes = String(step?.text ?? '').split('\n').filter(line => line.search(BOX) === 0).join('\n');
      return [...new Set([...boxes.matchAll(/\*\*(.+?)\*\*/gu)].map(found => found[1]))].map(name => ({ name, rows: (byName.get(plain(name)) ?? []).filter(row => row.done !== 1) }))
        .filter(({ rows }) => rows.length && new Set(rows.map(row => row.list)).size === rows.length).map(({ name, rows }) => ({ name, ids: rows.map(row => row.id) }));
    };
  };
  const update = campaign => {
    const live = readLive(db, campaign), things = tracked(db, campaign), done = things.filter(row => row.done === 1).map(row => row.id);
    const place = playerPlace(playerSections(db, campaign)), moved = place !== live.place;
    const since = moved ? now() : live.since, sections = playerSections(db, campaign), marks = deathMarks(sections);
    marks.from = Object.keys(deathMarks({ live: sections?.live })).length ? 'live' : 'save';
    const other = marks.from !== live.marks.from, before = other ? { ...live.marks, playtime: undefined, exp: undefined } : live.marks;
    const met = row => { const amount = amountIn(sections, row); return amount === null ? null : amount >= row.atLeast; };
    const known = new Set(things.map(row => row.id)), still = new Set(done);
    const gone = live.done.filter(id => known.has(id) && !still.has(id)), died = diedBetween(before, marks, gone.length > 0);
    const back = died > 0 || gone.length > 0 || marks.playtime < before.playtime || Boolean(live.marks.over && !marks.over);
    const recent = now() - live.diedAt < CATCHING_UP;
    const held = named(sections, live.list.steps.filter(step => !step.things.length));
    const { list: ticked, reopened } = advance(live.list, still, { met, clock: marks.playtime ?? null, back, saved: marks.from === 'save', held: step => held(step)?.count ?? null, recent });
    const own = ownSave(sections), savedAt = own?.at ?? live.savedAt ?? 0;
    const saved = own && live.savedAt !== null && own.at > live.savedAt ? saveMade(ticked, own.place || place) : ticked;
    const adapted = adapt(saved, { place, settled: now() - since >= SETTLED }), list = numbered(adapted);
    const diedAt = died || marks.over ? now() : live.diedAt;
    const coming = ahead(list), lost = [...new Set([...live.lost, ...gone])].filter(id => known.has(id) && !still.has(id) && !coming.some(step => step.things.includes(id)));
    const dead = (died > 0 || live.dead) && (now() - diedAt < BACK || lost.length > 0 || coming.some(step => step.needs?.some(row => !met(row))));
    const next = { list, place, since, savedAt, marks, diedAt, dead, lost, done, rerolled: adapted !== saved || (back || recent) && reopened.length ? now() : live.rerolled };
    if (moved) console.log('The live guide has the player at ' + (place || 'no place') + ' (before: ' + (live.place || 'no place') + '), playtime ' + (marks.playtime ?? 'unknown') + '.');
    if (moved || list !== live.list || json([done, savedAt, marks, diedAt, dead, lost]) !== json([live.done, live.savedAt, live.marks, live.diedAt, live.dead, live.lost])) save(campaign, next);
    if (list !== live.list || json(done) !== json(live.done)) putPages(campaign);
    return { ...live, ...next };
  };
  const nothingHere = ({ list, place }, campaign) => list.steps.some(step => step.done && samePlace(step.place, place)) && !tracked(db, campaign).some(row => row.done !== 1 && row.area && samePlace(row.area, place));
  const wants = (live, campaign) => live.asked && live.list.steps.length ? 'asked' : whyWrite(live.list, { place: live.place, settled: now() - live.since >= SETTLED, died: live.dead && now() - live.diedAt >= BACK,
    dry: live.dry, nothing: nothingHere(live, campaign) });
  const about = (live, campaign) => { const reason = wants(live, campaign); return json([reason, reason === 'low' || reason === 'skipped' ? null : reason === 'died' ? live.diedAt : reason === 'asked' ? live.asked : live.place, reason === 'skipped' ? skipped(live.list, live.place) : ahead(live.list).map(step => step.id)]); };

  const answered = campaign => { const live = readLive(db, campaign); return { tried: { at: now(), about: live.asked ? null : about(live, campaign) } }; };

  const turn = (profile, campaign) => {
    const at = () => readLive(db, campaign), seen = { diedAt: 0, asked: null, texts: new Map(), sections: null };
    const open = () => tracked(db, campaign).filter(row => row.done !== 1);
    return {
      key: campaign + '.live',
      sections() { const rows = open(), finishedSteps = {}; let on = 'the first page';
        for (const step of readLive(db, campaign).list.steps) { if (step.page) on = step.page.title ?? on; if (step.done) (finishedSteps[on] ??= []).push(step.id + ' (' + step.done + '): ' + step.text.split('\n')[0]); }
        return { ...playerSections(db, campaign), finishedSteps, stillOpen: { 'by list': openBy(rows, row => row.title), 'by area': openBy(rows, row => row.area ?? '(no area)') } }; },
      instructions: liveInstructions,
      talk: () => playerWords(db, campaign),
      state() {
        const live = update(campaign), sections = playerSections(db, campaign), source = trackerSource(db, campaign);
        const now = rows => Array.isArray(rows) ? rows.map(now) : { ...rows, now: amountIn(sections, rows) };
        const whole = ({ held, again, theirs, proof, needs, ...row }) => ({ ...row, ...(proof ? { proof: now(proof) } : {}), ...(needs ? { needs: now(needs) } : {}) });
        const behind = new Set(leftBehind(live.list).map(step => step.id));
        const finished = live.list.steps.filter(step => step.done), old = new Set(finished.slice(0, Math.floor(Math.max(0, finished.length - FINISHED) / CUT) * CUT).map(step => step.id));
        const undone = new Set(open().map(row => row.id)), unsure = step => step.done === 'passed' || step.things.some(id => undone.has(id));
        const wanted = new Set([...live.lost, ...ahead(live.list).flatMap(step => step.things)]);
        seen.diedAt = live.diedAt; seen.asked = live.asked; seen.sections = sections;
        seen.texts = new Map(live.list.steps.map(step => [step.id, step.text]));
        const adventure = db.campaign(profile, campaign), written = guideSections(db, campaign), newest = written.at(-1), totals = totalsContext(db, campaign, { currentArea: live.place });
        return {
          game: gameRecord(db.game(adventure.game)),
          adventure: { name: adventure.name, character: adventure.character ?? null, spoilers: adventure.preferences?.spoilers ?? null },
          playerAt: live.place || 'not known',
          trackerSource: { savedAt: source?.capturedAt ? new Date(source.capturedAt).toISOString() : null, ...(source?.live ? { live: { slot: source.live.slot } } : {}) },
          liveGuide: { plan: live.plan, steps: live.list.steps.filter(step => !old.has(step.id) || unsure(step)).map(step => step.done ? { id: step.id, done: step.done, title: step.text.split('\n')[0], ...(step.page ? { page: step.page } : {}) } : { ...whole(step), ...(behind.has(step.id) ? { passedOver: true } : {}) }), ...(live.check.length ? { aboutYourLastEdits: live.check } : {}) },
          pagesSoFar: written.map(row => row.title), areasSoFar: [...new Set(written.map(row => row.area).filter(Boolean))],
          ...(!live.list.steps.length && newest ? { newestPage: findSection(db, campaign, newest.id).content.markdown ?? newest.title } : {}),
          ...(totals ? { trackerTotals: totals } : {}),
          ...openNear(open(), { place: live.place, wanted }),
          ...(sections ? { playerState: nearbyState(sections, { place: live.place, about: SURROUNDINGS, progress: playerProgress(db, campaign) }) } : {}),
        };
      },
      async finish(text, again, signal) {
        let split = splitLive(text);
        const { reply } = split;
        for (let round = 0; ; round++) {
          let problems = split.problem ? [split.problem] : [];
          if (split.answer) {
            const edits = Array.isArray(split.answer.edits) ? split.answer.edits : [];
            if (findPictures) await Promise.all(edits.flatMap(edit => edit?.op === 'add' ? Array.isArray(edit.steps) ? edit.steps : [] : [edit]).filter(step => typeof step?.text === 'string')
              .map(async step => { step.text = await findPictures(step.text, { signal }).catch(() => step.text); }));
            const current = new Map(at().list.steps.map(step => [step.id, step.text])), kept = [];
            for (const edit of edits) if (edit?.op === 'change' && 'text' in edit && current.has(edit.id) && seen.texts.has(edit.id) && current.get(edit.id) !== seen.texts.get(edit.id)) { delete edit.text; kept.push('The player had step ' + edit.id + ' reworded while you wrote, so your text for it was not used.'); }
            const things = new Map(tracked(db, campaign).map(row => [row.id, row])), sections = playerSections(db, campaign);
            const places = Array.isArray(sections?.places) ? new Set(sections.places.map(plain)) : null;
            const keyed = new Map();
            for (const id of things.keys()) { const key = id.slice(id.indexOf('|') + 1); keyed.set(key, keyed.has(key) ? null : id); }
            for (const step of edits.flatMap(edit => [edit, ...(Array.isArray(edit?.steps) ? edit.steps : [])])) if (Array.isArray(step?.things)) step.things = step.things.map(id => things.has(id) ? id : keyed.get(id) ?? id);
            const held = named(sections, edits.flatMap(edit => [edit, ...(Array.isArray(edit?.steps) ? edit.steps : [])]));
            const applied = applyEdits(at().list, edits, { counts: step => held(step)?.name, namesakes: namesakesIn([...things.values()]), known: id => things.has(id), whereIs: id => { const area = things.get(id)?.area ?? null; return area && places && !places.has(plain(area)) ? null : area; }, amount: row => amountIn(sections, row), before: row => amountIn(seen.sections ?? sections, row), agreed: new Set(at().agreed) });
            problems = applied.problems;
            const agreed = [...new Set([...at().agreed, ...applied.asked])], check = [...(round ? at().check : []), ...applied.later, ...kept];
            seen.texts = new Map(applied.list.steps.map(step => [step.id, step.text]));
            save(campaign, { list: applied.list, ...(relaid(at().list, applied.list) ? { rerolled: now() } : {}), problem: null, agreed, check, ...(applied.list.next > at().list.next ? { dry: false } : {}), ...(at().diedAt === seen.diedAt ? { dead: false, lost: [] } : {}), ...(at().asked === seen.asked ? { asked: null } : {}), ...(typeof split.answer.plan === 'string' && split.answer.plan.trim() ? { plan: split.answer.plan.trim() } : {}) });
            update(campaign);
            putPages(campaign);
          }
          if (!problems.length || round === 1) { if (problems.length) console.warn('The live guide left something open: ' + problems.join(' ')); return { reply, failed: !split.answer && round === 1 }; }
          const second = await again((split.answer ? 'The app made your edits. Check these, and send only the edits that are still needed (none if the step is right as it is):\n- ' : 'Nothing was changed yet. Send it again in the form described:\n- ') + problems.join('\n- ') +
            '\n\nSteps ahead now, with their ids:\n' + json(ahead(at().list).map(step => ({ id: step.id, place: step.place, things: step.things, title: step.text.split('\n')[0] }))) + '\n\nOnly the ' + LIVE_MARKER + ' line and the JSON object, nothing else.');
          split = splitLive(second);
        }
      },
    };
  };

  const start = (profile, campaign, reason) => {
    const controller = new AbortController(), job = { controller }, live = readLive(db, campaign);
    writing.set(campaign, job);
    console.log('The live guide writes, reason: ' + reason + ', player at ' + (live.place || 'no place') + '.');
    save(campaign, { unread: true, tried: { at: now(), about: null } });
    job.promise = write(profile, campaign, { ...turn(profile, campaign), message: 'No message from the player: they are playing. ' + REASONS[reason] + (reason === 'asked' ? live.asked + '\n' : '') }, controller.signal)
      .then(({ failed }) => { save(campaign, { problem: failed ? 'The answer could not be read.' : null, ...(reason === 'low' && !failed && readLive(db, campaign).list.next === live.list.next ? { dry: true } : {}), }); },
        error => { if (!controller.signal.aborted) { save(campaign, { problem: String(error?.message ?? error).slice(0, 2_000) }); console.warn('The live guide could not write. ' + error?.message); } })
      .finally(() => {
        if (writing.get(campaign) === job) writing.delete(campaign);
        if (!controller.signal.aborted) save(campaign, answered(campaign));
      });
  };

  return {
    on: (profile, campaign) => liveOn(db, campaign),
    started: campaign => readLive(db, campaign).list.steps.length > 0,
    turn,
    reading(campaign) { const live = readLive(db, campaign); return { place: live.place, page: pageToDo(live)?.page ?? null }; },
    page(campaign, id) {
      const { list } = readLive(db, campaign);
      let on = null;
      const steps = list.steps.filter((step, n) => { if (step.page || !n) on = 'live-' + (step.page?.id ?? 0); return on === id; });
      return steps.length ? steps : null;
    },
    reword(campaign, change) {
      const before = readLive(db, campaign).list, result = change(before);
      save(campaign, { list: result.list });
      putPages(campaign);
      return { before, ...result };
    },
    request(campaign, words) { const { asked } = readLive(db, campaign); save(campaign, { asked: asked ? asked + '\n' + words : words, tried: null, unread: false }); },
    stop(campaign) { writing.get(campaign)?.controller.abort(); writing.delete(campaign); },
    tick(campaign, { context, label, done, page: shown, at = null }) {
      const { list } = readLive(db, campaign), pages = pagesOf(list), page = pages.find(row => row.id === shown) ?? pages.findLast(row => plain(context).includes(plain(row.title)));
      let on = null;
      const boxes = list.steps.flatMap((step, n) => { if (step.page || !n) on = 'live-' + (step.page?.id ?? 0); return on === page?.id ? boxesOf(step).map(box => ({ ...box, step })) : []; });
      const isDone = ({ step, name }) => Boolean(step.done && step.done !== 'passed') || (step.boxes ?? []).includes(name);
      const same = boxes.map((box, n) => ({ ...box, n })).filter(box => box.label === plain(label));
      const hit = Number.isInteger(at) ? same.sort((a, b) => Math.abs(a.n - at) - Math.abs(b.n - at))[0] : same.find(box => isDone(box) !== done) ?? same[0];
      if (!hit) return;
      const { step, name } = hit, names = boxesOf(step).map(box => box.name), was = Boolean(step.done && step.done !== 'passed');
      if (names.length > 1) {
        const mine = new Set(was ? names : step.boxes ?? []);
        if (done) mine.add(name); else mine.delete(name);
        const all = names.every(box => mine.has(box));
        const next = { ...list, steps: list.steps.map(row => row.id === step.id ? { ...row, boxes: [...mine] } : row) };
        save(campaign, { list: all === was ? next : tick(next, step.id, all) }); putPages(campaign);
      } else if (was !== done) { save(campaign, { list: tick(list, step.id, done) }); putPages(campaign); }
    },
    async look(profile, campaign, { start: begin = true, using = true, stamp = null, idle = 0 } = {}) {
      const adventure = db.campaign(profile, campaign);
      await refreshTrackerExport(db, { game: adventure.game, campaign, profile }).catch(() => false);
      let live = update(campaign);
      morePictures(campaign).catch(error => console.warn('The live guide could not look for pictures again. ' + error?.message));
      if (live.unread && !writing.has(campaign) && now() - idle >= live.tried.at) live = save(campaign, { unread: false });
      const reason = wants(live, campaign);
      const rested = !live.tried || live.tried.about !== about(live, campaign) && (!live.problem || now() - live.tried.at >= AGAIN_AFTER);
      if (using && reason && !live.unread && (begin || reason !== 'start') && rested && !adventure.paused && !writing.has(campaign) && !busy(campaign)) start(profile, campaign, reason);
      const documents = guideSections(db, campaign), current = hash(documents.map(row => [row.id, row.digest]));
      return { state: writing.has(campaign) ? 'writing' : live.problem ? 'failed' : 'offered', live: true, stamp: current, turnTo: pageToDo(readLive(db, campaign)), ...(stamp === current ? {} : { documents }) };
    },
    async next(profile, campaign, signal, newest) {
      const had = guideSections(db, campaign), last = had.some(row => row.id === newest) ? newest : had.at(-1)?.id, job = writing.get(campaign);
      const after = () => { const rows = guideSections(db, campaign); return rows[rows.findIndex(row => row.id === last) + 1] ?? rows.find(row => !had.some(({ id }) => id === row.id)); };
      if (job) await Promise.race([job.promise, new Promise((resolve, reject) => signal?.addEventListener('abort', () => reject(signal.reason), { once: true }))]);
      if (!after()) {
        await refreshTrackerExport(db, { game: db.campaign(profile, campaign).game, campaign, profile }).catch(() => false);
        const live = update(campaign), left = ahead(live.list);
        if (left.length >= RUNNING_LOW && left.some(step => step.things.length || step.proof)) {
          const { id, title, content, chapter } = findSection(db, campaign, pageToDo(live).page);
          return { intent: 'chat', text: '', communication: [{ text: 'You’re not through these steps yet. You go on from **' + title + '**.', kind: 'answer', format: 'markdown', citations: [] }], facts: [], checkpoint: null,
            answerStatus: 'full', routeDocument: { chapter, area: content.area, markdown: content.markdown, citations: content.citations, page: id }, continueReady: true };
        }
        const { failed } = await write(profile, campaign, { ...turn(profile, campaign), message: REASONS[readLive(db, campaign).list.steps.length ? 'next' : 'start'] }, signal);
        demand(!failed, 'guide_page', 'The next page came back in a form I couldn’t read. Press Next page to try again.', 502);
        save(campaign, answered(campaign));
      }
      const { id, content, chapter } = findSection(db, campaign, (after() ?? guideSections(db, campaign).at(-1)).id);
      return { intent: 'chat', text: '', communication: [{ text: content.markdown, kind: 'answer', format: 'markdown', citations: content.citations }], facts: [], checkpoint: null,
        answerStatus: 'full', routeDocument: { chapter, area: content.area, markdown: content.markdown, citations: content.citations, page: id }, continueReady: true };
    },
  };
}
