# Notes for whoever picks this up, AI or not

*An AI wrote most of this page, from what was decided along the way.*

Read this before you change anything. What each file does, one line each: [FILES.md](FILES.md). What each feature does, when and why: [FEATURES.md](FEATURES.md). It says how the app hangs together, what was tried, and what didn't work, so you don't spend a week finding out again. People who only want to use it: [MANUAL.md](MANUAL.md).

## What it is for

A player is in the middle of a game. The app reads their save, shows what they have and miss, and gives them a walkthrough that fits where they are. Two halves:

- **Trackers** (a checklist that fills itself in from the save, one small program per game). They work well.
- **Guides** (an AI writes pages). They work, but they are expensive and not reliable enough. The open questions are in [README.md](README.md).

## Run it

Node 24 or newer, no packages to install. SQLite is Node's own (`node:sqlite`).

| Start | What | Address | Data |
|---|---|---|---|
| `node app/demo.mjs` | Demo: made-up player, pretend AI, never online | `127.0.0.1:18768/companion` | `data/demo` |
| `node app/my-pc.mjs` | The real app on one PC | `127.0.0.1:18767/companion` | `data/my-guides` |
| `node app/own-server.mjs` | On a server, behind Cloudflare Access | set by you | `GGC_PRIVATE_ROOT` |

The `.cmd` files are for double-clicking: the first two, `Connect Claude`, `Connect ChatGPT` (`tools/get-chatgpt-sign-in.mjs`) and `Write a whole guide` (`tools/start-write-ahead.mjs`).

`Pack for a bug report` (`tools/pack-for-a-bug-report.mjs`) makes the zip people send in. Only the kinds of files on its list go in, everything in `data` stays out, and `tests/bug-report.test.mjs` checks that with made-up private files. Add a new kind of file to the app? Put it on that list. `app/what-it-said.mjs` keeps what the app prints in `data/what-the-app-said.txt`. **Got such a zip from somebody? Compare it with the release first and read what's different, don't just run it.** It's code from a stranger.

Tests: `node --test tests/*.test.mjs`. They check that the app works. **They can't tell whether a guide is right.** They passed while guides were wrong. An AI wrote them too, so have a person play with it before you call something done.

Settings for the starters: `GGC_MY_PORT`, `GGC_MY_DATA`, `GGC_PREVIEW_PORT`, `GGC_PREVIEW_DIRECTORY`, `GGC_CLAUDE_PROGRAM` (path to `claude`, when it isn't found by itself), `GGC_OPEN=1` (open the browser).

## How it hangs together

Each layer starts the one under it: `app/server.mjs` → `page/server.mjs` → `base/server.mjs`. The browser talks to one address, `POST /api` with `{"op": "...", ...}`.

| Layer | What lives there |
|---|---|
| `base/` | HTTP, profiles and sessions (`store.mjs`, `schema.mjs`), the work queue and spending limits |
| `page/` | The page itself (`player.html`, `player-ui.js`), the ChatGPT plan, approvals |
| `app/` | Everything you'd want to touch: guides, trackers, the chat, Claude, the library |

The folders were called `phase4`, `phase4b` and `phase4c` once. You still see those words in the database (`phase4c.message` and so on). They stay, or everybody's saved guides would stop working.

### Who is who

- The app has its **own profiles**: a name and a passphrase, checked against a salted hash, then a session cookie. The first profile made is the operator (`admin`).
- **Cloudflare Access was only the door in front.** It checked an email and passed on a signed token; `cloudflare-access.mjs` verifies that and maps it to one of exactly two players. The app's own login came after that. `my-pc.mjs` runs without any of it and only answers `127.0.0.1`.
- **Accounts on one PC** (`openAccounts`, only in `my-pc.mjs`): anybody at that PC can make one, `account-ui.js` is the form. All of them get `admin`, because that is what ties a profile to this PC's games, shared trackers and Claude. Guides stay separate. Nothing syncs: new computer, new account, unless the `data` folder is copied. Don't use `openAccounts` on a server.

### Trackers

A tracker is a folder: `reader.js` and `tracker.json`.

- `reader.js` has `function read(files, tools)` and returns the layout in `tracker-layout.mjs` (`LAYOUT_GUIDE`). The rules are `READER_RULES` in `tracker-runner.mjs`: no imports, no network, no files. It runs in its own process with a sandbox around it.
- `tracker.json`: `title`, `save.folder` (or `folders`) and `save.files`.
- Shared trackers sit in `trackers/<game>/`. `shared-trackers.mjs` copies them into the player's data at each start and fills in `%LOCALAPPDATA%` and the like.
- `tracker-host.mjs` looks every few seconds, reads the newest save and stores the result. `checklists.mjs` and `player-state.mjs` turn that into lists and into what the AI gets to see.
- Match between game and tracker: the title, spelled the same.
- `trackers/spyro/` is the finished example.

`tracker-build.mjs` is the "Build tracker" button. **It's switched off here** (`trackerBuild: false`), and with it the question whether to build one. It ran on ChatGPT, and what came out was too thin. The same models made good trackers in a normal back-and-forth with a person.

### Finding games, and the helper

- `game-devices.mjs` finds installed games on Windows: Steam (its library files), Epic (manifests), GOG, Ubisoft, EA and Battle.net (registry), Xbox app (`XboxGames` folders). Everything else installed comes as `programs`, and `browseFolder` lets the player point at any .exe. Typing a name always works, for any platform.
- `my-pc.mjs` uses that directly through `localGameDevice()`, on Windows only. There's nothing like it for Mac and Linux yet.
- `game-helper.mjs` is the same thing for an app that runs on a server: a local program on the gaming PC (`127.0.0.1:18777`) that lists games, browses folders, watches save folders and sends copies. The browser page passes messages on (`device-relay.mjs`), or the helper sends straight to the server on the home network (`helper-link.mjs`). It checks who's asking by the page's address, `guideOrigin` in `page/pairing-crypto.mjs`, so set that to your own. Its installer isn't in this copy.

### Guides

This branch is the third build. The other two are different code, on the branches `whole-pages` and `step-list`. What each was and cost: [THE-THREE-BUILDS.md](THE-THREE-BUILDS.md).

| Part | Files | Where it's kept |
|---|---|---|
| Writes a whole game ahead | `tools/write-ahead.mjs`, `tools/start-write-ahead.mjs`, `writing-rules.mjs` | `book.json` in `data/…/tracker-programs/<game>/` |
| Reading a finished guide | `written-ahead.mjs` | the same, or a `.json` in `guides/` |
| The pages: middle box fetches the next page, end box opens it | `two-boxes.mjs`, `page-boxes.mjs`, `page-layout.mjs` | `guide.live.<campaign>` in the database |

When there's a finished guide with the next page, no AI is asked, not even for the first page (`begin()` in `two-boxes.mjs`). Otherwise the page gets written on the spot. `shared-guide.test.mjs` plays a finished guide from start to end with no AI, and that's the way to go if you want to work on "a guide without an AI". `sample-guides.mjs` puts the two real samples from `samples/` in the demo.

`step-list.mjs` and `steps.mjs` are what's left of the second build. The pages still use parts of them.

### The AI

- **Claude:** `claude-writer.mjs` starts the Claude Code program (`claude -p`) with its own config folder, so it uses the player's own plan. Web search and page reading are Claude Code's own.
- **ChatGPT:** OpenAI's sign-in kit is noncommercial, so it can't be in an AGPL project. `tools/get-chatgpt-sign-in.mjs` gets one exact version from OpenAI's GitHub into `data/chatgpt-sign-in`, checks the fingerprints and turns the TypeScript into JavaScript. `base/chatgpt-sign-in.mjs` loads it if it's there. Never commit that folder.
  - Kit there: `my-pc.mjs` uses `officialCompanion()`, each player signs in with their own account under Settings. The app tries without ChatGPT first (`tryWithoutChatGpt`), because Claude or a finished guide may not need it.
  - Kit not there: parts of the app still expect a ChatGPT account to exist, so `noChatGpt()` pretends to be one.
  - The model is `SUBSTANTIVE_MODEL` in `base/contracts.mjs`. When OpenAI retires it, change it there.
- **Only tested with GPT and Claude**, and that was at home, before this was cleaned up for GitHub.
- **Never tried since then:** the ChatGPT sign-in with a real account, and the newest writing rules with a real AI. The tests use a pretend AI for both. Try those first if you change anything here.
- **Another AI:** `noChatGpt()` is the place. `infer(input)` gets the instructions and the input and returns `{ model, effort, text }`. `demoProvider()` in `demo.mjs` is a complete small example, including the answers that have to be JSON.

What the AI gets: the state of the save as small as possible, and a list of what else it may ask for. After that only what changed.

The structure of a guide was modeled on [WoW-Pro](https://www.wow-pro.com/) and [Zelda Dungeon](https://www.zeldadungeon.net/): in order, by place, nothing left out. Learn from how they do it, don't copy their text.

### What it must never do

People who write guides do this for a living or for love, and an AI project gets no benefit of the doubt. So this is not about style:

- **Never call the AI an author, an expert or a person**, not in the app, not in a text, not in the code. Say "the AI".
- **Never let a page pretend somebody played the game.** No "I tried", no memories. `writing-rules.mjs` says so, and the fact check in `write-ahead.mjs` looks for it.
- **Never say or hint that this replaces guides or the people who write them.** The texts send people to WoW-Pro and Zelda Dungeon first. Leave that in.
- **Every page names its sources with a link.** A page written ahead without its "sources" line gets sent back (`wrongWith()` in `write-ahead.mjs`). Whoever's work shows up in a sample or tracker gets thanked by name in [THANKS.md](THANKS.md).
- **Call it what it is:** something that goes online, reads what people wrote about a game and puts it together. Not a guide maker. The owner's words: "an internet scraper with a purpose". Never dress it up as more.
- **Facts, never sentences.** Pictures are shown from the site they're on, not copied into the project.
- **Downloading videos is off** until the person says yes (`GGC_LOOK_AT_VIDEOS`), because YouTube's terms don't allow it without permission.

## What was learned

**About guides**

1. The AI can't tell which source is right, and it sounds just as sure when it's wrong. The player only finds out by walking there. Two sites that agree may have copied each other. It also mixes up things its source had right, and fills holes with something that sounds right: two chests 13 seconds apart in a video became "close together", and they were in different rooms. Labels are claims too: chapter names under a video were typed by somebody, so look at the picture. Videos are good for collectibles, but expensive, and they don't always show everything. The game's own files are right about what exists and where, which helps trackers more than guides: they don't say how to get there.
2. Pages were correct about *what* and useless about *how to get there*. Text on the web rarely says which way to turn. Looking at stills from videos fixed that, at a price: 13 million tokens and 593 rounds for one page.
3. Most of the cost is reading the same things again, not writing.
4. Every rule added to fix a bad page made the next pages stiffer. A short description of how it should sound plus one good example did more than a long list of dos and don'ts.
5. Mending makes a page right and long. It needs a pass at the end that only cuts.
6. Two checks by AI passes that didn't write the page found most mistakes. More rounds found almost nothing.
7. Don't put gates between the AI and the player that hold back or rewrite answers. The early versions had them. They blocked good answers and let bad ones through.
8. A box on every step looks good and breaks all the time. Two boxes do the same job.
9. A page that changes while somebody reads it is worse than one that's slightly out of date.

**About trackers**

1. Build against a finished save. In an early save everything reads zero, right or wrong.
2. Look at open-source save editors for the game first.
3. Never write to the player's save. Work on copies.
4. Compare with something from outside: what the game shows on screen, or a second save after two known pickups.
5. Which ones, not just how many. A game's flags are often in another order than its list, and the totals still match.
6. No two things on a list may look the same. "Chest" forty times is useless; "Chest, 40 m east of the Old Mill" isn't.
7. If one part can't be read, leave that part out and say so. Don't drop the rest.
8. Some games keep the progress of the current chapter apart until it ends. Look for a second copy.
9. A save is only as new as the last time the game wrote it. If the player dies and reloads the same save, some games give no sign of it.

## Rules that kept it alive

- Code and tests don't name real games. Tests use invented ones. Real games are only in `trackers/`, `guides/`, `samples/` and the demo.
- No tight limits. When something does hit one, keep what fits and say it out loud.
- Never write into a game's folder.
- Every code file says on its first line what it is. A new file gets one, and a line in `FILES.md`.
- Change the notes in the same go as the code: this file, `FEATURES.md`, `MANUAL.md` (then `node tools/make-manual.mjs`), and `README.md`.

## Releasing

Push a tag (`git tag v0.1.1`, `git push origin v0.1.1`). `.github/workflows/release.yml` makes the Windows zip and the release. The text on it is `.github/release-notes.md`. The other two builds live on their own branches, `whole-pages` and `step-list`, with tags like `whole-pages-v1.0`. Only `v…` tags become the download everybody gets first. The three have a letter, so nobody mixes them up: A is Whole pages, B is Step list, C is Written ahead. The workflow puts it in the title and the name of the zip. Only the newest three stay under Releases. When the new ones are up and work, delete the older releases and keep their tags. A fix that all three need has to go into all three branches.

## License

AGPL-3.0, on purpose: whoever improves it and shares it, or runs it for others, shares the changes too. Don't add code whose license doesn't go with that.

## Where to start

- **A tracker for a new game:** part 6 and 7 of the manual. Doesn't touch the app.
- **Cheaper guides:** `two-boxes.mjs`, function by function, with the comparison in `THE-THREE-BUILDS.md` next to it.
- **Another AI:** `noChatGpt()` in `my-pc.mjs`, and `my-pc.test.mjs` to see a whole page go through.
- **Known mess:** `library-ui.js` is one file of 2,000 lines, and the older layers carry things nothing uses anymore. Nobody will miss them, but check with the tests.
