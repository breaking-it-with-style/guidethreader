# GuideThreader: the manual

For people who just want it to work. You don't have to code, and you don't have to sign up for anything.

![How it works](pictures/how-it-works.svg)

*An AI typed most of this manual, from what I told it. Something wrong in it? [Fix it](#12-fix-this-manual).*

> [!IMPORTANT]
> **Before you start:** look if [WoW-Pro](https://www.wow-pro.com/) or [Zelda Dungeon](https://www.zeldadungeon.net/) has a guide for your game. If they do, use that one. They're the gold standard, and this app is only for the games that don't have a guide like that.

## 1. What this thing is

You play a game. The game writes a save file. This app reads that file and shows you what you're missing and where it is. It can also show a walkthrough next to that, one page at a time.

It comes with one finished tracker (Spyro Reignited Trilogy) and two sample guides, so there's something to look at right away.

> [!IMPORTANT]
> **Guides need an AI, and there's none in here.** Without one the app can still read your save, if there's a tracker for your game. It can't write guides or chat with you. You bring your own AI, and part 8 shows you how, click by click.

A **tracker** is a checklist that checks itself off, by reading your save. A **guide** is the walkthrough the AI writes. Those two words are all over this manual, the rest is explained in part 11.

### The three parts

| Part | What it does | Do you need it? |
|---|---|---|
| **The app** | The pages, the boxes, your account, and the trackers that read your saves. Runs on your PC. | Yes, that's this |
| **An AI** | Writes new guide pages and answers questions. The app can't write a word by itself. | Yes, for anything but the demo and the finished trackers. You bring your own, see part 8. |
| **Cloudflare** | Checked who's allowed in, when I had it online at home | No. Only if you put it on the internet, see part 9. |

> [!TIP]
> You don't need a server. The code says "server" everywhere, but that's just a small program running on your own PC. Your browser is the window you see it through.

## 2. Get it running

### Windows, the easy way

1. Get `GuideThreader-C-Written-ahead-Windows.zip` from [the download page](https://github.com/breaking-it-with-style/guidethreader/releases/latest). It's at the bottom of that page, under **Assets**.
2. Right-click it, **Extract All**. Don't run it from inside the zip.
3. Open the folder. These are the things to double-click:

| File | What it does |
|---|---|
| **Open the demo** | Made-up player, sample guides, nothing to set up. Start here. |
| **Start** | Your own app. Your account, your games, your saves. |
| **Connect ChatGPT** | For writing guides with your ChatGPT plan. Part 8 walks you through it. |
| **Connect Claude** | For writing guides with your Claude plan. Also part 8. You need one of these two, not both. |
| **Write a whole guide** | Writes a game's guide before you play it. Read part 4 first, it's expensive. |
| **Pack for a bug report** | Something broke? This makes a small zip you can send in. Part 10 says how. |

No idea which one? **Open the demo**. The other ones can wait.

A black window opens, and a few seconds later your browser. In the demo, click **Open preview**. In **Start**, you create an account first: make up a name and a password.

> [!WARNING]
> **Accounts are only on your PC.** There's no website behind them and nothing to sign up for. New computer, new account. Nobody can reset your password either, so write it down.

More than one person on the same PC? Everybody clicks **Create an account** and gets their own guides. The trackers read the saves on that PC, so people who share one Windows login see the same save.

Windows might say it doesn't know this program. That's because it isn't signed, signing costs money. If you're okay with that, click **More info**, then **Run anyway**. Everything in the folder is plain text you can read, except the pictures and `node.exe`, which is [Node](https://nodejs.org), the thing that runs it.

**To stop it,** close the black window.

**To get rid of it,** delete the folder. It doesn't install anything. Your accounts and guides are in the `data` folder in there, so keep that one if you want them. Moving to a new computer? Close the app and copy `data` into the new folder. Your account comes along.

**Got friends who want it?** Send them the same zip. Everybody runs their own on their own PC, with their own saves. The app finds the saves on whatever PC it's on.

### Windows, Mac or Linux, from the code

1. Install [Node](https://nodejs.org), version 24 or newer.
2. On GitHub, click the green **Code** button, then **Download ZIP**. Unzip it.
3. On Windows you can double-click the same files now. On a Mac or Linux, open a terminal in that folder (that's the window where you type commands), type one of these and press Enter:
   ```
   node app/demo.mjs
   node app/my-pc.mjs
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

1. Library, **Written as you play (Spyro)**, then **Guide**.
2. Scroll down to the box that says **I'm here and got everything above** and check it.
3. It looks at the save and tells you that you didn't.

![It checks your save when you check the box](pictures/two-boxes.jpg)

### Pretend to play

This is the first time you have to type something. **Never used a terminal?** Open the app's folder, right-click an empty spot in it and click **Open in Terminal**. A window opens. Copy the line from here, paste it in there and press Enter.

Leave the app open while you do it. Did you download the zip? Then put `.\` in front, so it starts with `.\node`. That goes for every line like this in the manual.

```
node trackers/spyro/play.mjs
```

The made-up player just picked up a few things. Go to **Tracker** and watch the numbers go up. Run it as often as you like. `node trackers/spyro/play.mjs --again` starts over.

![The tracker](pictures/tracker.jpg)

### Add your own games

This is in **Start**, not in the demo. Click **Library**, then **Add a game**.

1. **Is it in the list?** On Windows it looks through Steam, Epic Games, GOG, Ubisoft Connect, EA app, Battle.net and the Xbox app. Click yours.
2. **Not in there?** Open **Game not listed at all? Pick its program**. Choose it from what's installed on your PC, or find it yourself. It's the file that starts the game, and it ends in .exe. That's for indie games, emulators and anything you just unzipped.
3. **Not on this PC?** Type the name. Works for any game on any platform, consoles too.

On Mac and Linux it can't look for games yet, so type the name there.

A tracker needs a save file on your PC. A console game can have a guide, but nothing can read its save.

### Start a guide: the setup chat

You need [an AI connected](#8-connect-your-ai) for this.

1. Open your game and click **Guide**. The Companion says hi and asks about your run.
2. Tell it what you want, in your own words. Just talk normal.
3. It asks a few more things. Answer what you care about.
4. It shows you your **run settings** as a list. Something off? Say so. All good? Say yes.
5. It writes the first page.

**What you can tell it:**

| | For example |
|---|---|
| **What you're after** | "just the story", "everything there is", "only the trophies" |
| **What to leave out** | "skip the minigames", "no crafting unless I need it" |
| **How much detail** | "short", "walk me through every room" |
| **How you play** | "hard mode", "tell me the level before every boss" |
| **Spoilers** | "nothing about the story", "I finished it already" |

Have rules from another chat? Paste them or drop in the file. Want to change something later? Just tell the Companion. Don't want any of this? Say **skip** and it starts right away.

A guide that was written ahead doesn't ask, it's the same for everybody.

## 4. The two kinds of guides

There are two samples in the demo, one of each kind.

| | How it goes | What it cost me |
|---|---|---|
| **Written as you play** (Spyro) | The AI writes the next page while you're on this one. It fits your save. | About $0.60 to $1.75 a page |
| **Written ahead** (Crisis Core Reunion) | The AI wrote it before I played. Reads better. | About $28 to $39 a page, once. After that it's free. |

They look the same: pages with two boxes. Check the one in the middle and it looks at your save. Check the one at the end and the next page opens.

When the guide is written as you play, the middle box also tells the AI to write the next page. When it's written ahead, there's nothing left to write, so the boxes just check your save and turn the page. There used to be a box on every step, and that broke all the time. [Why there are only two now](THE-THREE-BUILDS.md#why-i-kept-changing-it). In the demo the written-ahead one really turns its pages, try it.

### Got a finished guide from somebody?

1. Put the file in the `guides` folder. It ends in `.json`.
2. Close the app and double-click **Start** again.
3. **Library**, **Add a game**, and type the game's name.
4. Open **Guide** and ask for the first page. No AI needed.

### Have the AI write one ahead

> [!WARNING]
> This is the expensive one. One page took me about 13 million tokens, and it can eat most of what your plan has for the week. Try one page first.

1. It only works with Claude, so do [Connect Claude](#with-claude) first.
2. Double-click **Write a whole guide**.
3. Type the game's name, the same way it's spelled in your Library.
4. It asks how many pages. Press Enter for one.
5. It asks if you're sure. Type `yes`.
6. It asks if it may look at YouTube videos. Press Enter for no, that's fine. Why it asks: to look at a video it has to download it for a moment, and YouTube's terms don't allow that without permission. You decide. For yes you also need [yt-dlp](https://github.com/yt-dlp/yt-dlp) and [ffmpeg](https://ffmpeg.org) on your PC.
7. Leave the window open. One page can take hours. You can close it whenever you want, next time it goes on from there.
8. When it says it's done, open the app and ask for the first page.

Every page ends with the sites it was looked up on. Leave that line in. And play it before you give it to anybody: an AI wrote it, and it never played the game.

The two older builds, whole pages and the step list, are their own downloads. [This page](THE-THREE-BUILDS.md) says what's different and where to get them.

## 5. Check your own Spyro save

Got Spyro Reignited Trilogy on PC? Double-click **Start**, click **Library**, **Add a game**, type `Spyro Reignited Trilogy` and pick it. Then open **Tracker**. It finds your save by itself.

You can also do it without the app. Open a terminal in the folder, like in [part 3](#pretend-to-play), and type:

```
node trackers/spyro/read.mjs
```

That lists every gem you walked past, with where it is. It only reads. It never changes your save.

If it can't find your save, tell it where the file is. Right-click your save, click **Copy as path**, and paste that at the end:

```
node trackers/spyro/read.mjs "D:\somewhere\FalconSave.106.sav"
```

## 6. Make a tracker for your game

This is the part that really works, and any AI that can open files and run code can do it with you. Mine were made with Codex, Google AI Studio and Claude.

### What you need

- **A copy of your save.** Always a copy, never the real one. Don't know where your game keeps it? Look your game up on [PCGamingWiki](https://www.pcgamingwiki.com), it's under "Save game data location". Right-click the file, **Copy**, and paste it somewhere else, like your desktop.
- **A finished save** of the same game, same version, if somebody shared one. This matters a lot. Early on, everything in a save reads zero, so you can't tell a tracker that works from one that doesn't.

### What to tell the AI

Copy this and change what's in the brackets. For the path, right-click the file and click **Copy as path**.

```
Make a save tracker for (game), PC version. My save is (path to the copy). A finished save is (path).
Before you guess, look at how open-source save editors for this game read the file.
Write one file, reader.js, with function read(files, tools). What it has to return is described in
app/tracker-layout.mjs, and the rules are READER_RULES in app/tracker-runner.mjs.
trackers/spyro is a finished example. AGENTS.md has what we learned doing this. List every single thing by name and place, not just totals.
Only list what the save really shows. Test it with: node tools/try-tracker.mjs reader.js (save)
The finished save has to come out full. Mine has to match what I see in the game.
```

### Check it yourself

1. In a terminal, run `node tools/try-tracker.mjs reader.js mysave.sav`, with the name of your save at the end. It shows a list of what's missing. (The AI can do this for you too.)
2. Play ten minutes, pick up two things, save, copy the save again, run it again.
3. Only those two things changed? Then it works.
4. Something else changed too, or nothing did? Tell the AI exactly what's wrong and try again. That usually takes a few tries.

> [!WARNING]
> Not for online games or anything with anti-cheat. And don't let an AI write to your real save.

## 7. Put a tracker in the app

Works the same for one you made and one somebody gave you. A tracker is a folder, and it goes into the `trackers` folder.

1. In the `trackers` folder, make a folder with the game's name, lowercase with dashes, like `my-game`.
2. Put `reader.js` in it.
3. Next to it, make a file called `tracker.json`. Notepad can do that: when you save, pick **All files**, or it ends in .txt and won't work. Put this in it:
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

## 8. Connect your AI

The app doesn't write anything by itself. All the writing comes from an AI, and that's yours, not mine. Without one there are no new guides and no chat. You still get the finished trackers and the sample guides.

**You need a ChatGPT plan or a Claude plan. One is enough.** You sign in on their site, with your own account. The app never sees your password.

**I've only tested the writer with GPT and Claude directly.** Your mileage may vary with other apps.

| | You need | How it works |
|---|---|---|
| [ChatGPT](#with-chatgpt) | ChatGPT Plus or Pro. OpenAI says Go and Business can do it too. | You sign in with ChatGPT, and the app uses what's in your plan. |
| [Claude](#with-claude) | A Claude plan that has Claude Code in it, and Claude Code installed | Basically the same thing as signing in with ChatGPT. You sign in with Claude, and the app uses what's in your plan, so you don't need an API key. Claude Code runs in the background where you don't see it (that's called headless), and you never have to type anything in it. |
| [Something else](#something-else) | Some coding, or an AI that does it for you | You have to build that part yourself |

> [!WARNING]
> Guides use a lot of your plan. That's the same plan you use for everything else, so if the app eats it, it's gone for the week. Both ways below have a step for that, don't skip it.

### With ChatGPT

> [!NOTE]
> I haven't tried this part with a real ChatGPT account yet, not since I cleaned the app up for GitHub. If it gets stuck somewhere, [tell me where](https://github.com/breaking-it-with-style/guidethreader/issues/new?template=something-is-wrong.yml).

**Part one, get the sign-in.** You do this once.

1. Close the app if it's open. That's the black window.
2. Double-click **Connect ChatGPT**.
3. It asks if you want to get the sign-in from OpenAI. Type `yes` and press Enter.
4. Wait until it says **Done**. That takes a few seconds.

Why isn't that in the zip already? It's made by OpenAI. You can use it for yourself for free, but not to make money, so I can't pack it into something with a different license.

**Part two, sign in.**

1. Double-click **Start** and log in to the app.
2. Click **Settings** at the top. The first thing there is **ChatGPT connection**.
3. Click **Connect ChatGPT**, then **Approve**.

   ![Step 1 of 2](pictures/chatgpt-1.jpg)

4. Your browser opens a page from ChatGPT. Sign in, if it asks.
5. It asks if this app may use your plan. Leave **Use your ChatGPT plan** on and click **Continue**.
6. Go back to the tab with the app. It says **Step 2 of 2** now.

**Part three, set a limit.** So the app can't eat your whole plan.

   ![Step 2 of 2](pictures/chatgpt-2.jpg)

1. Click **Open ChatGPT Usage**. You can also get there in ChatGPT: **Settings**, then **Usage**.
2. Look for **App limits** and find **GuideThreader**. Pick a percentage next to it, 90% or less, and click **Save**. If you use ChatGPT for other stuff too, go lower.
3. Is there a switch for credits? Turn it off, then it can never cost you extra.
4. Go back to the app and click **Approve**.

It says **ChatGPT is connected** now, so you're done here. Go to **Library**, pick your game, open **Guide** and ask for the first page.

**Changed your mind?** **Settings**, **Disconnect ChatGPT**. To cut it off on their side too: in ChatGPT, **Settings**, **Security and login**, **Sign in with ChatGPT**, pick the app, **Disconnect**.

> [!NOTE]
> Everybody with an account in the app signs in with their own ChatGPT.

### With Claude

It's basically the same thing as signing in with ChatGPT. You sign in, and it uses the Claude plan you already pay for. You don't need an API key, that's the one where you pay for every token. The only difference is that you have to install a program from Claude first.

**Part one, get Claude Code.** That's a program from Anthropic, the company that makes Claude. The app needs it to talk to Claude.

1. Go to [claude.com/claude-code](https://claude.com/claude-code) and install it like it says there.
2. Not sure if you have it? The next step tells you.

**Part two, sign in.**

1. Close the app if it's open. That's the black window.
2. Double-click **Connect Claude**. If it says Claude Code isn't on this PC, go back to part one.
3. Your browser opens. Sign in with your Claude account and allow it.
4. The black window says **Connected**. Close it.

**Part three, turn it on.**

1. Double-click **Start** and log in to the app.
2. Click **Settings** and check **Claude writes my guide pages**.
3. Go to **Library**, pick your game, open **Guide** and ask for the first page.

There's no limit you can set for one app here, so look at your usage now and then. You find it on claude.ai under **Settings**, **Usage**. Is there a switch for usage credits, and it's on? Turn it off, then it can never cost you extra.

**Changed your mind?** Uncheck it in **Settings**. To sign it out completely, close the app and delete the folder `data/my-guides/claude`.

> [!NOTE]
> Everybody with an account in the app uses the Claude you connected on that PC. So it's your plan they're using too.

### Both

If both are connected and the Claude box is checked, Claude writes. If Claude can't, because the plan is used up for example, ChatGPT writes that page.

### Something else

An AI that runs on your own PC, an API key, whatever you like. You can't just click this one, somebody has to write a bit of code. The spot for it is `noChatGpt()` in `app/my-pc.mjs`. Tell your AI this:

```
Read AGENTS.md. I want this app to use (your AI) instead of ChatGPT or Claude.
The place for it is noChatGpt() in app/my-pc.mjs, and demoProvider() in app/demo.mjs is a small example.
Then run the tests and start it, and write me one page.
```

I never tried that, so tell me how it went.

## 9. Put it on a server

Skip this one if you only use it on your PC. It's for reading the guide on your phone or sharing it at home, and you have to know a bit about servers. (A server is a computer that's always on, so other devices can get to it.)

**What the app does and what Cloudflare did:** the app has its own accounts, with a name and a password. Before you even got there, Cloudflare Access checked your email and told the app which player you are. The app keeps everybody's guides, passwords and saves apart.

`app/own-server.mjs` is what ran mine. It only lets people in who came through Cloudflare, and it was made for exactly two of them, so expect to change things. Start with `app/cloudflare-access.mjs`, that's the part that checks who gets in.

### The helper

**Do you need it?**

| Where the app runs | Do you install the helper? |
|---|---|
| On the PC you play on | **No.** It's built in. Skip this. |
| On a server or another computer | **Yes,** on the PC you play on |

A server can't see what's on your gaming PC. The helper is a small program on that PC, `app/game-helper.mjs`, that does it for the server:

- it says which games are installed, from the same launchers as in part 3
- it lets you pick a folder on your PC, when a game isn't listed
- it watches the save folders of the games you track and sends a copy when a save changes
- it only answers your own PC and only sends to your own server. It never changes a save.

You start it with `node app/game-helper.mjs`. The little installer I had for it isn't in here, and it's set up for my kind of server, so this is another part where you have to change things.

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
| "The ChatGPT sign-in is not on this PC yet" | Double-click **Connect ChatGPT**, that gets it. |
| ChatGPT signed in, but the app doesn't notice | Click **Refresh connection** in **Settings**. Still nothing? Click **Connect ChatGPT** again. |
| "ChatGPT reported a usage limit" | Your plan or the limit you set is used up. When it's back, click **ChatGPT restored my usage** in **Settings**. |
| "GPT-6.2 Sol is unavailable" | Your plan doesn't have that model, or OpenAI retired it. The name is in `base/contracts.mjs`, after `SUBSTANTIVE_MODEL`. Put a newer one there. |
| "There is no AI on" | Connect one, see part 8. You use Claude? Check if it's turned on in **Settings**. Already on? Then it couldn't write this one, and the reason is next to that switch. Double-clicking **Connect Claude** again helps if the sign-in ran out. |
| "Reading attached files needs Python" | Only for giving the AI pictures, PDFs and other files. Get [Python](https://www.python.org/downloads/), check **Add python.exe to PATH** while installing, then run `pip install pypdf pillow` in the terminal. Everything else works without it. |
| No tracker for my game | Somebody has to make one first. Part 6. |
| Everything's a mess, start over | Close it, delete the `data` folder, open it again |

### Let an AI fix it

Not in the list, or that didn't help? An AI can look at it with you. The whole app is written down for that. You need one that can open files on your PC, like Claude Code or Codex.

1. Open the app's folder in it.
2. Copy this, and change what's in the brackets:

```
Read AGENTS.md first, it says how this app works. FILES.md says what every file does.
I tried to (what you were doing). This happened: (what you saw, or what the black window says).
Find out why and tell me in plain words. Then help me fix it, step by step.
Don't delete the data folder, my accounts and guides are in there. Don't change my real game saves.
```

If it finds something that's broken for everybody, please report it like below, or send the fix in.

### Report a bug

1. Open the app's folder and double-click **Pack for a bug report**. It makes a zip with a name that starts with **Bug report**, and shows you where it is.
2. Make a post in **#bug-reports** on the [Discord](https://discord.gg/4XMC6UKAdE), or [open an issue](https://github.com/breaking-it-with-style/guidethreader/issues/new?template=something-is-wrong.yml) on GitHub. Drag the zip into it.
3. Write down what you did, what happened, and what should have happened. A screenshot helps.

**What's in the zip:** the app the way it is on your PC, with everything you changed in it, and what the black window said.

**What's not in it:** your account, your guides, your saves and your AI sign-in. It also takes out your Windows name, email addresses and keys when it finds them. It can miss one, and both places are public, so open the zip and look before you post it.

You don't have to run it to report something. If you only have a screenshot, post that.

**On a Mac or Linux:** open a terminal in the app's folder and run `node tools/pack-for-a-bug-report.mjs`.

## 11. What the words mean

| Word | Meaning |
|---|---|
| **Save** | The file your game writes so you can continue later. |
| **Tracker** | A checklist that checks itself off. It reads your save and shows what you have, what you missed and where it is. Every game needs its own, because every game writes its save differently. |
| **Guide** | The walkthrough. The AI doesn't make it up, it puts it together page by page out of what people wrote online and what your save says. |
| **Companion** | The chat next to the guide. Ask it something, or tell it the page is wrong and it fixes the page. |
| **Helper** | A small program for people who run the app on a server. It sits on your gaming PC and sends your saves over. On one PC you don't need it. |
| **Interactive walkthrough** | The guide mode that goes along with you: do a page, check the box, get the next one |
| **Complete walkthrough** | The guide mode with everything written out |
| **Free play & audit** | No route. It tells you what you missed. |
| **Written ahead** | The AI wrote the whole guide before you play. Not a person, and it never played the game. |
| **Whole pages, step list** | The two builds before this one. [What was different](THE-THREE-BUILDS.md) |
| **Headless** | A program running in the background, without a window |
| **API key** | The other way to use an AI. It's like a password for programs, and you pay for every token. You don't need one here, the app uses your plan. |
| **Plan** | What you pay ChatGPT or Claude for every month. The app uses what's in there. |
| **Progress audit** | What you've done and what you've missed so far |
| **Adventure memory** | What the guide remembers about your playthrough. You can correct it. |
| **Game reference** | Where you look up items, places and other facts |
| **Token** | How AI companies count. It's a bit less than a word. More tokens means more of your plan is gone. |
| **Account** | Your name and password in the app. Only on your PC, not online. |
| **Terminal** | The window where you type commands. On Windows: right-click in the folder, **Open in Terminal**. |
| **Node** | The free program that runs this one |
| **Repo** | The project's folder on GitHub |

## 12. Fix this manual

Something wrong or missing? Change it. The words are all in `MANUAL.md`, and you can open that with Notepad. On GitHub, click the pencil on that page.

`manual.html` is the same thing made pretty. Don't change that one. After you change the words, make it again with:

```
node tools/make-manual.mjs
```
