<div align="center">

<a href="https://github.com/breaking-it-with-style/guidethreader/releases/latest"><img src="pictures/banner.png" alt="GuideThreader. Threads everybody's game guides into one, for how you play."></a>

<h1>GuideThreader</h1>

[![Download for Windows](https://img.shields.io/badge/Download-for%20Windows-d9b36c?style=for-the-badge&labelColor=5b2430)](https://github.com/breaking-it-with-style/guidethreader/releases/latest)
[![Read the manual](https://img.shields.io/badge/Read-the%20manual-d9b36c?style=for-the-badge&labelColor=5b2430)](MANUAL.md)
[![Trackers wanted](https://img.shields.io/badge/Trackers-wanted-d9b36c?style=for-the-badge&labelColor=5b2430)](CONTRIBUTING.md)
[![Discord](https://img.shields.io/badge/Come%20talk-Discord-d9b36c?style=for-the-badge&labelColor=5b2430)](https://discord.gg/4XMC6UKAdE)

![Tests](https://github.com/breaking-it-with-style/guidethreader/actions/workflows/tests.yml/badge.svg) ![Made with AI](https://img.shields.io/badge/made%20with-AI-5b2430)

[It needs you](#its-not-done-and-i-cant-finish-it-alone) · [Who made this](#who-made-this) · [Read these first](#read-these-guides-first) · [What the words mean](#what-the-words-mean) · [Try it](#try-it) · [You tell it what you want](#you-tell-it-what-you-want) · [How it works](#how-it-works) · [Your games](#what-it-can-connect-to) · [What works](#what-works) · [What doesn't](#what-doesnt) · [Found a bug?](#found-a-bug) · [What it costs](#the-three-builds-and-what-they-cost) · [For coders](#for-the-coders) · [Help out](#made-a-tracker-send-it-in)

</div>

This is the first thing I ever put on GitHub, and it's also the project that got me started with all of this. So it fits.

**It's for regular gamers.** You're at home, you're playing something, and you want to see everything that's in it, without having ten tabs open. This goes and gets what's out there about your game, puts it together, and walks you through it, one page at a time. It's there to make your life easier.

**Let's call it what it is: an internet scraper with a purpose.** An AI goes online, reads what people wrote about your game, takes the parts you asked for, and puts them in order for where you are. It can't come up with a guide by itself. Those people did the work, so every page is supposed to link to them.

**You tell it what you want first.** Before it writes anything, it talks the run over with you: what you're after, what to leave out, how much detail, how careful with spoilers. Hate fishing? Then there's no fishing in your guide. [How that goes](#you-tell-it-what-you-want)

**The guide** is a walkthrough an AI puts together from what other people figured out. **The tracker** is a checklist that checks itself off. It reads your save and shows what you have and what you missed, so the guide knows too. No tracker for your game? The guide works without one, you just tell it where you are.

The tracker works really well. The guide doesn't, not well enough, and I'm putting it out here because I think somebody else might figure it out. I think this could grow.

![A quick tour, with a made-up Spyro save](pictures/tour.gif)

## It's not done, and I can't finish it alone

**This needs outside testing and building to be complete.** I only have so many games, so I can't get every case in. Other people are going to have other ideas for it, and that could make this so much better. It needs a lot of fresh eyes to get it to work.

**Where I want it to go:** there are [three builds](#the-three-builds-and-what-they-cost) of this, and each one is good at something the other two aren't. Ideally we work on it as a community, take the best of all three and make one solid version.

**What helps the most right now:**

- **Try it with your games.** I only tested it with what I was playing. Yours might break it in a way I've never seen.
- **Tell me how it went,** even if it worked. Which build, which game, what was right and what was wrong.
- **Build on it.** Fix something, change how the guide works, or try a whole different idea. I started over myself, more than once.

You don't have to know how to code to help. The demo and the tracker don't need an AI. Testing the guide does, and that eats a lot of your plan, so even one page helps.

[All the ways to help](CONTRIBUTING.md) · [What I couldn't figure out](#what-id-love-for-somebody-to-figure-out) · [Talk about it on Discord](https://discord.gg/4XMC6UKAdE)

## Who made this

**I did, and I'm a person.** It's my project and my idea. I designed how it works, I decided what goes in and what gets thrown out, I played with it, and I said what was wrong until it was right. I'm not a programmer, but I've been in the tech industry for over a decade: repair shops, managed IT, and field work on servers and networks. AI makes it faster, but I still do the thinking.

**AI wrote the code.** Pretty much all of it, with ChatGPT/Codex, Gemini and Claude. This page is AI assisted, but the words and opinions are mine. The manual and the feature list are mostly AI writing down what I told it, and they say so on top.

**The cat is mine.** His name is Jasper and he goes after every string he sees. That's where the name comes from too: the app takes everybody's guides, like a bunch of threads, and makes one out of them that you can follow.

<img src="pictures/jasper.jpg" width="480" alt="Jasper, an American Shorthair with white paws, lying in his cat tree and looking right at you">

If AI code isn't your thing, no hard feelings. Now you know before you download it.

## Read these guides first

**Does one of these two have a guide for your game? Use that one. I would, before ever using my own app.**

- **[WoW-Pro](https://www.wow-pro.com/)** walks you through a whole game, step by step, and doesn't leave anything out.
- **[Zelda Dungeon](https://www.zeldadungeon.net/)** always lets you know where you are and what you're looking at.

They are the gold standard. Real people played those games, figured everything out and wrote it down for the rest of us. Nothing this app ever made comes close.

How a guide is built in here was inspired by those two: in order, place by place, nothing left out. They're the reason I wanted more guides at their standard, for the games that don't have one. **They should never be replaced,** and that goes for this app and any other AI.

So thank you, to everybody who writes over there. They have nothing to do with this project, I'm just a fan. And they're not the only ones: **[everybody whose work is in here, by name](THANKS.md)**.

## Want to help me keep working on this?

I'm not done with it. I'm always going to use guides, so I'm going to keep fixing it and testing it.

**Here's where the money goes.** I build this with AI, and that's a bill every month. If I can't pay it, I can't work on this. The rest is time. I drive for Uber and Lyft, so when I'm working on this, I'm not driving. A tip means I can stay on it longer before I have to go back out.

**What you should know first:**
- You don't have to. It's all free, and you don't get anything extra if you tip.
- Tips go to whatever I'm working on at the time. Right now that's this.
- The money goes to me. The people who wrote the guides don't get any of it. If one of them helped you, please support them first.
- Some of it turns into cat treats. There's always a small bag in the house, and Jasper knows where. When I get a new one, I'll post it in the [Discord](https://discord.gg/4XMC6UKAdE). I might forget, so ask me.
- I use that AI for other things too, not only for this.

Want to say thanks or lend a hand? [Here's my Ko-fi](https://ko-fi.com/breakingitwithstyle). And if you can't, a tracker or a "this is wrong" helps just as much.

## What the AI is, and what it isn't

- **It can't replace a real author.** A person plays the game, gets lost, finds the thing and writes it down. The AI only knows what those people wrote.
- **It never played your game.** It's told not to act like it did.
- **It shouldn't copy anybody.** It's told to take the facts, use its own words, and link every site it looked at. It's an AI, so it can still get that wrong. If you see something that's too close to yours, [tell me](https://github.com/breaking-it-with-style/guidethreader/issues/new?template=something-is-wrong.yml) and it comes out.
- **I worked on how it reads** because I didn't want pages that sound like a robot filled in a form. It should be nice to read while you play. But an AI still wrote it, so please don't share a page from this and say a person did.
- **Visit the links.** Those people earn their clicks. This is supposed to save you homework. I don't want to take visitors away from them.

> [!IMPORTANT]
> **It doesn't do much without an AI, and there's none in here. You bring your own.** Without one it can't write a guide, you can't chat with it, and it can't make a tracker for your game. All you'd have is the demo with its sample pages, and the trackers that are already made. Right now that's one: Spyro Reignited Trilogy. You sign in with your own ChatGPT or Claude plan, and it eats a lot of that plan. [How to connect one](MANUAL.md#8-connect-your-ai), [what it costs](#the-three-builds-and-what-they-cost).

## What the words mean

| Word | What it is |
|---|---|
| **Save** | The file your game writes so you can continue later. |
| **Tracker** | A checklist that checks itself off. It reads your save and shows what you have, what you missed and where it is. Every game needs its own, because every game writes its save differently. |
| **Guide** | The walkthrough. The AI doesn't make it up, it puts it together page by page out of what people wrote online and what your save says. |
| **Companion** | The chat next to the guide. Ask it something, or tell it the page is wrong and it fixes the page. |
| **Helper** | The part that finds your games and reads your saves. [Do I need to install it?](#do-i-need-to-install-the-helper) Probably not. |
| **Your plan** | What you pay ChatGPT or Claude every month. The app uses that. |
| **Token** | How AI companies count. It's a bit less than a word. More tokens means more of your plan is gone. |

The rest of them, buttons included, are [in the manual](MANUAL.md#11-what-the-words-mean).

## Try it

This is version 0.1.3. It's early and it's not done, so things can break. [What doesn't work yet](#what-doesnt).

**On Windows:** [download the zip](https://github.com/breaking-it-with-style/guidethreader/releases/latest), right-click it, click **Extract All**, open the folder and double-click **Open the demo**. You don't have to install anything or sign up anywhere. The demo doesn't need an AI either, its pages are already written.

| Double-click | What you get |
|---|---|
| **Open the demo** | A made-up player and two sample guides. Never goes online. |
| **Start** | Your own app, with your account, your games and your saves. Reads saves by itself, writes nothing until an AI is connected. |
| **Connect ChatGPT** or **Connect Claude** | Hooks up your own plan, so it can write. Both work the same way: you sign in, and it uses the plan you already pay for. You don't need an API key, that's the one where you pay for every token. Pick one, you don't need both. **No AI, no guides.** [Step by step](MANUAL.md#8-connect-your-ai) |
| **Write a whole guide** | The AI writes a game's guide before you play it. This is the expensive one, and it needs Claude. |
| **Pack for a bug report** | Something broke? This makes a small zip you can send in, so we can see what went wrong. Your account, guides, saves and AI sign-in stay out of it. [How to report a bug](#found-a-bug) |

**On a Mac or Linux:** it works, but it takes a few more steps. [They're in the manual](MANUAL.md#windows-mac-or-linux-from-the-code).

**The [manual](MANUAL.md)** walks you through everything, click by click. You don't have to know anything about computers. There's a prettier one in the download, `manual.html`.

**What can it all do?** [Every feature](FEATURES.md): what it does, when it does it, and why it's there. For all three builds.

**Want to sic your AI on it?** Point it at [AGENTS.md](AGENTS.md). It has how the thing is built, what we tried and what we learned. [FILES.md](FILES.md) has one line for every file.

## You tell it what you want

Start a guide, and the first thing you get is a chat, not a page. The Companion asks you a few things first:

1. **You say what you're after**, in your own words. Just the story? Everything? Only the trophies? A challenge run?
2. **It looks up what your game has** and asks about what matters: difficulty, DLC, collectibles, things you can miss for good.
3. **You say what to leave out**, how much detail you want, and how careful it should be with spoilers.
4. **It shows you the list.** Those are your run settings. Change what's wrong, say yes, and it writes the first page.

For example: *"I want every chest and every side quest, but skip the minigames. Tell me what level I should be before a boss. No story spoilers."*

It's told to keep to that for the whole game. Changed your mind? Just tell it, any time. Don't feel like talking? Say skip and it starts right away. (A guide that was [written ahead](FEATURES.md#whats-different-in-each-build) doesn't ask. That one's the same for everybody, with everything in it.)

## How it works

![How it works](pictures/how-it-works.svg)

- **The app** runs on your PC. You create an account in it, and that account is only on this PC. On a new computer you make a new one. Your saves and your guides stay on your PC too. When you add a game, it looks the game up online.
- **The tracker** reads your save. There's no AI in that part, so it's free.
- **Everything else** needs an AI: the guides, the chat, answers about your save. You bring your own.

**I've only tested the writer with GPT and Claude directly.** Your mileage may vary with other apps. For what it's worth, I like how Claude writes best, but that's just me. There's a spot in the code to plug in something else.

I ran mine on a second computer at home, so I could read it on my phone. You don't need any of that.

## What it can connect to

On Windows it finds your installed games by itself. For everything else you type the name.

<details>
<summary>Show which launchers</summary>

| | |
|---|---|
| **Launchers** | Steam, Epic Games, GOG, Ubisoft Connect, EA app, Battle.net and the Xbox app |
| **Other installed programs** | Pick it from the list of what's on your PC |
| **Not installed at all, just a folder** | Point it at the game's program (.exe). Indie games, unzipped games, emulators. |
| **Anything else** | Type the name. Any game, any platform, consoles too. |

So if it can't see your game, you can always add it yourself. A guide works for any of them. A tracker needs a save file on your PC and somebody who made a tracker for that game.

</details>

## Do I need to install the helper?

**The app is on the same PC you play on? No.** It's built in. Nothing to install, skip this.

**The app runs on a server or another computer? Yes, on the PC you play on.** The other computer can't see your games, so something has to tell it. That's all the helper is, a small program that:

1. looks up which games are installed
2. sends the app a copy of your save every time the game writes one

It only sends to your own server and it never changes a save. That's how you can read the guide on a phone or a laptop while you play on the PC. [How to run it](MANUAL.md#the-helper).

## What works

**The trackers.** Point one at a save and it tells you what you're missing. That was the best part of the whole thing and it still is. The Spyro one in here has every gem in all three games, and it tells you where each one is.

![The tracker page](pictures/tracker.jpg)

```
Stone Hill, still to get:
  - Gems: 3 gems near the dragon Gavin, 1 m to the right
      2 green, 1 blue in 3 × chest. From arrival: 1 m to the right, 3 m lower.
```

It only reads, it never touches your save.

## What doesn't

**Sometimes it's just wrong, and you can't tell.** It sounds just as sure when it's wrong as when it's right. I only found out when I went where it told me and there was nothing there. It gets everything from guides other people wrote, so if that guide is wrong, this one is wrong too. One site had an item at the wrong end of a map, so we did too. And sometimes the guide is right and the AI mixes it up: two chests were 13 seconds apart in a video, so it wrote that they're close together. They were in different rooms. I made it check two sites for everything, but sites copy each other, so both can be wrong. Videos helped with collectibles, because you can see where they are. But that's expensive, and a video doesn't always show everything in the game.

**It's bad at directions.** It reads text, it never saw the place. It tells you there's a chest in the courtyard, and you still have to find it yourself.

**It eats tokens. A LOT of tokens.** The best pages came from having it look at videos, write the page, and then check it two more times. One of those pages took 13 million tokens. Most of that is the AI reading the same stuff over and over. If you did a whole game like that, your plan would be empty long before you're done.

**It forgets stuff in long games.** An AI doesn't really have a memory, you have to tell it everything again. A few chapters in it starts getting things wrong, and it's hard to notice because it still sounds right.

**The "Build tracker" button didn't do the job.** The app was supposed to make a tracker for any game by itself. Those trackers were missing too much, so the button is turned off in here. The dumb part is that Codex, Claude and even Google AI Studio all made good ones when I gave them a save and told them what was wrong until it was right. So an AI can do it, it just needs a person helping.

**Fixing it made it worse.** Every time a page was off, a new rule went in. After a while the rules didn't fit together anymore and the pages sounded like a robot.

**The interactive guide got all the love.** There are three modes. Interactive is the one with almost all the features. The other two are pretty bare.

**It's always a bit behind.** Saves only change when the game saves. If you die and reload the same save, some games give it no way to tell.

**The tests don't tell you if a guide is right.** There's over 400 of them and they pass. They passed when the guides were wrong too. And an AI wrote them, so that's the AI grading its own homework. They only check that the app works. If a chest is really where the guide says, you only find out by playing.

**Two things in here were never tried for real.** I used this at home with both GPT and Claude. After that it got cleaned up so it could go on here, and I haven't done these two since:

- **Signing in with a real ChatGPT account.** It's all built, and the steps are in the manual, but nobody has gone through it from start to end.
- **The newest rules for how the AI should write.** Those are the ones about using its own words, linking its sources and not acting like it played the game. No page has been written with them yet. The sample pages are older.

If you try one, [tell me how it went](https://github.com/breaking-it-with-style/guidethreader/issues/new?template=something-is-wrong.yml).

**Something doesn't work? Ask an AI to help you.** Everything in here is written down so an AI can read it: how it's built, what every file does, what we tried. Open the folder with one that can read files on your PC, like Claude Code or Codex, tell it what went wrong, and it can help you fix it. That's how I did it too. [What to tell it](MANUAL.md#let-an-ai-fix-it).

**The code is a mess.** It's around 35,000 lines, a third of that is tests, and a lot of new stuff got built on top of old stuff. It was only made for two people.

## Found a bug?

Please report it. Nobody can fix it if nobody knows about it.

1. Open the app's folder and double-click **Pack for a bug report**. It makes a zip with a name that starts with **Bug report**, and shows you where it is.
2. Make a post in **#bug-reports** on the [Discord](https://discord.gg/4XMC6UKAdE), or [open an issue](https://github.com/breaking-it-with-style/guidethreader/issues/new?template=something-is-wrong.yml) on GitHub. Drag the zip into it.
3. Write down what you did, what happened, and what should have happened. A screenshot helps.

**What's in the zip:** the app the way it is on your PC, with everything you changed in it, and what the black window said.

**What's not in it:** your account, your guides, your saves and your AI sign-in. It also takes out your Windows name, email addresses and keys when it finds them. It can miss one, and both places are public, so open the zip and look before you post it.

**Is it a tracker that's wrong?** Say which game, what it says and what's true in the game. Don't post your save, there can be account numbers in it.

**On a Mac or Linux:** open a terminal in the app's folder and run `node tools/pack-for-a-bug-report.mjs`.

## The three builds and what they cost

I built the guide part three times, each time on a different idea. They work so differently that each one is its own download. **What you're looking at is the third one.**

| Build | What it's like | What it cost me |
|---|---|---|
| **A. [Whole pages](https://github.com/breaking-it-with-style/guidethreader/tree/whole-pages)** | The AI reads your whole save and writes a full page for where you are. It was right a lot, but really expensive. | About $4.80 a page. Up to $8, and then it had read around 760,000 tokens for that one page. |
| **B. [Step list](https://github.com/breaking-it-with-style/guidethreader/tree/step-list)** | No pages. A list of steps that grows ahead of you, with a box on each one. The cheapest one, but something was always breaking. | About $1.50 an hour |
| **C. Written ahead** (this one) | The AI does the whole game before you play: looks things up, looks at videos, writes it, and checks it two more times. This one is the nicest to read. | About $28 to $39 a page, once. Reading it is free. |

No guide written ahead for your game? Then this one writes as you play, one page at a time. That was about $0.60 to $1.75 a page.

**You don't get a bill for that.** I didn't either, it came out of my normal plan. That's what it would've cost if I had paid for every token. Yours could be way cheaper, or if you're hardcore, way more. [More on all three](THE-THREE-BUILDS.md).

![Check the box and it looks at your save](pictures/two-boxes.jpg)

## What I'd love for somebody to figure out

**The big one: can it run without an AI?** Or at least without one while you play?

An AI is still needed to put the guide together, and to patch small issues in it. That's what the Companion is for. The rest already works without one: reading your save, checking the boxes, turning the page, telling you what you missed. So if a guide is written once, and a person who played the game checked it, everybody after that could use it for free, without an AI.

The app can already do that, you can read a finished guide from start to end without any AI. We just don't have good enough guides for it yet.

**A person can write that guide too.** If you write guides yourself, yours could go in here with your name on it, and it would go along with the player's save. Only you get to put yours in, nobody else can do that for you.

That would be an essential companion for people who love guides.

**Does it have to write at all?** Right now it writes the pages. It could also link you to the best part of somebody's guide, have you follow that to a point, and bring you back for the next one. Then the people who wrote it get the visit, and the AI doesn't have to rewrite anything. I'd love to see that one.

**Can two AIs split the work?** One that gets into more sites finds a good guide and reads it. Another one checks it against your save and tells you what it leaves out. You read the real guide. [The whole idea](https://github.com/breaking-it-with-style/guidethreader/issues/20).

**The rest:**

1. How does it know which guide to get its info from, when that guide can be wrong too? [What I tried so far](https://github.com/breaking-it-with-style/guidethreader/issues/3).
2. How do you get "turn left at the fountain" without watching hours of video for it?
3. How do you do any of that for a price a normal person would pay?
4. Can the tracker button really work, for any game?

If you just want the good part, take the tracker and leave the guide.

Got an idea for something new? That's welcome too.

## Made a tracker? Send it in

A tracker is a folder with two small files. Drop it in `trackers`, and it works on everybody's PC. One person makes it, everybody has it. [Part 6 and 7 of the manual](MANUAL.md#6-make-a-tracker-for-your-game) say how, and most of it is an AI doing the work while you check it.

Don't know what a pull request is? [Drag the files in here](https://github.com/breaking-it-with-style/guidethreader/issues/new?template=tracker-made.yml) and somebody will put it in for you. Please leave your own save out of it, there can be account numbers in there.

**Not making one?** [Ask for your game](https://github.com/breaking-it-with-style/guidethreader/issues/new?template=tracker-wanted.yml), or try the Spyro one on your own save and [tell me if it's right](https://github.com/breaking-it-with-style/guidethreader/issues/new?template=something-is-wrong.yml). [More ways to help](CONTRIBUTING.md).

**Just want to talk about it?** There's a [Discord](https://discord.gg/4XMC6UKAdE). Questions, half an idea, or you got stuck setting it up, all fine. It's brand new, so it might be quiet in there.

## What's not in here

- **An AI.** You bring your own. The piece that signs you in with ChatGPT is OpenAI's, and I can't put it in here. **Connect ChatGPT** gets it from them.
- **Trackers for other games,** anybody's saves, and the private notes.
- **My server setup.** The code that ran on it is in here (`app/own-server.mjs`), but how I set up that computer isn't.

## Where things are

<details>
<summary>Show the folders</summary>

| Folder | What's in it |
|---|---|
| `trackers/` | One folder per game. Drop new ones in here. |
| `guides/` | Finished guides people hand to each other. One file per game. |
| `samples/` | The sample pages in the demo |
| `app/` | The app: guides, trackers, the chat |
| `page/`, `base/` | The parts underneath: the page itself, logins, limits, database |
| `pictures/` | What you see on this page, and Jasper |
| `tests/` | What checks that nothing broke |
| `tools/` | Small tools: write a guide ahead, try out a tracker, make the manual, make the Windows zip |
| `data/` | Yours. Shows up when you start it, and never goes on GitHub. |

Every single file, with a line on what it does: [FILES.md](FILES.md).

</details>

## For the coders

| | |
|---|---|
| **Language** | JavaScript, in plain modules (`.mjs`). There's no TypeScript and nothing to build first. |
| **Runs on** | [Node 24](https://nodejs.org) or newer |
| **Packages** | None. There's no `npm install`. Everything comes with Node. |
| **Database** | SQLite, the one inside Node (`node:sqlite`). One file on your PC. |
| **The page** | Plain HTML, CSS and JavaScript. No React, no framework. |
| **How the page talks to the app** | One address, `POST /api` with `{"op": "...", ...}` |
| **Other languages** | One Python file that reads Word, Excel and PDF files you drop in. You only need Python for that. A bit of PowerShell for Windows. |
| **The AI** | Claude through Claude Code in the background (`claude -p`), or ChatGPT with OpenAI's own sign-in. On your own plan, no API key. |
| **A tracker** | One JavaScript function that gets the bytes of a save and gives back lists. Runs locked up: no network, no files. |
| **Size** | About 24,000 lines of app, 11,000 lines of tests |
| **Tests** | `node --test tests/*.test.mjs`. GitHub runs them on Windows, and checks that the app opens on Mac and Linux. |
| **License** | AGPL-3.0 |

Start with [AGENTS.md](AGENTS.md), it's for people too. Then [FILES.md](FILES.md). Every file says on its first line what it is.

## License

Copyright (C) 2026 breaking-it-with-style. [AGPL-3.0](LICENSE). In plain words: use it, change it, share it, all fine. If you give your version to other people or let them use it online, they get your code too, under the same license. If you figure it out, I want to see how.

It comes without any warranty. The game names, and the bits of game info in the sample pages and trackers, belong to whoever made the games. `node.exe` in the Windows download is Node's, with its own license next to it.

Not connected to Activision, Toys for Bob, Square Enix, Disney or anybody else whose game is mentioned.
