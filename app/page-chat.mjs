// The chat about the page on the screen: fixes a step, explains it, puts it back when asked.
import { json } from '../base/contracts.mjs';
import { cleanLinks, followTurn, gameRecord, linkedSources, sourceCitations } from './conversation.mjs';
import { applyEdits } from './steps.mjs';
import { correctionsOf, saveCorrections } from './run-setup.mjs';
import { findMoments } from './video-moments.mjs';
import { findSection, putLivePage, sections as guideSections } from './workspace.mjs';

export const FIX_MARKER = '<<<FIX>>>';
const RECENT = 3;
const CHANGES = 200, TOLD = 8;
const changesKey = campaign => 'guide.chat-changes.' + campaign;

export const pageChatInstructions = [
  'You are the companion in the chat next to a video game guide. The player is reading one page of the guide while they play and tells you what is wrong with it, or what they don\'t understand. You fix that page. Another writer makes the guide itself; you never write new pages or a new route.',
  'You get the page as it is now with its steps numbered the way the player sees them, the corrections they made before, your latest changes, and the last few messages. That is all there is: don\'t ask for more and don\'t mention what you can\'t see.',
  '',
  'YOUR REPLY',
  '- Short and plain, usually one or two sentences: what you changed, or the answer. Never repeat the new text of a step, the player sees it on the page. No greeting, no offers.',
  '- "I don\'t understand step 4" means the step is written badly: explain it in the chat in a few words and put the clearer wording in the step.',
  '- Change only what they mean, and keep everything else in a step as it is: its pictures, links, counts and, when it has one, its checkbox line ("- [ ] **Name** collected."), whose name only changes when they ask for that. Never give a step a checkbox line it doesn\'t have.',
  '- Someone or something isn\'t there, or is broken: say what to do in this order: load the save from before it when little was played since, then the fix that is known, then go on without it. Only when it counts and none of that helps: "ask the owner\'s assistant", who may be able to put it right in the save (never in an online game). When nobody knows whether it comes back, say so.',
  '- Never tell them to sell, drop or use up something unless a source confirms that it is safe to lose or can be had again. Not known: keep it.',
  '- They can\'t find something: say where it is in plainer words. videoMoments, when it is there, has times at which videos show things that sound like it: give the one that is really this thing, as [Video 12:34](its link, exactly as given), and put it at the end of that step too. When none fits, say nothing about videos.',
  '- What you say about the game has to be right. When the page doesn\'t settle it, look it up first, in as few searches as you can. What you can\'t confirm, say so. Keep to their spoiler setting.',
  '',
  'CHANGES',
  'When something has to change, end with a line containing only ' + FIX_MARKER + ' and after it one JSON object with only the parts you need:',
  '- "edits": a list. {"step":4,"find":"exact words from that step","replace":"new words"} changes those words in step 4. Without "step" the app changes them on this whole page and on every page already written after it, which is right for a name or a term. {"step":4,"text":"..."} gives step 4 a whole new text (no step number); use it only when most of the step changes. {"step":4,"drop":true} takes out a step they don\'t want; add a "remember" when it should not come back. On a page without numbered steps leave "step" out.',
  '- "undo": when they want something back the way it was: the numbers from yourLatestChanges. The app puts the old text back word for word, so never write it out or rewrite it yourself.',
  '- "title", "intro": the page\'s heading, or the line under it.',
  '- "remember": a list of short rules, when what they say should hold for every page from now on ("say starter, not appetizer"). Write it so a writer who never saw this chat understands it. Not for a one-time fix.',
  '- "forget": numbers of corrections from the list that no longer hold.',
  '- "route": when the steps themselves are wrong for where they are or what they want (another order, something missing, a place they can\'t get to, they are stuck): what they need, in one or two sentences, for the guide writer, who knows their save. Say in your reply that the steps ahead are being changed. Don\'t do it yourself with "edits".',
  '- A "table" in a step is kept by the app: it counts what they have, and "seen": false or a "have" of null means their save doesn\'t show that. You can\'t change a table here: when one is wrong, use "route". "notInTheSave" is what their last save doesn\'t show of a step they went past; the page says so in a box. When they say they do have it, believe them: {"step":4,"got":["the name, as notInTheSave has it"]} takes it out of there, and "remember" that they have it although the save doesn\'t show it.',
  '- "next": true, when they want to go on (the next page, "continue", "what now"). The app then opens the page they go on from, and has it written when it isn\'t there yet. Say nothing about not being able to.',
  '- Nothing to change: no ' + FIX_MARKER + ' line at all. Never say something is changed when it isn\'t in there.',
  '',
  'THE APP ITSELF',
  'A box that ticks wrongly, a wrong count from the save, how something looks or moves: that is the app\'s code, and no page edit fixes it. Say so in one sentence, then write a prompt they can paste to Claude, who works on the app, after a line "For Claude:": what happens, on which page and step, and what they want instead.',
].join('\n');

export function splitFix(text) {
  const lines = String(text ?? '').split('\n'), from = lines.findIndex(line => line.trim() === FIX_MARKER);
  if (from < 0) return { reply: String(text ?? '').trim(), fix: null, problem: null };
  const reply = lines.slice(0, from).join('\n').trim(), body = lines.slice(from + 1).join('\n');
  try { return { reply, fix: JSON.parse(body.slice(body.indexOf('{'), body.lastIndexOf('}') + 1)), problem: null }; }
  catch (error) { return { reply, fix: null, problem: 'The JSON after ' + FIX_MARKER + ' could not be read: ' + error.message }; }
}

const BOX = /^\s*[-*+] \[[ xX]\]/u;
const swap = (text, find, replace) => String(text ?? '').split(find).join(replace);
function swapWord(text, find, replace) {
  const capital = word => word.slice(0, 1).toUpperCase() + word.slice(1), edge = /[\p{L}\p{N}]/u;
  const safe = word => (edge.test(word.at(0)) ? '(?<![\\p{L}\\p{N}])' : '') + word.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&') + (edge.test(word.at(-1)) ? '(?![\\p{L}\\p{N}])' : '');
  const forms = new Map([[find, replace], ...(capital(find) === find ? [] : [[capital(find), capital(replace)]])]);
  return String(text ?? '').split(/(\]\([^)\s]*\))/u).map((part, n) => n % 2 ? part : [...forms].reduce((now, [from, to]) => now.replace(new RegExp(safe(from), 'gu'), () => to), part)).join('');
}
export function fixSteps(list, ids, fix) {
  const problems = [], from = list.steps.findIndex(step => step.id === ids[0]);
  let steps = [...list.steps];
  for (const edit of Array.isArray(fix.edits) ? fix.edits : []) {
    const whole = typeof edit?.text === 'string' && edit.text.trim(), words = typeof edit?.find === 'string' && edit.find && typeof edit.replace === 'string';
    if (edit?.step === undefined || edit.step === null) {
      if (!words) { problems.push('An edit had no "step", or no "find" and "replace".'); continue; }
      const inPage = page => page && { ...page, title: swapWord(page.title, edit.find, edit.replace), intro: swapWord(page.intro, edit.find, edit.replace) };
      const next = steps.map((step, n) => n < from ? step : { ...step, text: swapWord(step.text, edit.find, edit.replace), ...(step.page ? { page: inPage(step.page) } : {}) });
      if (json(next) === json(steps)) problems.push('"' + edit.find + '" is nowhere on this page or after it.');
      steps = next;
      continue;
    }
    const at = steps.findIndex(step => step.id === ids[edit.step - 1]);
    if (at < 0) { problems.push('There is no step ' + edit.step + ' on this page.'); continue; }
    if (edit.drop === true) {
      if (steps[at].done && steps[at].done !== 'passed') problems.push('Step ' + edit.step + ' is done already, so it stays.');
      else steps = applyEdits({ ...list, steps }, [{ op: 'drop', id: steps[at].id }]).list.steps;
      continue;
    }
    if (edit.got !== undefined) {
      steps[at] = { ...steps[at], got: [...new Set([...(steps[at].got ?? []), ...[].concat(edit.got).filter(name => typeof name === 'string' && name.trim()).map(name => name.trim())])] };
      continue;
    }
    if (whole) {
      const boxes = steps[at].text.split('\n').filter(line => BOX.test(line));
      const text = edit.text.trim().replace(/^\d+[.)]\s+/u, '');
      steps[at] = { ...steps[at], text: text.split('\n').some(line => BOX.test(line)) || !boxes.length ? text : text + '\n\n' + boxes.join('\n') };
    } else if (words && steps[at].text.includes(edit.find)) steps[at] = { ...steps[at], text: swap(steps[at].text, edit.find, edit.replace) };
    else problems.push(words ? 'Step ' + edit.step + ' doesn\'t have the words "' + edit.find + '".' : 'The edit for step ' + edit.step + ' had neither "find" and "replace" nor "text".');
  }
  const heading = Object.fromEntries(['title', 'intro'].filter(name => typeof fix[name] === 'string' && fix[name].trim()).map(name => [name, fix[name].trim()]));
  const first = steps.findIndex(step => ids.includes(step.id));
  if (Object.keys(heading).length && first >= 0) steps[first] = { ...steps[first], page: { ...steps[first].page, id: steps[first].page?.id ?? 0, ...heading } };
  return { list: { ...list, steps }, problems };
}

export function changedSteps(before, after) {
  const now = new Map(after.steps.map(step => [step.id, step]));
  return before.steps.map((step, n) => ({ step, after: before.steps[n - 1]?.id ?? null })).filter(({ step }) => !now.has(step.id) || now.get(step.id).text !== step.text || json(now.get(step.id).page ?? null) !== json(step.page ?? null));
}
export function undoSteps(list, changed) {
  const steps = [...list.steps];
  for (const { step, after } of changed) {
    const at = steps.findIndex(row => row.id === step.id);
    if (at < 0) { steps.splice(steps.findIndex(row => row.id === after) + 1, 0, step); continue; }
    const { page, ...rest } = steps[at];
    steps[at] = { ...rest, text: step.text, ...(step.page ? { page: step.page } : {}) };
  }
  const headed = new Set();
  return { ...list, steps: steps.map(step => { if (!step.page || !headed.has(step.page.id)) { if (step.page) headed.add(step.page.id); return step; } const { page, ...rest } = step; return rest; }) };
}

function fixText(markdown, title, fix) {
  const problems = [];
  let text = markdown;
  for (const edit of Array.isArray(fix.edits) ? fix.edits : []) {
    if (typeof edit?.find === 'string' && edit.find && typeof edit.replace === 'string' && text.includes(edit.find)) text = swap(text, edit.find, edit.replace);
    else problems.push(typeof edit?.find === 'string' ? 'The page doesn\'t have the words "' + edit.find + '".' : 'This page has no numbered steps: give "find" and "replace".');
  }
  if (typeof fix.title === 'string' && fix.title.trim()) { text = swap(text, title, fix.title.trim()); title = fix.title.trim(); }
  return { text, title, problems };
}

const recentChat = (db, campaign) => db.all(`SELECT role,body FROM history WHERE campaign=? AND kind='phase4c.page-chat' ORDER BY id DESC LIMIT ?`, campaign, RECENT * 2).reverse();

export async function pageChat(companion, profile, campaign, payload, { signal, active = () => {}, activate = active } = {}) {
  const { db } = companion, started = performance.now(), message = String(payload.message ?? '').trim();
  const adventure = db.campaign(profile, campaign), claude = companion.claude?.ready(profile) ? companion.claude : null, gate = companion.gate.forPlayer(profile);
  if (!claude) await gate.verify(profile);
  const written = guideSections(db, campaign), at = companion.live.reading(campaign);
  const id = [payload.page, at.page].find(wanted => written.some(row => row.id === wanted)) ?? written.at(-1).id, shown = findSection(db, campaign, id);
  const callIds = [], follow = followTurn(payload.workId, { profile, campaign, message });
  const pageNow = () => {
    const steps = companion.live.page(campaign, id);
    return steps ? { title: shown.title, intro: steps[0].page?.intro ?? '', steps: steps.map(({ text, place, done, table, notInTheSave }, n) => ({ step: n + 1, ...(done && done !== 'passed' ? { done: true } : {}), place, text, ...(table ? { table } : {}), ...(notInTheSave ? { notInTheSave } : {}) })) }
      : { title: findSection(db, campaign, id).title, text: findSection(db, campaign, id).content.markdown };
  };
  const ids = companion.live.page(campaign, id)?.map(step => step.id) ?? null;
  const corrections = correctionsOf(db, campaign), recent = recentChat(db, campaign);
  let changes = db.setting(changesKey(campaign)) ?? [];
  const told = changes.slice(0, TOLD);
  const context = () => 'Application data:\n' + json({ game: gameRecord(db.game(adventure.game)), character: adventure.character ?? null, spoilers: adventure.preferences?.spoilers ?? null, playerAt: at.place || 'not known', page: pageNow(),
    yourLatestChanges: told.map((row, n) => ({ number: n + 1, theySaid: row.said, changed: row.steps ? row.steps.map(({ step }) => ids?.includes(step.id) ? 'step ' + (ids.indexOf(step.id) + 1) : 'a step elsewhere') : 'the page ' + row.page.title })),
    ...(filmed.length ? { videoMoments: filmed } : {}),
    correctionsSoFar: corrections.map((rule, n) => (n + 1) + '. ' + rule) });
  const videos = await companion.videos?.of(gameRecord(db.game(adventure.game)).title).catch(() => null) ?? null;
  const meant = () => { const steps = companion.live.page(campaign, id) ?? []; return [message, ...[...message.matchAll(/\bstep\s*#?(\d+)/giu)].map(([, n]) => steps[n - 1]?.text.match(/\*\*(.+?)\*\*/u)?.[1]).filter(Boolean)]; };
  const filmed = videos ? meant().flatMap(name => findMoments(videos, name)) : [];
  const talk = recent.map(row => ({ role: row.role === 'player' ? 'user' : 'assistant', content: row.body }));
  let outcome = 'published', model = null, searched = [], goOn = false;
  const ask = async extra => {
    const input = [...talk, { role: 'developer', content: context() }, { role: 'user', content: message }, ...extra];
    follow.restart();
    const onCall = call => callIds.push(call);
    const answer = claude && await claude.once(profile, campaign, { instructions: pageChatInstructions, input }, { stage: 'page-chat', signal, onText: follow.text, onCall });
    if (answer) return answer;
    if (claude) await gate.verify(profile);
    return gate.send(profile, { instructions: pageChatInstructions, input, jsonSchema: null, webSearch: true, effort: 'medium', onDelta: follow.text }, activate, signal, { stage: 'page-chat', background: false, onCall });
  };
  active();
  try {
    let response = await ask([]), { reply, fix, problem } = splitFix(response.text), problems = [];
    for (let round = 0; ; round++) {
      signal?.throwIfAborted();
      active();
      model = response;
      searched.push(...(response.searchSources ?? []));
      problems = problem ? [problem] : [];
      if (fix) {
        const undo = round ? [] : [...new Set([].concat(fix.undo ?? []).map(Number))].map(n => told[n - 1] ?? n);
        for (const row of undo) {
          if (typeof row === 'number') { problems.push('There is no change ' + row + ' to undo.'); continue; }
          if (row.steps) companion.live.reword(campaign, list => ({ list: undoSteps(list, row.steps) }));
          else putLivePage(db, campaign, row.page);
          changes = changes.filter(other => other !== row);
        }
        if (ids) {
          const result = companion.live.reword(campaign, list => fixSteps(list, ids, fix)), changed = changedSteps(result.before, result.list);
          problems.push(...result.problems);
          if (changed.length) changes = [{ said: message, steps: changed }, ...changes];
        } else if (fix.edits?.length || fix.title) {
          const shown = findSection(db, campaign, id), before = { id, title: shown.title, chapter: shown.chapter, area: shown.content.area, markdown: shown.content.markdown, citations: shown.content.citations };
          const fixed = fixText(shown.content.markdown, shown.title, fix);
          problems.push(...fixed.problems);
          if (putLivePage(db, campaign, { ...before, title: fixed.title, markdown: fixed.text, citations: sourceCitations(linkedSources(fixed.text)) })) changes = [{ said: message, page: before }, ...changes];
        }
        db.set(changesKey(campaign), changes.slice(0, CHANGES));
        if (!round) {
          goOn = fix.next === true;
          const remember = [].concat(fix.remember ?? []).filter(rule => typeof rule === 'string' && rule.trim()).map(rule => rule.trim()), forget = new Set([].concat(fix.forget ?? []).map(Number));
          if (remember.length || forget.size) saveCorrections(db, campaign, [...corrections.filter((_, n) => !forget.has(n + 1)), ...remember]);
          if (typeof fix.route === 'string' && fix.route.trim()) companion.live.request(campaign, fix.route.trim());
        }
      }
      if (!problems.length || round === 1) break;
      const before = reply;
      response = await ask([{ role: 'assistant', content: response.text }, { role: 'developer', content: 'The page above is how it is now. What fitted is made; this did not fit:\n- ' + problems.join('\n- ') + '\n\nSend only the edits that are still needed after a ' + FIX_MARKER + ' line, nothing else.' }]);
      ({ fix, problem } = splitFix(response.text));
      reply = before;
    }
    if (problems.length) { console.warn('The page chat left something open: ' + problems.join(' ')); reply += '\n\n(Part of this didn’t make it onto the page. Tell me again and I’ll try it another way.)'; }
    const text = cleanLinks(reply) || 'Done, it’s on the page.', citations = sourceCitations(searched.length ? searched : linkedSources(text));
    const route = goOn && await companion.live.next(profile, campaign, signal, payload.newest);
    const view = { ...(route || { intent: 'page-chat', text: '', communication: [{ text, kind: 'answer', format: 'markdown', citations }], facts: [], checkpoint: null, answerStatus: 'full' }),
      model: model.model, effort: model.effort, transport: model.transport, publishedCallIds: callIds, elapsedMs: Math.round(performance.now() - started) };
    companion.save(campaign, message, view);
    follow.result(view);
    return view;
  } catch (error) {
    outcome = signal?.aborted ? 'cancelled' : 'withheld';
    throw error;
  } finally {
    follow.end();
    companion.gate.markPublication?.(profile, callIds, outcome, outcome === 'published' ? null : 'conversation_failed');
  }
}
