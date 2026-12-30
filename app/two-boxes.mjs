// The pages with two boxes: when the next page is fetched or written, and what the AI is told.
import { demand, hash, json } from '../base/contracts.mjs';
import { companionInstructions, gameRecord, linkedSources, playerWords, sourceCitations } from './conversation.mjs';
import { closeSetup, setupState } from './run-setup.mjs';
import { playerProgress, playerSections, refreshTrackerExport, totalsContext, trackerSource } from './checklists.mjs';
import { applyEdits, emptyList, numbered } from './steps.mjs';
import { createLiveGuide, liveInstructions, LIVE_MARKER, LIVE_OFF, openBy, openNear, splitLive, SURROUNDINGS, tracked } from './step-list.mjs';
import { missingPictures } from './guide-pictures.mjs';
import { writingRules } from './writing-rules.mjs';
import { pageAfter, reads, EVERYONE } from './written-ahead.mjs';
import { pageRules } from './page-layout.mjs';
import { nearbyState } from './player-state.mjs';
import { bold, checkRow, countTable, drawPage, lacking, loadedNewer, marked, pagesIn, pageWanted, position, namedThings, readTable, redo, setBox, takeOver, takeSteps, untracked, wentBack, withDone, withMiddles, withoutBoxes, withoutDone, writesNext } from './page-boxes.mjs';
import { amountIn, deathMarks, heldIn, playerPlace } from './where-the-player-is.mjs';
import { dropLivePage, findSection, liveKey, putLivePage, sections as guideSections } from './workspace.mjs';

const MINUTE = 60_000;
const CATCH_UP = 8_000;
const FINISHED = 30, CUT = 50;
const PICTURES_AGAIN = 6 * 60 * MINUTE;

const same = start => { const line = liveInstructions.split('\n').find(row => row.startsWith(start)); if (!line) throw Error('The rule is gone: ' + start); return line; };
const shared = liveInstructions.slice(0, liveInstructions.indexOf('\nTHE LIVE GUIDE:')).trimEnd();

export const boxedInstructions = shared + '\n' + [
  '',
  'THE LIVE GUIDE: HOW THE GUIDE IS WRITTEN IN THIS PLAYTHROUGH',
  'This part replaces everything above about how sections and pages are sent, Next page, "Continue the adventure", guideMode, checkboxes, the "Missed on the way" list and the <<<WALKTHROUGH>>>, <<<KEEP>>>, <<<CONTINUE>>> and <<<REVISE>>> lines. Never write those. How a page looks and what a step says, how its directions are told, its pictures and source links follow everything above.',
  '- The guide is a book of pages, and you write one page at a time. Each page has two boxes that the app puts there: one near its middle and one at its end. The player checks a box when they got that far and have everything above it. The middle one is when the app asks you for the next page, so it is ready before they reach it.',
  '- The steps have no checkbox. Never write "- [ ]" or "- [x]" anywhere in a step, also not in a list, whatever is said about boxes above.',
  '- A page stays as you wrote it. The app never moves or rewrites a step, and neither do you, unless the player asked for a change. What changed since (what they missed, what they got early, new gear, another order) goes into the page you write now.',
  '- Your whole output is: your reply to the player, only if they wrote a message (otherwise nothing at all), then a line containing only ' + LIVE_MARKER + ', then one JSON object, then the journal line as described above (and before it the run settings, when they changed).',
  '- The JSON object is {"plan": "...", "page": {"title":"...","area":"...","intro":"...","steps":[{"text":"...","place":"...","gets":[{"name":"...","in":"..."}],"things":[]}]}}. Leave out "plan" when it did not change. Leave out "page" only when there is nothing left to do in the game.',
  same('- plan: the game plan'),
  '- page: title is the page\'s heading, numbered on from the last one in pagesSoFar and in the same form. area is the part of the game, spelled the way areasSoFar does when it is the same one. intro is the short italic line under the heading: the way the page goes, what sets its challenge (a recommended or battle level) and what it finishes. Not where the player stands now, also not where a rule above asks for that line.',
  '- steps: a full page, about an hour of play up to a natural break, whenever the game has that much left. With a stretch to a step that is about eight to fifteen of them, never fewer than six. The story\'s own fights, scenes, walks and saves are steps too, and so is what opens after them. Not knowing yet when a menu or the map opens again is no reason to stop: write the story steps that lead there and go on past them. Everything in an order the player can do it in, and that can be read down in one go: the middle box stands after about half of them.',
  '- text: one step in Markdown, the way HOW A PAGE READS says: its name in bold, its lines, its picture on a line of its own, the total and the sources. No checkbox line, no step number, no heading and no line between steps: the app adds what is needed.',
  '- Where the page starts: the player has checked the middle box of the newest page (the last ones in liveGuide.steps) and is now doing what comes after it. Take it that they will finish that, and go on from its last step.',
  '- A step is read later than you write it, often an hour or more, and its words stay as they are. So what the player has now decides what you write, but doesn\'t stand in the text: no level (also not of their party, ship or gear), amount, money or total they have at this moment, and not what they wear or carry right now. Say what it takes ("Needs rank 7 or higher", "takes 3 jars"), what to reach ("Get to rank 7 here"), or what to look for ("the strongest lamp you have"). Two kinds of numbers are fine: one that the step itself makes true ("makes 4 of 29 shells here", a score to beat), and how many are left of something they can\'t get again, when that is the warning. What they have of a material stands in a table (below), where the app keeps it right.',
  same('- place: where the step is done'),
  same('- stillOpen is what the tracker lists'),
  '- gets: everything the step gives, finishes or wins that the player\'s lists could have (an item, a card, a weapon, an opponent beaten, a quest, a place): [{"name":"Pear","in":"Fruit held"}]. "name" as the game shows it, "in" the title of the list in stillOpen or stillOpenElsewhere it counts for. When one thing counts for several lists, give it once for each. When the player checks a box, the app finds them in the save itself and says what is missing, so you need no ids for them and no READ SAVE. Without it the app can\'t say that something was missed: every step that gives something has it. Only what the step itself gives, not what it is merely about.',
  '- things: the ids from stillOpen, only where a name isn\'t enough to tell which one is meant. Otherwise leave it empty.',
  '- proof: for a step without things whose result is a number or a yes or no in the save: {"in":"<part of playerState>","name":"<the entry\'s name there>","field":"<its field>","atLeast":<number>}. Give a list of them when the step takes several. true counts as 1, so something owned, equipped, unlocked or won can be a proof as well. Use it for an item, a record or score, a level, a count. Where the save has more than one, take what lasts: a record, a rank, how often it was done, something unlocked or made, over how many they hold or what they wear now. Names and fields exactly as the save has them. Without it the app can\'t say that a step was missed.',
  '- table: for what is made, bought, raised or handed in for amounts of something, which people collect while they play: crafting, melding, upgrades, levels to reach, a shopping list. The step that is about it has "table": {"title":"To make","rows":[{"name":"<the item to make>","note":"<a few words, only when needed>","made":<a thing\'s id, or a proof>,"needs":[{"name":"<material>","need":<how many>,"have":{"in":"...","name":"...","field":"..."},"note":"..."}]}]}. You write it once; the app fills in how many the player has from the save and keeps that right all the time, and puts a box at each row for the player. "have" is where playerState keeps it: "in" the part, "name" as it stands there, "field" its number (leave it out when the number stands right behind the name). Give it for every need, also when they have none yet and an inventory doesn\'t list it. Never write what they have in the text or a note.',
  '- A table only when there are amounts to collect for two or more things, or for one thing over more than a page. A single thing to make right there is just a step. Chests, fights, people and places never go in a table. Everything the rows need goes in, also what they have enough of already.',
  '- "have" says where the save counts that material, in the form of a proof without "atLeast", and "made" how the save shows that the item was made. Look both up before you write them (READ SAVE). Leave them out when the save really doesn\'t have it: the app then says "not tracked" there and the player looks for themselves.',
  '- What can\'t be had again is said where it can go wrong. Before you write a table, find out which of its materials exist only a few times in the whole game, or can\'t reasonably be had again: search for it with your other searches ("limited materials", "how many are there", "missable"), lists of that exist for most games. That material gets a "note" with the number and the warning ("Only 24 in the game, exactly enough: make each one once"). When a real search found nothing either way, the note says "Not sure it comes back: keep it." When something is close to the most they can carry, a step says to use some up first, and on what.',
  '- liveGuide.steps has the tables of the newest pages as they are now. In a row, made true or false is what the save shows, and that decides: checked then says nothing. Only where made is null, checked is all there is to know, and it is the player\'s word. A table that isn\'t finished holds up nothing. Take what is left of it along to the page you write now when it still belongs there, as a new table with only the rows still to make; when something else is worth more by now, suggest that instead; when it doesn\'t matter any more, leave it out.',
  '- liveGuide.missing is what the player went past and the save doesn\'t show, with the page and step it was on. Compare lastSaved with checkedAt there: a save older than the check may just not have it yet, so then write nothing that only makes sense when it is missing. When the save is newer, it is really missing: put it in this page where the route passes best, as a step of its own that starts with what happened ("You passed this one over."), then what to try when it didn\'t work, and what they would miss without it. Not reachable any more on this page\'s way: it goes in the plan. One that counts for nothing, for their goal or for anything later, is dropped without a word. Say it once: what a later page already has again is not said a third time.',
  '- What the save can\'t show at all (a walk, a talk, a fight without a mark) you take as done once its box is checked. That is their word.',
  '- Gone for good: a step says it once, plainly, and first: what it was, and that they can load the older save or let it go, and that before they play on the owner\'s assistant may be able to put it back, if they want it. Then never bring it up again.',
  same('- How saving works in this game goes into the plan'),
  same('- A story often holds the player'),
  same('- Order the steps so the player walks'),
  '- The goal is everything, unless their rules say otherwise: before the steps lead out of a place, every thing in stillOpen for that place is either in a step, or in the plan with what it waits for. A page often goes to places the player hasn\'t reached: those are only counted in stillOpenElsewhere, so ask for each of those areas and lists by name before you write. Then, before you send the page, go through what you got entry by entry. A series of quests or missions counts as a place: do all of it that is open by then, or say in the plan why not. What an entry says about how something else opens ("opens when the Warden in quest 5 is beaten") belongs in the step where that can be done.',
  '- Gear first, then save. Where a stop has both, everything to equip, fit or set up comes before the save, in the same step or the one before it, so that loading that save never loses the change.',
  '- The last look. The save can\'t show everything, and the player forgets things. So where the steps lead out of a place for a while, or something is about to shut it, the last step there starts with a short list "**Before you leave, check:**" of every pickup and everything else to get there that can be missed and that has neither things nor proof: its name, where it is in a few words, and how to see that they have it (it is gone, or the menu that shows it). As a plain list, without boxes. What can be had only once comes first and is never left out; what comes back is listed only when they still need it. Not walks, talks, saves, or fights the story doesn\'t go on without. Once for each place. Nothing of that kind there: no list.',
  '- When the player asked for a change (the request says so), send "edits" instead of "page", or along with it: a list of {"op":"add","after":<id of a step>,"steps":[...]}, {"op":"change","id":<id>, with any of "text", "swap", "place", "things", "proof", "gets", "table"} and {"op":"drop","id":<id>}. "swap" is [["the old words, exactly as they stand there","the new words"]] and changes only those. Only steps that are not done yet can change, and only what they asked for: everything else stays word for word. "after": null puts the steps right where the player is now. When they are stuck, the way out goes there, and steps they can\'t do from there are dropped or put after it.',
  same('- When nothing at all can be found'),
  '- When everything left is like that, or nothing is left, say so in the last step: what the save still shows as open, and that the guide ends there. After that, leave out "page" until there is something new to tell.',
  same('- Every round of looking things up'),
  '- Every step needs the same research as always, from two sites, above all where things are and how to get there. A step never stands in for research still to do ("watch for them as you go", "take each one you pass"): search for it in this write, with the other searches. What you already looked up on two sites earlier in this conversation you can use again without looking it up again.',
].join('\n');
export const aheadInstructions = boxedInstructions.replace(pageRules, () => writingRules);

const headline = step => step.raw ? bold(step) : step.text.split('\n')[0];

const REASONS = {
  page: 'The player checked the middle box of the newest page. Write the next page: it goes on where the newest one ends. When there is no plan yet, write that too.',
  asked: 'The player asked for this in the chat. Change the steps that are not done yet so that they do it ("edits"), as far as their save and their rules allow:\n',
};

const empty = () => ({ boxed: true, plan: '', list: emptyList(), checks: {}, clocks: {}, begun: null, liveAt: null, place: '', problem: null, nothing: null, check: [], agreed: [], asked: null, turn: null });
export const TWO_BOXES = 'guide.two-boxes.';
export const readBoxed = (db, campaign) => { const kept = db.setting(liveKey(campaign)); return { ...empty(), ...(kept?.boxed ? kept : {}) }; };
export function boxed(db, campaign) {
  const kept = db.setting(liveKey(campaign)), profile = db.get('SELECT profile FROM campaigns WHERE id=?', campaign)?.profile;
  return kept?.boxed === true || (db.setting(TWO_BOXES + profile) ?? db.setting(TWO_BOXES + EVERYONE)) === true;
}

export function createBoxedGuide({ db, write, busy = () => false, findPictures = null, books = null, now = Date.now }) {
  const writing = new Map(), pictured = new Map(), drawn = new Map();
  const read = campaign => readBoxed(db, campaign);
  const save = (campaign, change) => { const next = { ...read(campaign), ...change }; if (db.get('SELECT 1 FROM campaigns WHERE id=?', campaign)) db.set(liveKey(campaign), next); return next; };
  const seen = campaign => {
    const things = tracked(db, campaign), sections = playerSections(db, campaign), byId = new Map(things.map(row => [row.id, row])), amount = row => amountIn(sections, row), held = row => heldIn(sections, row);
    return { things, byId, sections, amount, held, done: new Set(things.filter(row => row.done === 1).map(row => row.id)), nameOf: id => byId.get(id)?.name ?? '',
      met: row => { const value = amount(row); return value === null ? null : value >= row.atLeast; } };
  };

  const putPages = campaign => {
    const live = read(campaign), known = seen(campaign), wanted = pageWanted(live.list, live.checks, live.nothing), rows = pagesIn(live.list);
    const state = { after: wanted?.after ?? live.nothing, nothing: Boolean(live.nothing), writing: writing.has(campaign), failed: live.asked ? null : live.problem, asked: live.asked && live.problem ? { ...position(live.list, live.checks).next, why: live.problem } : null };
    const pages = rows.map((row, n) => {
      const places = row.steps[0].place.split('/').map(name => name.trim()).filter(Boolean), title = row.page?.title?.trim() || places.at(-1) || 'Next steps';
      return { id: row.id, title, area: String(row.page?.area ?? '').trim() || places[0] || null,
        ...drawPage(row, { title, intro: String(row.page?.intro ?? '').trim().replace(/^\*(?!\*)([\s\S]*?)\*$/u, '$1'), checks: live.checks, hasNext: n + 1 < rows.length, state, count: table => countTable(table, { ...known, amount: known.held }), lacks: step => lacking(step, known) }) };
    }), print = hash(pages);
    if (drawn.get(campaign) === print) return;
    const chapter = db.get('SELECT region FROM campaigns WHERE id=?', campaign)?.region;
    if (chapter === undefined) return;
    db.tx(() => {
      for (const { id } of guideSections(db, campaign)) if (id.startsWith('live-') && !pages.some(page => page.id === id)) dropLivePage(db, campaign, id);
      for (const page of pages) putLivePage(db, campaign, { ...page, chapter, citations: sourceCitations(linkedSources(page.markdown)) });
    });
    drawn.set(campaign, print);
  };
  const clocksOf = sections => { const { live, ...file } = sections ?? {}, clocks = { live: deathMarks({ live }).playtime, save: deathMarks(file).playtime };
    return { clocks: Object.fromEntries(Object.entries(clocks).filter(([, value]) => Number.isFinite(value))), from: Number.isFinite(clocks.live) ? 'live' : 'save' }; };
  const begin = campaign => {
    const kept = db.setting(liveKey(campaign));
    if (!kept?.boxed && kept?.list?.steps?.length) { save(campaign, { list: takeSteps(kept.list), plan: kept.plan ?? '', agreed: kept.agreed ?? [], place: playerPlace(playerSections(db, campaign)) }); return; }
    const newest = guideSections(db, campaign).at(-1);
    if (!newest) return;
    const { title, content } = findSection(db, campaign, newest.id), place = playerPlace(playerSections(db, campaign));
    db.tx(() => { save(campaign, { list: takeOver({ title, markdown: content.markdown ?? title, area: content.area, place }), place, took: newest.id }); dropLivePage(db, campaign, newest.id); });
  };
  const update = campaign => {
    if (!read(campaign).list.steps.length) begin(campaign);
    const live = read(campaign), sections = playerSections(db, campaign), place = playerPlace(sections), { clocks, from } = clocksOf(sections);
    const { checks, off } = wentBack(live.list, live.checks, { was: live.clocks, clocks, from, begun: live.begun });
    const ahead = !off.length && from === 'live' && Number.isFinite(live.liveAt) && loadedNewer(live.clocks.live, clocks.live, now() - live.liveAt) ? position(live.list, checks).next : null;
    const back = redo(off), open = back ?? redo(ahead ? [ahead] : []), liveAt = Number.isFinite(clocks.live) && clocks.live !== live.clocks.live ? now() : live.liveAt;
    const times = Object.values(clocks), begun = live.begun === null ? times.length ? Math.min(...times) : null : Math.min(live.begun, clocks[from] ?? live.begun);
    if (place !== live.place) console.log('The live guide has the player at ' + (place || 'no place') + ' (before: ' + (live.place || 'no place') + '), playtime ' + (clocks[from] ?? 'unknown') + '.');
    if (back) console.log('The live guide went back: ' + from + ' clock ' + live.clocks[from] + ' -> ' + clocks[from] + ', boxes taken off: ' + off.map(row => row.page + ' ' + row.box).join(', ') + '.');
    if (ahead) console.log('A newer save was loaded: live clock ' + live.clocks.live + ' -> ' + clocks.live + ', the guide opens ' + ahead.page + (open.box ? ' at its ' + open.box : '') + '.');
    const next = { checks, place, begun, liveAt, clocks: { ...live.clocks, ...clocks }, ...(open ? { turn: { at: now(), ...open } } : {}) };
    if (json([next.checks, next.place, next.begun, next.clocks]) !== json([live.checks, live.place, live.begun, live.clocks])) save(campaign, next);
    putPages(campaign);
    return read(campaign);
  };
  const onward = (live, page) => { const rows = pagesIn(live.list), next = rows[rows.findIndex(row => row.id === page) + 1]; return next ? { page: next.id, box: next.first.length && live.checks[next.id]?.middle && !live.checks[next.id]?.end ? 'middle' : null } : null; };

  const wants = live => live.asked ? 'asked' : pageWanted(live.list, live.checks, live.nothing) ? 'page' : null;

  const turn = (profile, campaign, reason = wants(read(campaign)) ?? 'asked') => {
    const before = { asked: null, texts: new Map() };
    const open = () => tracked(db, campaign).filter(row => row.done !== 1);
    return {
      key: campaign + '.live',
      sections() {
        const rows = open(), finishedSteps = {}, live = read(campaign), done = withDone(live.list, live.checks);
        let on = 'the first page';
        for (const step of done.steps) { if (step.page) on = step.page.title ?? on; if (step.done) (finishedSteps[on] ??= []).push(step.id + ': ' + headline(step)); }
        return { ...playerSections(db, campaign), finishedSteps, stillOpen: { 'by list': openBy(rows, row => row.title), 'by area': openBy(rows, row => row.area ?? '(no area)') } };
      },
      instructions: reads(db, profile) ? aheadInstructions : boxedInstructions,
      talk: () => playerWords(db, campaign),
      state() {
        const live = update(campaign), known = seen(campaign), source = trackerSource(db, campaign), list = withDone(live.list, live.checks), { boxes, behind, next } = position(live.list, live.checks);
        const finished = list.steps.filter(step => step.done), old = new Set(finished.slice(0, Math.floor(Math.max(0, finished.length - FINISHED) / CUT) * CUT).map(step => step.id)), late = new Set(pagesIn(live.list).slice(-2).flatMap(row => row.steps.map(step => step.id)));
        const numbers = rows => Array.isArray(rows) ? rows.map(numbers) : { ...rows, now: known.amount(rows) };
        const table = step => !step.table ? {} : { table: { title: step.table.title, rows: countTable(step.table, { ...known, amount: known.held }).rows.map(({ mine, seen, made, needs, ...row }) => ({ ...row, made, ...(made === null ? { checked: mine } : {}), needs })) } };
        const saved = source?.capturedAt ? new Date(source.capturedAt).toISOString() : null;
        const missing = boxes.slice(0, behind).flatMap(row => row.steps.map(step => ({ step, names: lacking(step, known), checkedAt: live.checks[row.page]?.[row.box]?.when, page: row.page }))).filter(row => row.names.length)
          .map(({ step, names, checkedAt, page }) => ({ step: step.id, title: bold(step), page: pagesIn(live.list).find(row => row.id === page)?.page?.title ?? '', missing: names, things: step.things, place: step.place, checkedAt: checkedAt ? new Date(checkedAt).toISOString() : null }));
        const coming = new Set([...list.steps.filter(step => !step.done).flatMap(step => step.things), ...missing.flatMap(row => row.things)]);
        before.asked = live.asked; before.texts = new Map(live.list.steps.map(step => [step.id, step.text]));
        const adventure = db.campaign(profile, campaign), written = guideSections(db, campaign), totals = totalsContext(db, campaign, { currentArea: live.place });
        return {
          game: gameRecord(db.game(adventure.game)),
          adventure: { name: adventure.name, character: adventure.character ?? null, spoilers: adventure.preferences?.spoilers ?? null },
          playerAt: live.place || 'not known: go by the steps',
          trackerSource: { savedAt: saved, ...(source?.live ? { live: { slot: source.live.slot } } : {}) },
          liveGuide: { plan: live.plan, steps: list.steps.filter(step => !old.has(step.id)).map(({ done, raw, proof, table: own, ...step }) => done ? { id: step.id, done: true, title: headline({ ...step, raw }), ...(step.page ? { page: step.page } : {}), ...(late.has(step.id) ? table({ table: own }) : {}) }
            : { ...step, ...(proof ? { proof: numbers(proof) } : {}), ...table({ table: own }) }),
            ...(next ? { theyAreAt: { page: pagesIn(live.list).find(row => row.id === next.page)?.page?.title ?? '', step: next.steps[0].id } } : {}),
            ...(missing.length ? { missing, lastSaved: saved } : {}), ...(live.check.length ? { aboutYourLastEdits: live.check } : {}) },
          pagesSoFar: written.map(row => row.title), areasSoFar: [...new Set(written.map(row => row.area).filter(Boolean))],
          ...(totals ? { trackerTotals: totals } : {}),
          ...openNear(open(), { place: live.place, wanted: coming }),
          ...(known.sections ? { playerState: nearbyState(known.sections, { place: live.place, about: SURROUNDINGS, progress: playerProgress(db, campaign) }) } : {}),
        };
      },
      async finish(text, again, signal) {
        let split = splitLive(text), first = null;
        const { reply } = split;
        for (let round = 0; ; round++) {
          let problems = split.problem ? [split.problem] : [];
          if (split.answer) {
            const live = read(campaign), known = seen(campaign), page = split.answer.page, had = new Set(live.list.steps.map(step => step.id)), later = [];
            let edits = Array.isArray(split.answer.edits) ? split.answer.edits.filter(edit => edit && typeof edit === 'object') : [];
            if (reason !== 'asked') edits = edits.filter(edit => {
              const mine = edit.op === 'add' ? edit.after === null || edit.after === undefined || !had.has(edit.after) || edit.after === live.list.steps.at(-1)?.id || first?.has(edit.after) : !had.has(edit.id) || first?.has(edit.id);
              if (!mine) later.push('Step ' + (edit.id ?? edit.after) + ' stays as it is: a page that is there already only changes when the player asks for it.');
              return mine;
            }).map(edit => edit.op === 'add' && (edit.after === null || edit.after === undefined) ? { ...edit, after: live.list.steps.at(-1)?.id ?? null } : edit);
            const fresh = (Array.isArray(page?.steps) ? page.steps : []).filter(step => typeof step?.text === 'string' && step.text.trim());
            if (fresh.length) edits = [...edits, { op: 'add', after: live.list.steps.at(-1)?.id ?? null, steps: [{ ...fresh[0], page: { title: page.title, area: page.area, intro: page.intro, ...(again ? {} : { book: page.id }) } }, ...fresh.slice(1)] }];
            const steps = () => edits.flatMap(edit => edit.op === 'add' ? Array.isArray(edit.steps) ? edit.steps.filter(Boolean) : [] : [edit]);
            if (findPictures) await Promise.all(steps().filter(step => typeof step.text === 'string').map(async step => { step.text = await findPictures(step.text, { signal }).catch(() => step.text); }));
            signal?.throwIfAborted();
            const list = withDone(read(campaign).list, read(campaign).checks), current = new Map(list.steps.map(step => [step.id, step]));
            const keyed = new Map(), full = id => known.byId.has(id) ? id : keyed.get(id) ?? id;
            for (const id of known.byId.keys()) { const key = id.slice(id.indexOf('|') + 1); keyed.set(key, keyed.has(key) ? null : id); }
            const lost = new Set(), auto = new Set(), still = known.things.filter(row => row.done !== 1);
            for (const step of steps()) {
              if (typeof step.text === 'string') step.text = withoutBoxes(step.text);
              if (Array.isArray(step.things)) step.things = step.things.map(full);
              if (Array.isArray(step.gets)) {
                const { names, things, unclear } = namedThings(step.gets, still, step.place ?? current.get(step.id)?.place);
                for (const id of things) if (!step.things?.includes(id)) auto.add(id);
                step.gets = names; step.things = [...new Set([...(Array.isArray(step.things) ? step.things : current.get(step.id)?.things ?? []), ...things])];
                if (unclear.length) later.push('"gets" could be in more than one list, so the app can\'t check it: ' + unclear.join('; ') + '. Next time say which with "in".');
              }
              if (step.table) {
                for (const row of Array.isArray(step.table.rows) ? step.table.rows : []) if (typeof row?.made === 'string') row.made = full(row.made);
                const had = current.get(step.id)?.table, wrote = step.table;
                step.table = readTable(wrote, { old: had, known: id => known.byId.has(id), amount: known.held });
                for (const row of wrote.rows ?? []) for (const need of Array.isArray(row?.needs) ? row.needs : []) if (need?.have && known.held(need.have) === null) lost.add(need.name);
              }
              if (step.op === 'change' && 'text' in step && current.has(step.id) && before.texts.has(step.id) && current.get(step.id).text !== before.texts.get(step.id)) { delete step.text; later.push('The player had step ' + step.id + ' reworded while you wrote, so your text for it was not used.'); }
            }
            if (lost.size) later.push('The save has no number where the table looked for: ' + [...lost].join(', ') + '. The page says they aren\'t tracked. When the save has them under another name or part, use that in the next table.');
            const places = Array.isArray(known.sections?.places) ? new Set(known.sections.places.map(name => String(name).toLowerCase().trim())) : null;
            const applied = applyEdits(list, edits, { known: id => known.byId.has(id), amount: known.amount, before: () => 0, agreed: new Set(live.agreed),
              whereIs: id => { if (auto.has(id)) return null; const area = known.byId.get(id)?.area ?? null; return area && places && !places.has(area.toLowerCase().trim()) ? null : area; } });
            problems = applied.problems;
            const next = numbered(withMiddles(withoutDone(applied.list))), grew = pagesIn(next).length > pagesIn(live.list).length;
            first ??= new Set(next.steps.filter(step => !had.has(step.id)).map(step => step.id));
            before.texts = new Map(next.steps.map(step => [step.id, step.text]));
            const last = pagesIn(live.list).at(-1);
            save(campaign, { list: next, problem: null, agreed: [...new Set([...live.agreed, ...applied.asked])], check: [...(round ? live.check : []), ...applied.later, ...later],
              ...(grew ? { nothing: null } : reason === 'page' && !round && !first.size ? { nothing: last?.id ?? null } : {}),
              ...(live.asked === before.asked ? { asked: null } : {}), ...(typeof split.answer.plan === 'string' && split.answer.plan.trim() ? { plan: split.answer.plan.trim() } : {}) });
            if (grew && last && live.checks[last.id]?.end) save(campaign, { turn: { at: now(), ...onward(read(campaign), last.id) } });
            putPages(campaign);
          }
          if (!problems.length || round === 1 || !again) {
            if (problems.length) console.warn('The live guide left something open: ' + problems.join(' '));
            const unseen = untracked({ steps: read(campaign).list.steps.filter(step => first?.has(step.id)) });
            if (unseen.length) console.log('The live guide can\'t see these in the save (tables): ' + unseen.join(', ') + '.');
            return { reply, failed: !split.answer && round === 1 };
          }
          console.log('The live guide asks its writer once more: ' + problems.join(' '));
          const second = await again((split.answer ? 'The app put your page in. Check these, and send only the "edits" that are still needed (none if the step is right as it is):\n- ' : 'Nothing was changed yet. Send it again in the form described:\n- ') + problems.join('\n- ') +
            (split.answer ? '\n\nThe steps you wrote, with their ids:\n' + json(read(campaign).list.steps.filter(step => first?.has(step.id)).map(step => ({ id: step.id, place: step.place, things: step.things, title: step.text.split('\n')[0] }))) : '') + '\n\nOnly the ' + LIVE_MARKER + ' line and the JSON object, nothing else.');
          split = splitLive(second);
        }
      },
    };
  };

  const fromBook = async (profile, campaign, reason) => reason !== 'page' || !books || !reads(db, profile) ? null :
    pageAfter(await books.of(db.game(db.campaign(profile, campaign).game).identity.title), pagesIn(read(campaign).list).at(-1)?.page?.book);
  const put = (profile, campaign, reason, page, signal) => { console.log('The live guide takes page ' + page.id + ' from the book.'); const own = turn(profile, campaign, reason); own.state(); return own.finish(LIVE_MARKER + '\n' + json({ page: structuredClone(page) }), null, signal); };
  const start = (profile, campaign, reason) => {
    const controller = new AbortController(), job = { controller }, live = read(campaign);
    writing.set(campaign, job);
    console.log('The live guide writes, reason: ' + reason + ', player at ' + (live.place || 'no place') + '.');
    save(campaign, { problem: null });
    putPages(campaign);
    const failed = message => { save(campaign, { problem: message }); console.warn('The live guide could not write. ' + message); };
    const ask = () => write(profile, campaign, { ...turn(profile, campaign, reason), message: 'No message from the player: they are playing. ' + REASONS[reason] + (reason === 'asked' ? live.asked + '\n' : '') }, controller.signal);
    job.promise = fromBook(profile, campaign, reason).then(page => controller.signal.aborted ? {} : page ? put(profile, campaign, reason, page, controller.signal) : ask())
      .then(answer => { if (answer.failed) failed('The answer could not be read.'); }, error => { if (!controller.signal.aborted) failed(String(error?.message ?? error).slice(0, 2_000)); })
      .finally(() => { if (writing.get(campaign) === job) writing.delete(campaign); if (db.get('SELECT 1 FROM campaigns WHERE id=?', campaign)) putPages(campaign); });
  };
  const morePictures = async campaign => {
    if (!findPictures || writing.has(campaign) || pictured.has(campaign) && now() - pictured.get(campaign) < PICTURES_AGAIN) return;
    pictured.set(campaign, now());
    const found = new Map();
    for (const step of read(campaign).list.steps.filter(row => missingPictures(row.text))) { const text = await findPictures(step.text).catch(() => step.text); if (text !== step.text) found.set(step.id, { was: step.text, text }); }
    if (!found.size) return;
    if (writing.has(campaign)) { pictured.delete(campaign); return; }
    const { list } = read(campaign);
    save(campaign, { list: { ...list, steps: list.steps.map(step => found.get(step.id)?.was === step.text ? { ...step, text: found.get(step.id).text } : step) } });
    putPages(campaign);
    console.log('The live guide found pictures for ' + found.size + ' steps that had none.');
  };
  const at = live => { const { next } = position(live.list, live.checks); return next?.page ?? pagesIn(live.list).at(-1)?.id ?? null; };
  const shown = (campaign, id, text) => { const { content, chapter } = findSection(db, campaign, id);
    return { intent: 'chat', text: '', communication: [{ text: text ?? content.markdown, kind: 'answer', format: 'markdown', citations: text ? [] : content.citations }], facts: [], checkpoint: null,
      answerStatus: 'full', routeDocument: { chapter, area: content.area, markdown: content.markdown, citations: content.citations, page: id }, continueReady: false }; };

  return {
    on: (profile, campaign) => db.setting(LIVE_OFF + campaign) !== true && db.get('SELECT mode FROM campaigns WHERE id=?', campaign)?.mode === 'interactive' && setupState(db, campaign) !== 'open' && guideSections(db, campaign).length > 0,
    started: campaign => read(campaign).list.steps.length > 0,
    // A guide with nothing in it yet, for a game somebody wrote ahead: its first page is the first one there, and no AI is asked.
    async begin(profile, campaign) {
      if (!books || !reads(db, profile) || db.get('SELECT mode FROM campaigns WHERE id=?', campaign)?.mode !== 'interactive' || guideSections(db, campaign).length) return null;
      const [first] = await books.of(db.game(db.campaign(profile, campaign).game).identity.title) ?? [];
      if (!first || (await put(profile, campaign, 'page', first)).failed) return null;
      closeSetup(db, campaign);
      putPages(campaign);
      return shown(campaign, at(read(campaign)));
    },
    turn: (profile, campaign) => turn(profile, campaign, 'asked'),
    reading(campaign) { const live = read(campaign); return { place: live.place, page: at(live) }; },
    page(campaign, id) {
      const live = read(campaign), known = seen(campaign), done = new Map(withDone(live.list, live.checks).steps.map(step => [step.id, step.done]));
      return pagesIn(live.list).find(row => row.id === id)?.steps.map(step => ({ ...step, done: done.get(step.id), ...(step.table ? { table: countTable(step.table, { ...known, amount: known.held }) } : {}), ...(done.get(step.id) && lacking(step, known).length ? { notInTheSave: lacking(step, known) } : {}) })) ?? null;
    },
    reword(campaign, change) {
      const live = read(campaign), list = withDone(live.list, live.checks), result = change(list);
      save(campaign, { list: withoutDone(result.list) });
      putPages(campaign);
      return { before: list, ...result };
    },
    request(campaign, words) { const { asked } = read(campaign); save(campaign, { asked: asked ? asked + '\n' + words : words, problem: null }); },
    stop(campaign) { writing.get(campaign)?.controller.abort(); writing.delete(campaign); },
    tick() {},
    async box(profile, campaign, { page, box, step, row, done, retry }) {
      if (retry === true) save(campaign, { problem: null });
      else if (step !== undefined) { const live = read(campaign); save(campaign, { list: checkRow(live.list, step, row, done === true) }); }
      else {
        await refreshTrackerExport(db, { game: db.campaign(profile, campaign).game, campaign, profile }).catch(() => false);
        const live = update(campaign), own = pagesIn(live.list).find(one => one.id === page);
        demand(own && (box === 'end' || box === 'middle' && own.first.length), 'guide_box', 'This page has changed. Try that again.', 409);
        const checks = setBox(live.checks, page, box, done === true ? marked(now(), clocksOf(playerSections(db, campaign)).clocks) : null);
        const next = save(campaign, { checks, problem: null, ...(live.nothing === page && box === writesNext(own) ? { nothing: null } : {}) }), on = done === true && box === 'end' && onward(next, page);
        if (on) save(campaign, { turn: { at: now(), ...on } });
      }
      putPages(campaign);
    },
    async look(profile, campaign, { stamp = null } = {}) {
      const adventure = db.campaign(profile, campaign);
      await refreshTrackerExport(db, { game: adventure.game, campaign, profile }).catch(() => false);
      const live = update(campaign), reason = wants(live);
      morePictures(campaign).catch(error => console.warn('The live guide could not look for pictures again. ' + error?.message));
      const due = !live.problem && (reason === 'asked' || reason === 'page' && now() - pageWanted(live.list, live.checks, live.nothing).since >= CATCH_UP);
      if (due && !adventure.paused && !writing.has(campaign) && !busy(campaign)) start(profile, campaign, reason);
      const documents = guideSections(db, campaign), current = hash(documents.map(row => [row.id, row.digest])), page = at(live);
      return { state: 'none', live: true, boxed: true, writing: writing.has(campaign), stamp: current, turnTo: page ? read(campaign).turn ?? { at: 0, page } : null, ...(stamp === current ? {} : { documents }) };
    },
    async next(profile, campaign) {
      const live = update(campaign), page = at(live), rows = pagesIn(live.list), row = rows.find(one => one.id === page), { title } = findSection(db, campaign, page);
      const waiting = row.id === rows.at(-1).id && live.checks[row.id]?.[writesNext(row)];
      return shown(campaign, page, waiting ? live.nothing ? 'That’s everything there is to do for now.' : 'The next page is being written. It opens when it’s ready and you check the box at the end of **' + title + '**.' : 'You go on from **' + title + '**. ' + (row.id === rows.at(-1).id ? 'The next page gets written when you check the ' + (row.first.length ? 'middle box' : 'box') + ' on it.' : 'The page after it is ready.'));
    },
  };
}

export function createGuides(options) {
  const steps = createLiveGuide(options), boxes = createBoxedGuide(options), of = campaign => boxed(options.db, campaign) ? boxes : steps;
  const by = name => (campaign, ...rest) => of(campaign)[name](campaign, ...rest), byPlayer = name => (profile, campaign, ...rest) => of(campaign)[name](profile, campaign, ...rest);
  return { boxed: campaign => boxed(options.db, campaign), box: (profile, campaign, input) => boxes.box(profile, campaign, input), begin: async (profile, campaign) => boxed(options.db, campaign) ? boxes.begin(profile, campaign) : null, stop(campaign) { steps.stop(campaign); boxes.stop(campaign); },
    ...Object.fromEntries(['started', 'reading', 'page', 'reword', 'request', 'tick'].map(name => [name, by(name)])), ...Object.fromEntries(['on', 'turn', 'look', 'next'].map(name => [name, byPlayer(name)])) };
}
