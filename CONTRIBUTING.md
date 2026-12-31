# Want to help?

You don't have to be a programmer. I'm not one either. AI code is fine here, that's how all of this got made. Just test it before you send it.

**This needs outside testing and building to be complete.** I only have so many games, and other people are going to have other ideas. Trying it and telling me how it went is just as useful as code. [Where I want it to go](THE-THREE-BUILDS.md#where-i-want-this-to-go).

A **tracker** is a checklist that checks itself off: it reads a game's save and shows what you have, what you missed and where it is. Every game needs its own, so there's always one to make.

## How much time do you have?

| How much time | What you can do |
|---|---|
| **5 minutes** | [Ask for a game](https://github.com/breaking-it-with-style/guidethreader/issues/new?template=tracker-wanted.yml), so whoever wants to make a tracker knows what people play |
| **10 minutes** | Try the Spyro tracker on your own save and [say if it's right](https://github.com/breaking-it-with-style/guidethreader/issues/new?template=something-is-wrong.yml). "It said 3 gems left and it was right" helps too. |
| **An hour or two** | Try the guide with a game you're playing and [tell me how it did](https://github.com/breaking-it-with-style/guidethreader/issues/new?template=something-is-wrong.yml): which build, which game, what was right and what was wrong. This one needs your own ChatGPT or Claude plan, and it eats a lot of it. |
| **An evening** | [Make a tracker for your game](MANUAL.md#6-make-a-tracker-for-your-game). An AI does most of the typing, you check it against your game. |
| **You're way too deep into this already** | [Figure out one of the big ones](README.md#what-id-love-for-somebody-to-figure-out) |

Not sure where to start? Ask in the [Discord](https://discord.gg/4XMC6UKAdE). For something that's broken, an issue is better, those don't get lost.

## Sending in a tracker

1. Press **Fork** at the top of the page. That makes your own copy of this project.
2. In your copy, put your folder in `trackers`. It has `reader.js` and `tracker.json` in it. [Part 7 of the manual](MANUAL.md#7-put-a-tracker-in-the-app) says what goes in them.
3. Press **Contribute**, then **Open pull request**. Fill in what it asks.

Never done that? No problem, neither had I. [Open an issue](https://github.com/breaking-it-with-style/guidethreader/issues/new?template=tracker-made.yml), drag the two files in, and somebody will put it in for you. Your name goes with it.

**What makes a good one:** it says what's missing and where it is. It only says what the save really shows. And you tried it: you played ten minutes, saved, and it changed the right way.

## Sending in a guide

Got a whole guide? Those go into the [newest build](https://github.com/breaking-it-with-style/guidethreader), not this one. Put it in the `guides` folder there, one `.json` file per game, and send it in the same way.

- **You wrote it yourself?** Even better. Your name goes on it, and it stays yours.
- **An AI wrote it?** Say so. Play it first, or at least a few pages of it, and leave the line with the sources in.
- **Somebody else wrote it?** Then it's not yours to send. Ask them, or link to it.

## Four rules

- **Never put your save file in here.** There can be account numbers in it.
- **Nothing for online games or anti-cheat.** These only read, and only single player stuff.
- **Don't copy other people's guides.** Learn from them, link to them, and say thank you in [THANKS.md](THANKS.md).
- **Say when an AI wrote it.** Nobody's mad about that here. People get mad when you hide it.

By sending something in you're okay with it being under the same license as the rest, [AGPL-3.0](LICENSE).

## Changing the app itself

[AGENTS.md](AGENTS.md) has how it's built, for you or for your AI, and [FILES.md](FILES.md) says what every file does. Run `node --test tests/*.test.mjs` before you send it. GitHub runs them again when you open the pull request.
