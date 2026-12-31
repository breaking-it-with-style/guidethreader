# What every file does

One line for each. The same line stands on top of the file itself, so you or your AI know where you are when you open one. How it all hangs together is in [AGENTS.md](AGENTS.md).

Looking for something? Start with the group, then the file.

## Start here

The files that start the app. Everything else hangs under these.

| File | What it does |
|---|---|
| [`app/demo.mjs`](app/demo.mjs) | The demo: a made-up player, made-up games and a pretend AI. Never goes online. |
| [`app/my-pc.mjs`](app/my-pc.mjs) | The real app on somebody's own PC: their account, their games, their trackers, their own AI. |
| [`app/own-server.mjs`](app/own-server.mjs) | The real app on a server behind Cloudflare Access, for exactly two players. This is how it ran at home. |
| [`app/cloudflare-access.mjs`](app/cloudflare-access.mjs) | Checks who Cloudflare let through, for the server. Not used on one PC. |
| [`app/open-page.mjs`](app/open-page.mjs) | Opens the browser when somebody double-clicked a starter, also when the app is running already. |
| [`app/what-it-said.mjs`](app/what-it-said.mjs) | Keeps what the black window says in data/what-the-app-said.txt, so a bug report can show it later. Stays on your PC. |
| [`app/server.mjs`](app/server.mjs) | The heart of the app: puts every part below together and answers what the page asks for. |

## The guide pages

What the player reads. Start with two-boxes.mjs.

| File | What it does |
|---|---|
| [`app/two-boxes.mjs`](app/two-boxes.mjs) | The pages with two boxes: when the next page is fetched or written, and what the AI is told. |
| [`app/page-boxes.mjs`](app/page-boxes.mjs) | Where the two boxes go on a page, what a box says is missing, and which box comes off after a death. No AI in it. |
| [`app/page-layout.mjs`](app/page-layout.mjs) | The rules for how a page looks when it is written while you play. Part of what the AI is told. |
| [`app/written-ahead.mjs`](app/written-ahead.mjs) | Reads a guide that was written ahead (book.json, or a file in guides/) and finds its next page. No AI in it. |
| [`app/writing-rules.mjs`](app/writing-rules.mjs) | The rules for how a guide written ahead reads. Also says that the AI never pretends to have played the game. |
| [`app/step-list.mjs`](app/step-list.mjs) | The guide of the second build, a running list of steps. The pages of today still use parts of it. |
| [`app/steps.mjs`](app/steps.mjs) | The list of steps itself: adding, changing and checking off. No AI in it. |
| [`app/next-page.mjs`](app/next-page.mjs) | Gets the next page ready in the background when somebody is almost through with this one. |
| [`app/where-the-player-is.mjs`](app/where-the-player-is.mjs) | Reads out of a save where the player is, whether they died, and what they carry. |
| [`app/workspace.mjs`](app/workspace.mjs) | Keeps the pages, the place where somebody stopped reading, and what is shown now. |
| [`app/workspace-ui.js`](app/workspace-ui.js) | In the browser: the page you read, its boxes, its tables, and the buttons on it. |
| [`app/guide-ticks.mjs`](app/guide-ticks.mjs) | Remembers which boxes were checked by hand. |
| [`app/guide-pages.mjs`](app/guide-pages.mjs) | Makes the list of pages for the page picker. |

## Pictures, maps, videos and sources

Everything that points at other people's work, and gives them the credit.

| File | What it does |
|---|---|
| [`app/guide-pictures.mjs`](app/guide-pictures.mjs) | Finds the right picture on the page a step links to, and shows it from that site. Nothing is stored. |
| [`app/guide-maps.mjs`](app/guide-maps.mjs) | Gives the AI a map to look at, and shows the game's maps on a page. |
| [`app/video-moments.mjs`](app/video-moments.mjs) | Finds the second in a video at which something is shown, out of the chapters the uploader wrote. |
| [`app/guide-citations.mjs`](app/guide-citations.mjs) | Opens the pages a guide links to and checks that they really talk about that thing. |

## The chat

The Companion.

| File | What it does |
|---|---|
| [`app/page-chat.mjs`](app/page-chat.mjs) | The chat about the page on the screen: fixes a step, explains it, puts it back when asked. |
| [`app/conversation.mjs`](app/conversation.mjs) | What the AI is told and gets to see for every answer: the rules, the save, the run settings, what was said before. |
| [`app/intelligence.mjs`](app/intelligence.mjs) | Takes a message, decides what kind it is, and gets the answer from the right part. |
| [`app/memory.mjs`](app/memory.mjs) | What the guide remembers about a playthrough, and how the player corrects it. |
| [`app/run-setup.mjs`](app/run-setup.mjs) | The questions at the start of a guide, and the rules for this run that come out of them. |

## The AI

How the app talks to one. The app has none of its own.

| File | What it does |
|---|---|
| [`app/claude-writer.mjs`](app/claude-writer.mjs) | Runs Claude Code in the background (headless, "claude -p") with the player's own plan. |
| [`base/chatgpt-sign-in.mjs`](base/chatgpt-sign-in.mjs) | Loads OpenAI's sign-in kit, if somebody got it with Connect ChatGPT. It is not in this project. |
| [`page/official.mjs`](page/official.mjs) | Sends a question to ChatGPT on the player's own plan and reads the answer. |
| [`base/model.mjs`](base/model.mjs) | The older way to ask ChatGPT, used by the bottom layer. |
| [`page/authorization.mjs`](page/authorization.mjs) | Counts and limits what is asked of ChatGPT, and stops when the plan says no. |
| [`page/player-authorization.mjs`](page/player-authorization.mjs) | The same for each player: their own sign-in, their own limit, their own yes. |
| [`page/chatgpt-app.mjs`](page/chatgpt-app.mjs) | The name this app shows when it asks OpenAI to sign somebody in. |
| [`page/chatgpt-transfer.mjs`](page/chatgpt-transfer.mjs) | Moves a ChatGPT sign-in from the PC to the player's own server, encrypted. |
| [`app/chatgpt-on-a-server.mjs`](app/chatgpt-on-a-server.mjs) | The other half of that: the server takes the sign-in and keeps it locked. |
| [`page/pairing-crypto.mjs`](page/pairing-crypto.mjs) | The encryption for that move, and the web address of your own server. |
| [`page/credential-sealing.mjs`](page/credential-sealing.mjs) | Keeps sign-ins encrypted on the disk. |
| [`page/provider-evidence.mjs`](page/provider-evidence.mjs) | Marks which answers came from the real AI and which from a pretend one. |

## Trackers

Reading saves. This is the part that works best.

| File | What it does |
|---|---|
| [`app/tracker-host.mjs`](app/tracker-host.mjs) | Watches the save folders, runs the tracker when a save changed, and keeps the result. |
| [`app/tracker-runner.mjs`](app/tracker-runner.mjs) | Runs one tracker in a process of its own, and says what a tracker may and may not do. |
| [`app/tracker-sandbox.mjs`](app/tracker-sandbox.mjs) | The locked room a tracker runs in: no network, no files, only the save it was handed. |
| [`app/tracker-layout.mjs`](app/tracker-layout.mjs) | What a tracker has to give back, explained and checked. |
| [`app/shared-trackers.mjs`](app/shared-trackers.mjs) | Puts the trackers from trackers/ into the app at every start. |
| [`app/tracker-programs.mjs`](app/tracker-programs.mjs) | Runs trackers made as a program of their own, for games that need more than one small file. |
| [`app/save-files.mjs`](app/save-files.mjs) | Finds the newest save and reads a copy of it. Never writes. |
| [`app/live-observer.mjs`](app/live-observer.mjs) | Reads a few values from a running game, for trackers that ask for it. Only reads. Not for online games. |
| [`app/tracker-ui.js`](app/tracker-ui.js) | In the browser: the tracker page. |
| [`app/tracker-build.mjs`](app/tracker-build.mjs) | The Build tracker button. Turned off here, what it made was too thin. |
| [`app/tracker-bridge.mjs`](app/tracker-bridge.mjs) | Older try at the same button. Starts OpenAI's Codex for it. Not used here. |
| [`app/tracker-worker.mjs`](app/tracker-worker.mjs) | The worker of that older try. |
| [`app/tracker-samples.mjs`](app/tracker-samples.mjs) | Reads the sample saves for that older try. |
| [`app/sample-save.mjs`](app/sample-save.mjs) | Looks for a finished save to test a new tracker with. Belongs to the Build tracker button. |

## Checklists

Lists of everything there is to get.

| File | What it does |
|---|---|
| [`app/checklists.mjs`](app/checklists.mjs) | Turns what a tracker reads into lists, keeps them, and counts. |
| [`app/checklist-readers.mjs`](app/checklist-readers.mjs) | Adds up the totals from what a tracker gives back. |
| [`app/checklist-api.mjs`](app/checklist-api.mjs) | What the page can ask of the checklists. |
| [`app/checklist-research.mjs`](app/checklist-research.mjs) | Compares a list with what guides on the web say is there. |
| [`app/checklist-ui.js`](app/checklist-ui.js) | In the browser: the checklists. |
| [`app/player-state.mjs`](app/player-state.mjs) | Makes a big save small, so the AI only gets what matters for where the player is. |

## Games, saves and the helper

Finding what is installed, and getting saves to a server.

| File | What it does |
|---|---|
| [`app/game-devices.mjs`](app/game-devices.mjs) | Finds installed games on Windows: Steam, Epic, GOG, Ubisoft, EA, Battle.net, Xbox, and anything else. |
| [`app/tracker-local.mjs`](app/tracker-local.mjs) | Reads the library files of Steam and Epic for that. |
| [`app/game-identification.mjs`](app/game-identification.mjs) | Finds out which game it is, and gets its name and picture from Steam. |
| [`app/game-helper.mjs`](app/game-helper.mjs) | The helper: runs on the gaming PC and sends copies of saves to the app on a server. One PC doesn't need it. |
| [`app/helper-link.mjs`](app/helper-link.mjs) | The door on the server where the helper knocks on the home network. |
| [`app/device-relay.mjs`](app/device-relay.mjs) | Passes messages between the page and the helper when they can't talk directly. |
| [`app/remote-devices.mjs`](app/remote-devices.mjs) | What the server knows about each PC with a helper: its games, its saves, its trackers. |
| [`app/visitor-saves.mjs`](app/visitor-saves.mjs) | Gives a guest's save its own guide when somebody plays on another person's PC. |
| [`app/device-ui.js`](app/device-ui.js) | In the browser: talks to the helper. |
| [`app/folder-picker-ui.js`](app/folder-picker-ui.js) | In the browser: the window where you pick a folder or a program. |

## Adventures

A game you added, with its guide.

| File | What it does |
|---|---|
| [`app/library.mjs`](app/library.mjs) | Adding a game, its guide, its settings, and everything the Library asks for. |
| [`app/runs.mjs`](app/runs.mjs) | Playing the same game more than once, and which save belongs to which run. |
| [`app/restart-and-delete.mjs`](app/restart-and-delete.mjs) | Start over and Delete guide, without losing the tracker. |
| [`app/library-ui.js`](app/library-ui.js) | In the browser: most of the app. One big file of 2,000 lines, sorry. |
| [`app/library.html`](app/library.html) | The app's page: all its screens, and the Help page. |
| [`app/library.css`](app/library.css) | How the app looks. |
| [`app/home-ui.js`](app/home-ui.js) | In the browser: Home and the row of games. |
| [`app/add-game-ui.js`](app/add-game-ui.js) | In the browser: the questions when you add a game. |
| [`app/account-ui.js`](app/account-ui.js) | In the browser: signing in and making an account on your own PC. |
| [`app/restart-and-delete-ui.js`](app/restart-and-delete-ui.js) | In the browser: rename, start over, another run, delete. |
| [`app/presentation-ui.js`](app/presentation-ui.js) | In the browser: movement, sounds and colors. |
| [`app/calibration.mjs`](app/calibration.mjs) | Lets the player pick how the route should go and how much detail they want. |
| [`app/calibration-ui.js`](app/calibration-ui.js) | In the browser: that window. |

## Files you give it

Notes, spreadsheets, PDFs and saves dropped into the chat.

| File | What it does |
|---|---|
| [`app/attachments.mjs`](app/attachments.mjs) | Takes a file and keeps it with the adventure. |
| [`app/attachment-reader.py`](app/attachment-reader.py) | Reads Word, Excel, PDF and other files. The only Python the app itself uses. |
| [`app/attachment-analysis.mjs`](app/attachment-analysis.mjs) | Has the AI go through a file in parts and pull out what matters. |
| [`app/attachment-reconcile.mjs`](app/attachment-reconcile.mjs) | Sorts out old and new versions of the same instruction in a file. |
| [`app/attachment-ui.js`](app/attachment-ui.js) | In the browser: adding and looking at files. |

## Older ways to write a guide

From before the pages of today. Still behind Complete walkthrough and Game reference.

| File | What it does |
|---|---|
| [`app/guide-generation.mjs`](app/guide-generation.mjs) | Writes one chapter in steps: look things up, write, check. |
| [`app/whole-guide.mjs`](app/whole-guide.mjs) | Does that for every chapter, one after the other. This is Complete walkthrough, not Written ahead. |
| [`app/library-research.mjs`](app/library-research.mjs) | Looks through wikis for a game. |
| [`app/companion-research.mjs`](app/companion-research.mjs) | Looks up one question for the chat. |
| [`app/research.mjs`](app/research.mjs) | Opens web pages for all of them. Keeps to robots.txt and never touches private addresses. |
| [`app/publication.mjs`](app/publication.mjs) | Checks a written part against its sources before it is shown. |
| [`app/review-provenance.mjs`](app/review-provenance.mjs) | Notes which AI checked a part, or whether it was only a pretend one. |
| [`app/next-guide.mjs`](app/next-guide.mjs) | Knows when "continue" means the next part, and which one that is. |
| [`app/guide-editions.mjs`](app/guide-editions.mjs) | Ready-made guides that came with the app. There are none in here now. |

## Made up for tests and the demo

No real games in these.

| File | What it does |
|---|---|
| [`app/sample-guides.mjs`](app/sample-guides.mjs) | Puts the two sample guides into the demo. |
| [`app/checkpoint-demo.mjs`](app/checkpoint-demo.mjs) | The made-up game of the demo and its tasks. |
| [`app/example-guide.mjs`](app/example-guide.mjs) | A made-up guide for the tests. |
| [`app/example-study.mjs`](app/example-study.mjs) | Made-up research for the tests. |
| [`app/example-questions.mjs`](app/example-questions.mjs) | Made-up questions with planted mistakes, to see whether the checks find them. |

## Page/: the layer under the app

The page itself, signing in, and the first version of the chat.

| File | What it does |
|---|---|
| [`page/server.mjs`](page/server.mjs) | Answers the browser for this layer, and checks who is asking. |
| [`page/player.html`](page/player.html) | The frame of the page that the app fills. |
| [`page/player-ui.js`](page/player-ui.js) | In the browser: signing in, sending messages, connecting ChatGPT, and drawing text. |
| [`page/companion.mjs`](page/companion.mjs) | The first version of the chat. The app builds on it. |
| [`page/discovery.mjs`](page/discovery.mjs) | A small test of looking things up, with public recipe data. Early days, hardly used. |

## Base/: the bottom layer

Accounts, the database, limits.

| File | What it does |
|---|---|
| [`base/server.mjs`](base/server.mjs) | The web server: sessions, addresses, and who gets in. |
| [`base/store.mjs`](base/store.mjs) | Everything that reads and writes the database. |
| [`base/schema.mjs`](base/schema.mjs) | The tables of the database, and how older ones are brought up to date. |
| [`base/contracts.mjs`](base/contracts.mjs) | Words and small checks everything uses, and the name of the ChatGPT model. |
| [`base/work.mjs`](base/work.mjs) | The line of things waiting for an AI, and what it is told in the older parts. |
| [`base/planner.mjs`](base/planner.mjs) | Works out what a player can do now from what a game's tasks need. No AI in it. |
| [`base/availability.mjs`](base/availability.mjs) | When something can be had, and when it is gone for good. |
| [`base/checkpoint.mjs`](base/checkpoint.mjs) | What to do before the next checkpoint: shopping, upgrades, gear. |
| [`base/checkpoint-policy.mjs`](base/checkpoint-policy.mjs) | Where the player wants to stop: at a level, a task, a story point or an area. |
| [`base/customizations.mjs`](base/customizations.mjs) | The instructions a player gives their guide, with all older versions. |
| [`base/research.mjs`](base/research.mjs) | Keeps facts together with where they came from. |
| [`base/seed.mjs`](base/seed.mjs) | Puts the made-up game into an empty database. |
| [`base/example-game.json`](base/example-game.json) | That made-up game. |
| [`base/ground-rules.json`](base/ground-rules.json) | The rules the older parts give the AI, one by one. |
| [`base/ground-rules.md`](base/ground-rules.md) | The same rules in short. |
| [`base/windows.mjs`](base/windows.mjs) | Asks Windows to lock a sign-in or to open the browser. |
| [`base/windows.ps1`](base/windows.ps1) | The small PowerShell script that does it. |
| [`base/index.html`](base/index.html) | The very first page of this layer. You only see it in tests. |
| [`base/ui.js`](base/ui.js) | What runs on that page. |
| [`base/style.css`](base/style.css) | How that page looks. |

## Tools/: things you run by hand

| File | What it does |
|---|---|
| [`tools/start-write-ahead.mjs`](tools/start-write-ahead.mjs) | Write a whole guide: asks for the game, shows the price, starts. |
| [`tools/write-ahead.mjs`](tools/write-ahead.mjs) | Has an AI write a guide ahead: plan, look, write, check, fix, cut. All its instructions are in here. |
| [`tools/get-chatgpt-sign-in.mjs`](tools/get-chatgpt-sign-in.mjs) | Connect ChatGPT: gets the sign-in kit from OpenAI and checks that it is the right one. |
| [`tools/try-tracker.mjs`](tools/try-tracker.mjs) | Runs a tracker you made on a save and prints what is missing. |
| [`tools/pack-for-a-bug-report.mjs`](tools/pack-for-a-bug-report.mjs) | Pack for a bug report: makes a small zip of the app and what it said, without your account, your saves or your AI sign-in. |
| [`tools/make-manual.mjs`](tools/make-manual.mjs) | Turns MANUAL.md into manual.html. |
| [`tools/make-windows-download.ps1`](tools/make-windows-download.ps1) | Makes the zip people download. |

## Everything else

| Folder | What's in it |
|---|---|
| `tests/` | What checks that nothing broke. Each is named after the part it checks. |
| `trackers/` | One folder per game |
| `guides/` | Finished guides, one file per game |
| `samples/` | The sample pages in the demo |
| `pictures/` | The pictures in these texts |
| `data/` | Yours: accounts, guides, saves. Shows up when you start the app, and never goes on GitHub. |
