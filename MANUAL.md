# Game Guide Creator: the manual

For people who just want it to work. No coding, no server, nothing to sign up for.

![How it works](pictures/how-it-works.svg)

## 1. What this thing is

You play a game. The game writes a save file. This app reads that file and shows you what you're missing and where it is. It can also show a walkthrough next to that, one page at a time.

It comes with one finished tracker (Spyro Reignited Trilogy) and three sample guides, so there's something to look at right away.

> [!IMPORTANT]
> **Guides need an AI, and there's none in here.** Without one the app reads your save if there's a tracker for your game, and that's it. No new guides, no chat. You bring your own, see part 8.

A **tracker** is a checklist that checks itself off, by reading your save. A **guide** is the walkthrough the AI writes. Those two words are all over this manual, the rest is explained in part 11.

### The three parts

| Part | What it does | Do you need it? |
|---|---|---|
| **The app** | The pages, the boxes, your account, and the trackers that read your saves. Runs on your PC. | Yes, that's this |
| **An AI** | Writes new guide pages and answers questions. The app can't write a word by itself. | Yes, for anything but the demo and the finished trackers. You bring your own, see part 8. |
| **Cloudflare** | Locked the front door when I had it online at home | No. Only if you put it on the internet, see part 9. |

> [!TIP]
> You don't need a server. The code says "server" everywhere, but that's just a small program running on your own PC. Your browser is the window you see it through.

## 2. Get it running

### Windows, the easy way

1. Get `Game-Guide-Creator-Windows.zip` from [the download page](https://github.com/breaking-it-with-style/game-guide-creator/releases/latest).
2. Right-click it, **Extract All**. Don't run it from inside the zip.
3. Open the folder. There are three things to double-click:

| File | What it does |
|---|---|
| **Open the demo** | Made-up player, sample guides, nothing to set up. Start here. |
| **Start** | Your own app. Your account, your games, your saves. |
| **Connect Claude** | Signs in your own Claude account, so the app can write guides and answer you. Without it, it can't. Only skip it if you just want the Spyro tracker. |

A black window opens, and a few seconds later your browser. In the demo, click **Open preview**. In **Start**, you create an account first: make up a name and a password.

> [!WARNING]
> **Accounts are only on your PC.** There's no website behind them and nothing to sign up for. New computer, new account. Nobody can reset your password either, so write it down.

More than one person on the same PC? Everybody clicks **Create an account** and gets their own guides. The trackers read the saves on that PC, so people who share one Windows login see the same save.

Windows might say it doesn't know this program. That's because it isn't signed, signing costs money. Everything in the folder is plain text you can read, except the pictures and `node.exe`, which is [Node](https://nodejs.org), the thing that runs it.

**To stop it,** close the black window.

**To get rid of it,** delete the folder. It doesn't install anything. Your accounts and guides are in the `data` folder in there, so keep that one if you want them. Moving to a new computer? Close the app and copy `data` into the new folder. Your account comes along.

**Got friends who want it?** Send them the same zip. Everybody runs their own on their own PC, with their own saves. The app finds the saves on whatever PC it's on.

### Windows, Mac or Linux, from the code

1. Install [Node](https://nodejs.org), version 24 or newer.
2. On GitHub, click the green **Code** button, then **Download ZIP**. Unzip it.
3. On Windows you can double-click the same three files now. Anywhere else, open a terminal in that folder and run one of these:
   ```
   node phase4c/preview.mjs
   node phase4c/my-pc.mjs
   ```
   The first one is the demo, the second one is your own app.
4. It tells you the address to open in your browser.

I play on Windows. GitHub opens the demo, the app and the Spyro tracker on a Mac and on Linux every time something changes, and that works. Nobody has really used it on a Mac yet though.

## 3. Look around

![The library](pictures/library.jpg)

Click **Library** at the top, pick a game on the left, then click **Guide**.

| Button | What's there |
|---|---|
| **Home** | Where you are and what's next |
| **Library** | All your games |
| **Guide** | The walkthrough |
| **Tracker** | The lists of what you have and what you don't |
| **Settings** | Colors, sounds, the look of it |

### Try this first

1. Library, **Version 2 · Two boxes (Spyro)**, then **Guide**.
2. Scroll down to the box that says **I'm here and got everything above** and check it.
3. It looks at the save and tells you that you didn't.

![It checks your save when you check the box](pictures/two-boxes.jpg)

### Pretend to play

Leave the app open. Open a second terminal in the same folder and run this (if you took the zip, type `.\node` instead of `node`, here and everywhere below):

```
node trackers/spyro/play.mjs
```

The made-up player just picked up a few things. Go to **Tracker** and watch the numbers go up. Run it as often as you like. `node trackers/spyro/play.mjs --again` starts over.

![The tracker](pictures/tracker.jpg)

### Add your own games

This is in **Start**, not in the demo. Click **Library**, then **Add a game**.

1. **Is it in the list?** On Windows it looks through Steam, Epic Games, GOG, Ubisoft Connect, EA app, Battle.net and the Xbox app. Click yours.
2. **Not in there?** Open **Game not listed at all? Pick its program**. Choose it from what's installed on your PC, or find its .exe yourself. That's for indie games, emulators and anything you just unzipped.
3. **Not on this PC?** Type the name. Works for any game on any platform, consoles too.

On Mac and Linux it can't look for games yet, so type the name there.

A tracker needs a save file on your PC. A console game can have a guide, but nothing can read its save.

## 4. The three guides

There are three samples because I built this three times. Same app, very different price.

| | What it's like | What it cost me |
|---|---|---|
| **1. Step list** (Kingdom Hearts III) | A box on every step | About $1.50 an hour |
| **2. Two boxes** (Spyro) | Two boxes on a page, checks your save | About $0.60 to $1.75 a page |
| **3. The book** (Crisis Core Reunion) | Written before you play, reads the best | About $28 to $39 a page |

> [!WARNING]
> Those are my numbers, from how I play. Play a few evenings a week and it could be way cheaper. Go hardcore and it could be way more. [The versions page](versions/README.md) says what makes the difference.

Looking at the samples is free. The one from the book even turns its own pages: check the box in the middle and the next page is there.

## 5. Check your own Spyro save

Got Spyro Reignited Trilogy on PC? Double-click **Start**, click **Library**, **Add a game**, type `Spyro Reignited Trilogy` and pick it. Then open **Tracker**. It finds your save by itself.

Or without the app, right in the terminal:

```
node trackers/spyro/read.mjs
```

That lists every gem you walked past, with where it is. It only reads. It never changes your save.

If it can't find it, give it the file yourself:

```
node trackers/spyro/read.mjs "D:\somewhere\FalconSave.106.sav"
```

## 6. Make a tracker for your game

This is the part that really works, and any AI that can open files and run code can do it with you. Mine were made with Claude, Codex and Google AI Studio.

### What you need

- **A copy of your save.** Always a copy, never the real one.
- **A finished save** of the same game, same version, if somebody shared one. This matters a lot. Early on, everything in a save reads zero, so you can't tell a tracker that works from one that doesn't.

### What to tell the AI

Copy this and put your game in:

```
Make a save tracker for (game), PC version. My save is (path to the copy). A finished save is (path).
Before you guess, look at how open-source save editors for this game read the file.
Write one file, reader.js, with function read(files, tools). What it has to return is described in
phase4c/tracker-layout.mjs, and the rules are READER_RULES in phase4c/tracker-runner.mjs.
trackers/spyro is a finished example. AGENTS.md has what we learned doing this. List every single thing by name and place, not just totals.
Only list what the save really shows. Test it with: node tools/try-tracker.mjs reader.js (save)
The finished save has to come out full. Mine has to match what I see in the game.
```

### Check it yourself

1. Run `node tools/try-tracker.mjs reader.js mysave.sav`. It prints what's missing.
2. Play ten minutes, pick up two things, save, copy the save again, run it again.
3. Did those two things change and nothing else? You're good.
4. If not, tell the AI exactly what's off and go again. Expect a few rounds.

> [!WARNING]
> Not for online games or anything with anti-cheat. And don't let an AI write to your real save.

## 7. Put a tracker in the app

Works the same for one you made and one somebody gave you. A tracker is a folder. Drop it in `trackers`, done.

1. In the `trackers` folder, make a folder with the game's name, lowercase with dashes, like `my-game`.
2. Put `reader.js` in it.
3. Next to it, make a file called `tracker.json` with this in it:
   ```
   {
     "title": "My Game",
     "save": { "folder": "%USERPROFILE%/Saved Games/My Game", "files": ["*.sav"] }
   }
   ```
   `folder` is where the game keeps its saves. Use forward slashes. Write `%USERPROFILE%`, `%LOCALAPPDATA%` or `%APPDATA%` and not your own name, then it works on everybody's PC.
4. Close the app and double-click **Start** again. The black window says which trackers it found.
5. In the app: **Library**, **Add a game**, and type the name the same way you wrote it after `title`.
6. Open **Tracker**. Every time the game saves, it catches up in a few seconds.

> [!TIP]
> Made one that works? Send it in, so the next person doesn't have to. The [front page](README.md) says how.

> [!WARNING]
> A tracker from somebody else is code. The app runs it without internet and without your files, except the saves it's for. It's still smart to only take them from people you trust.

## 8. Plug in your own AI

The app doesn't write anything by itself. All the writing comes from an AI, and that's yours, not mine. Without one there are no new guides and no chat. You still get the finished trackers and the sample guides.

### How it was wired up for me

| Way | How it worked | In here? |
|---|---|---|
| **Claude** | The app starts [Claude Code](https://claude.com/claude-code), the normal program, in the background. It's signed in with your own Claude plan. | Yes, see below |
| **ChatGPT** | You signed in with your own ChatGPT plan | No. The sign-in part doesn't allow being shared like this. |
| **Written ahead** | The AI writes the whole game once, before you play. After that, reading it costs nothing. | Yes, `tools/server/write-guide-book.mjs`. That one was made for a server and it's the expensive one. |
| **Something else** | A local model, an API key, whatever you like. There's one spot in the code for it: `noChatGpt()` in `phase4c/my-pc.mjs`. | The spot is there. The rest is up to you, or your AI. |

### Connect Claude

> [!WARNING]
> This uses up your own Claude plan, and it isn't shy about it. I wrote my pages on a server, so you're one of the first to do it on a PC. If it doesn't work right, tell me.

1. Install [Claude Code](https://claude.com/claude-code). You need a Claude plan that includes it.
2. Double-click **Connect Claude**. Your browser opens and you sign in. The app keeps that sign-in in its own folder, apart from the one you use yourself.
3. Double-click **Start**. In the app, go to **Settings** and turn on **Claude writes my guide pages**.
4. Pick a game in the **Library** and ask for the first page.

Everybody with an account on that PC uses the Claude you connected there, so it's your plan they're using too.

To disconnect it, delete the folder `data/my-guides/claude`.

## 9. Put it on a server

Only if you want to read it on another device or share it at home. You don't need this to use it.

**What the app does and what Cloudflare did:** the app has its own accounts, with a name and a password. Cloudflare Access stood in front of that. It checked your email, and told the app which player you are. The app is what kept your guides, your password and your saves apart from the next person's.

`phase4c/private-dev.mjs` is what ran mine. It only lets people in who came through Cloudflare, and it was made for exactly two of them, so expect to change things. Start with `phase4c/private-access.mjs`, that's the door.

### The helper

Running the app on your gaming PC? Skip this, it's built in.

A server can't see what's on your gaming PC. The helper is a small program on that PC, `phase4c/game-helper.mjs`, that does it for the server:

- it says which games are installed, from the same launchers as in part 3
- it lets you pick a folder on your PC, when a game isn't listed
- it watches the save folders of the games you track and sends a copy when a save changes
- it only answers your own PC and only sends to your own server. It never changes a save.

You start it with `node phase4c/game-helper.mjs`. The little installer I had for it isn't in here, and it's set up for my kind of server, so this is another part where you have to change things.

> [!WARNING]
> Don't put **Start** or the demo on the internet. They only answer your own PC, and that's on purpose. The demo's password is printed in the code.

## 10. When something's wrong

| What you see | What to do |
|---|---|
| "This needs Node 24 or newer" | Get it from [nodejs.org](https://nodejs.org), or use the zip, it has Node inside |
| The browser says it can't connect | Give it a few seconds and reload. Still nothing? Look at what the black window says. |
| "It is running already" | It is. Your browser opens it anyway. To start fresh, close the other black window first. |
| Forgot your password | There's no reset, nobody else has it. Make a new account. The old one's guides stay locked. |
| "That profile name is already used" | Somebody on this PC has that name. Pick another one, or sign in if it's you. |
| My account doesn't work on my other computer | Accounts are only on the PC you made them on. Make a new one there, or copy the `data` folder over. |
| Your game doesn't show up in Tracker | The name in **Add a game** has to match `title` in `tracker.json` |
| The tracker shows old numbers | Most games only write a save now and then. Save in the game. |
| "Offline preview reply" | That's the pretend AI in the demo. For a real one, see part 8. |
| "There is no AI on" | Turn Claude on in **Settings**. Already on? Then it couldn't write this one, and the reason is next to that switch. Double-clicking **Connect Claude** again helps if the sign-in ran out. |
| "Reading attached files needs Python" | Only for giving the AI pictures, PDFs and other files. Get [Python](https://www.python.org/downloads/), check **Add python.exe to PATH** while installing, then run `pip install pypdf pillow` in the terminal. Everything else works without it. |
| No tracker for my game | Somebody has to make one first. Part 6. |
| Everything's a mess, start over | Close it, delete the `data` folder, open it again |

## 11. What the words mean

| Word | Meaning |
|---|---|
| **Save** | The file your game writes so you can continue later. Everything in here starts with that file. |
| **Tracker** | A checklist that checks itself off. It reads your save and shows what you have, what you missed and where it is. Every game needs its own, because every game writes its save differently. |
| **Guide** | The walkthrough. An AI writes it page by page, for where you are right now. |
| **Companion** | The chat next to the guide. Ask it something, or tell it the page is wrong and it fixes the page. |
| **Helper** | A small program for people who run the app on a server. It sits on your gaming PC and sends your saves over. On one PC you don't need it. |
| **Interactive walkthrough** | The guide mode that goes along with you: do a page, check the box, get the next one |
| **Complete walkthrough** | The guide mode with everything written out |
| **Free play & audit** | No route. It tells you what you missed. |
| **Step list, two boxes, the book** | The three ways I tried to write guides. One box on every step, two boxes on every page, or the whole game written before you play. |
| **Progress audit** | What you've done and what you've missed so far |
| **Adventure memory** | What the guide remembers about your playthrough. You can correct it. |
| **Game reference** | Where you look up items, places and other facts |
| **Token** | What AI companies count. A bit less than a word. More tokens, more money. |
| **Account** | Your name and password in the app. Only on your PC, not online. |
| **Terminal** | The window where you type commands. On Windows: right-click in the folder, **Open in Terminal**. |
| **Node** | The free program that runs this one |
| **Repo** | The project's folder on GitHub |

## 12. Fix this manual

Something wrong or missing? Change it. The words are all in `MANUAL.md`, plain text, any editor opens it. On GitHub, click the pencil on that page.

`manual.html` is the same thing made pretty. Don't change that one. After you change the words, make it again with:

```
node tools/make-manual.mjs
```
