<div align="center">

<a href="https://github.com/breaking-it-with-style/game-guide-creator/releases/latest"><img src="pictures/banner.png" alt="Game Guide Creator. Reads your save, tells you what you missed, writes the guide around it."></a>

<h1>Game Guide Creator</h1>

[![Download for Windows](https://img.shields.io/badge/Download-for%20Windows-d9b36c?style=for-the-badge&labelColor=5b2430)](https://github.com/breaking-it-with-style/game-guide-creator/releases/latest)
[![Read the manual](https://img.shields.io/badge/Read-the%20manual-d9b36c?style=for-the-badge&labelColor=5b2430)](MANUAL.md)
[![Trackers wanted](https://img.shields.io/badge/Trackers-wanted-d9b36c?style=for-the-badge&labelColor=5b2430)](CONTRIBUTING.md)

![Tests](https://github.com/breaking-it-with-style/game-guide-creator/actions/workflows/tests.yml/badge.svg) ![License](https://img.shields.io/github/license/breaking-it-with-style/game-guide-creator?color=5b2430) ![Made with AI](https://img.shields.io/badge/made%20with-AI-5b2430)

[Read these first](#read-these-guides-first) · [What the words mean](#what-the-words-mean) · [Try it](#try-it) · [How it works](#how-it-works) · [Your games](#what-it-can-connect-to) · [What works](#what-works) · [What doesn't](#what-doesnt) · [What it costs](#three-versions-three-prices) · [Help out](#made-a-tracker-send-it-in)

</div>

This is the first thing I ever put on GitHub, and it's also the project that got me started with all of this. So it fits.

It's an app that reads your save file and writes you a walkthrough around it. Where you are, what you have, what you missed, one page at a time.

It has two halves. **The tracker** is a checklist that checks itself off: it reads your save and shows what you have and what you missed. **The guide** is a walkthrough an AI writes for you, page by page, for where you are in the game.

The tracker works really well. The guide doesn't, not well enough, and I'm putting it out here because I think somebody else might figure it out.

> **This was made with AI.** Pretty much all the code and most of the writing was done by ChatGPT/Codex, Gemini and Claude. I came up with it, told them what to build, played with it, and told them what was wrong. I'm a tech, not a programmer. If AI code isn't your thing, now you know before you clone it.

![A quick tour, with a made-up Spyro save](pictures/tour.gif)

**It's not here to replace guides,** or to take traffic away from the amazing people who write them. Without them there'd be nothing to read. It just pulls things together, so you have less homework and one nice place for your playthrough. The pages link back to where the info came from, so go visit them.

> [!IMPORTANT]
> **It doesn't do much without an AI, and there's none in here. You bring your own.** Without one there are no new guides, no chat and nobody to make a tracker for your game. All you'd have is the demo with its sample pages, and the trackers that are already made. Right now that's one: Spyro Reignited Trilogy. It's wired up for Claude Code, so you need a Claude plan that includes it, and it eats a lot of that plan. [What it costs](#three-versions-three-prices)

## Read these guides first

**Does one of these two have a guide for your game? Use that one. I would, before I'd ever open this app.**

- **[WoW-Pro](https://www.wow-pro.com/)** walks you through a whole game, step by step, and doesn't leave anything out.
- **[Zelda Dungeon](https://www.zeldadungeon.net/)** always lets you know where you are and what you're looking at.

They're the gold standard. Real people played those games, figured everything out and wrote it down for the rest of us, for free. Nothing this app ever wrote comes close.

They're also why it exists. They made me want more guides at their level. The way a guide is built in here, in order, place by place, nothing left out, I learned from them. It's meant for the games that don't have a guide like that. **It should never replace the ones that do.**

So thank you, to everybody who writes over there. They have nothing to do with this project, I'm just a fan.

## What the words mean

| Word | What it is |
|---|---|
| **Save** | The file your game writes so you can continue later. Everything in here starts with that file. |
| **Tracker** | A checklist that checks itself off. It reads your save and shows what you have, what you missed and where it is. Every game needs its own, because every game writes its save differently. |
| **Guide** | The walkthrough. An AI writes it page by page, for where you are right now. |
| **Companion** | The chat next to the guide. Ask it something, or tell it the page is wrong and it fixes the page. |
| **Helper** | A small program for people who run the app on a server. It sits on your gaming PC and sends your saves over. On one PC you don't need it. |

The rest of them, buttons included, are [in the manual](MANUAL.md#11-what-the-words-mean).

## Try it

**On Windows:** [download the zip](https://github.com/breaking-it-with-style/game-guide-creator/releases/latest), extract it, double-click **Open the demo**. That's it. No server, no sign-up, nothing to install. The demo doesn't need an AI either, its pages are already written.

| Double-click | What you get |
|---|---|
| **Open the demo** | A made-up player and three sample guides. Never goes online. |
| **Start** | Your own app, with your account, your games and your saves. Reads saves by itself, writes nothing until an AI is connected. |
| **Connect Claude** | Signs in your own Claude plan. **No AI, no guides.** |

**From the code:** get [Node 24](https://nodejs.org) and run `node phase4c/preview.mjs` for the demo or `node phase4c/my-pc.mjs` for your own.

**The [manual](MANUAL.md)** walks you through everything, no experience needed. There's a prettier one in the download, `manual.html`.

**Working on it with an AI?** Point it at [AGENTS.md](AGENTS.md). That has how it's built, what we tried and what we learned.

## How it works

![How it works](pictures/how-it-works.svg)

- **The app** runs on your PC. You create an account in it, and that's local: new computer, new account. Your saves and your guides stay on your PC too. When you add a game, it looks the game up online.
- **The tracker** reads your save. No AI in that, no cost.
- **Everything else** needs an AI: the guides, the chat, answers about your save. You bring your own. It's wired up for Claude Code, and in my opinion Claude has the best writing style for this. There's a spot to plug in something else.

I ran mine on a server at home with Cloudflare in front. You don't need any of that.

## What it can connect to

On Windows it finds your installed games by itself:

| | |
|---|---|
| **Launchers** | Steam, Epic Games, GOG, Ubisoft Connect, EA app, Battle.net and the Xbox app |
| **Other installed programs** | Pick it from the list of what's on your PC |
| **Not installed at all, just a folder** | Point it at the game's program (.exe). Indie games, unzipped games, emulators. |
| **Anything else** | Type the name. Any game, any platform, consoles too. |

So if it can't see your game, you can always add it yourself. A guide works for any of them. A tracker needs a save file on your PC and somebody who made a tracker for that game.

**The helper.** If the app runs on your gaming PC, all of this is built in. If it runs on a server, like mine did, the server can't see your games. That's what the helper was for: a small program on the gaming PC that tells the app which games are installed and sends it a copy of your save every time the game writes one. It only sends to your own server, and it never changes a save. You can read the guide on a laptop or a phone that way while you play on the PC. [More in the manual](MANUAL.md#the-helper).

## What works

**The trackers.** Point one at a save and it tells you what you're missing. That was the best part of the whole thing and it still is. The Spyro one in here has every gem in all three games, by location, not just a count.

![The tracker page](pictures/tracker.jpg)

```
Stone Hill, still to get:
  - Gems: 3 gems near the dragon Gavin, 1 m to the right
      2 green, 1 blue in 3 × chest. From arrival: 1 m to the right, 3 m lower.
```

It only reads, it never touches your save.

## What doesn't

**It can't tell who's wrong.** It only knows what people published. If two guides disagree it has no way to know which one is right, because it never played the game. So sometimes it just gave you bad info, and it sounded just as sure as when it was right. One site had an item at the wrong end of a map, so we did too. I made it check two sites for everything, but sites copy each other, so two can agree and both be wrong.

**It knows what's there, not how to get there.** It reads text. It never saw the place. You get "there's a chest in the courtyard" when what you need is which way to turn when you walk in.

**It eats tokens. A LOT of tokens.** The writing can be made good. The best pages came from having it look at videos, write, and then get checked by two more passes. One of those pages took 13 million tokens to read everything, over 593 rounds. For one page. Most of that is it re-reading the same stuff over and over. No normal plan survives a whole game of that.

**It loses the plot in long games.** It doesn't really have a memory, it has whatever you hand it again. A few chapters in, stuff starts slipping, and you don't notice because it still reads fine.

**The "Build tracker" button didn't do the job.** The app was supposed to make a tracker for any game by itself. What came out was too thin to use, so it's turned off in here. The dumb part is that Codex, Claude and even Google AI Studio all made good trackers when I just sat them down with a save and went back and forth. Making trackers isn't the problem. Doing it with one button is.

**Fixing it made it worse.** Every time a page was off, a new rule went in. After a while the rules were fighting each other and the pages read like a form.

**The interactive guide got all the love.** There are three modes. Interactive is the one with almost all the features. The other two are pretty bare.

**It's always a bit behind.** Saves only change when the game saves. If you die and reload the same save, some games give it no way to tell.

**The tests don't tell you if a guide is right.** There's over 400 of them and they pass. They passed when the guides were wrong too. They check that the app works, not that the chest is where it says.

**The code is a pile.** Around 36,000 lines, built in layers on top of older layers, in folders called `phase4`, `phase4b` and `phase4c`. It was made for two people and one home server.

## Three versions, three prices

I built the guide part three times. A "box" is a checkbox you click when you're done with something, and the app then looks at your save to see if you really are. The demo has real pages out of each one, mistakes and all.

| | What it's like | What it cost me |
|---|---|---|
| **1. Step list** | A box on every step. Lightest, but always something breaking. | About $1.50 an hour |
| **2. Two boxes** | Two boxes on a page. Best trade. | About $0.60 to $1.75 a page |
| **3. The book** | Whole game written before you play. Reads the best by far. | About $28 to $39 a page |

That's from how I play, at API prices. Yours could be way cheaper, or if you're hardcore, way more. [More on that here](versions/README.md).

![Version 2, checking the save](pictures/two-boxes.jpg)

## What I'd love for somebody to figure out

1. How do you know which source is right without playing the game? The best answer we found was the game's own files. They don't lie. But that's work for every single game.
2. How do you get "turn left at the fountain" without watching hours of video for it?
3. How do you do any of that for a price a normal person would pay?
4. Can the tracker button really work, for any game?

If you just want the good part, take the tracker and leave the guide.

New features are welcome too, not just fixes.

## Made a tracker? Send it in

A tracker is a folder with two small files. Drop it in `trackers`, and it works on everybody's PC. One person makes it, everybody has it. [Part 6 and 7 of the manual](MANUAL.md#6-make-a-tracker-for-your-game) say how, and most of it is an AI doing the work while you check it.

Don't know what a pull request is? [Drag the files in here](https://github.com/breaking-it-with-style/game-guide-creator/issues/new?template=tracker-made.yml) and somebody will put it in for you. Please leave your own save out of it, there can be account numbers in there.

**Not making one?** [Ask for your game](https://github.com/breaking-it-with-style/game-guide-creator/issues/new?template=tracker-wanted.yml), or try the Spyro one on your own save and [tell me if it's right](https://github.com/breaking-it-with-style/game-guide-creator/issues/new?template=something-is-wrong.yml). [More ways to help](CONTRIBUTING.md).

## What's not in here

- **An AI.** You bring your own. The ChatGPT sign-in I used is left out, its license doesn't allow sharing it like this.
- **Trackers for other games,** anybody's saves, and the private notes.
- **My server setup.** The code that ran there is in here (`phase4c/private-dev.mjs`), the machine around it isn't.

## Where things are

| Folder | What's in it |
|---|---|
| `trackers/` | One folder per game. Drop new ones in here. |
| `versions/` | The sample pages and what each version cost |
| `phase4c/` | The app: guides, trackers, the chat, the tests |
| `phase4b/`, `phase4/`, `guide/`, `spec/` | Older layers it still stands on: logins, limits, database |
| `tools/` | Small tools: try out a tracker, make the manual, make the Windows zip |
| `data/` | Yours. Shows up when you start it, and never goes on GitHub. |

Plain Node and SQLite, no framework.

## License

Copyright (C) 2026 breaking-it-with-style. [AGPL-3.0](LICENSE). In plain words: use it, change it, share it, all fine. If you give your version to other people or let them use it online, they get your code too, under the same license. If you figure it out, I want to see how.

It comes without any warranty. The game names, and the bits of game info in the sample pages and trackers, belong to whoever made the games. `node.exe` in the Windows download is Node's, with its own license next to it.

Not connected to Activision, Toys for Bob, Square Enix, Disney or anybody else whose game is mentioned.
