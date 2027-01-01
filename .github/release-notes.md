**This is the third way I tried it: Written ahead.** The AI does all the work before you play. It looks everything up, writes the whole guide and checks it two more times. When you play, you just turn the pages.

**New in 0.1.3:** **Pack for a bug report.** If something breaks, double-click it. It makes a small zip you can post on the [Discord](https://discord.gg/4XMC6UKAdE) or here, so we can see what went wrong. Your account, guides, saves and AI sign-in stay out of it. [How it works](https://github.com/breaking-it-with-style/guidethreader/blob/main/README.md#found-a-bug). The guides and trackers are the same as in 0.1.2.

### What's in this one

- **Write a whole guide.** Double-click it, type the game's name, and the AI writes the guide ahead of time. It needs Claude.
- **A finished guide works without an AI.** You can also give yours to somebody else, it's one file.
- **Two boxes on a page.** The one in the middle looks at your save and tells you what you missed. The one at the end opens the next page.
- **Tables that count by themselves.** "Have 3 of 8" goes up when your game saves.
- **No finished guide for your game?** Then it writes one page at a time while you play.
- **Two sample guides** in the demo: Crisis Core Reunion (written ahead) and Spyro (written while playing).

### Good and bad

- **Good:** the best writer of the three, and free once it's written.
- **Bad:** writing it is really expensive. It was about $28 to $39 a page for me, and one page took 13 million tokens.

### How I felt about it

This is the best writer of the three. The pages before this were right a lot, but boring to read.

Then I saw what it takes. One program was eating half of my plan, for one game. That's insane, so I stopped it, and that guide never got finished.

It also still never played the game. Good writing doesn't help when it sends you to the wrong room.

### The three downloads are not the same

They're three different ways of doing it. The app around it is the same, trackers included, but the guide part works completely different in each one. At some point it'll probably be one download.

| Download | How the guide works | What it cost me |
|---|---|---|
| [A. Whole pages](https://github.com/breaking-it-with-style/guidethreader/releases/tag/whole-pages-v0.1.3) | One full page at a time, from your whole save | About $4.80 a page |
| [B. Step list](https://github.com/breaking-it-with-style/guidethreader/releases/tag/step-list-v0.1.3) | A list of steps that grows while you play | About $1.50 an hour |
| **C. Written ahead** (this one) | The AI writes the whole guide before you play | About $28 to $39 a page, once |

You don't get a bill for that, it comes out of your normal ChatGPT or Claude plan. [More on all three](https://github.com/breaking-it-with-style/guidethreader/blob/main/THE-THREE-BUILDS.md).

### In all three

- **The Spyro Reignited tracker.** It reads your save and tells you every gem you missed, and where it is. No AI needed.
- **Your own account, your games and your saves,** all on your own PC.
- **Connect your own ChatGPT or Claude plan.** [Click by click](https://github.com/breaking-it-with-style/guidethreader/blob/main/MANUAL.md#8-connect-your-ai). There's no AI in here, and without one it can't write anything.

### Before you download

**AI wrote the code.** Pretty much all of it, with ChatGPT/Codex, Gemini and Claude. If AI code isn't your thing, no hard feelings. Now you know before you download it.

**It's early and it's not done.** That's why it's a 0.1.3. [What doesn't work yet](https://github.com/breaking-it-with-style/guidethreader/blob/main/README.md#what-doesnt), and that's also where it says what was never tried.

**If [WoW-Pro](https://www.wow-pro.com/) or [Zelda Dungeon](https://www.zeldadungeon.net/) has a guide for your game, use theirs.** People made those, and this doesn't replace them.

### How to get it

**Windows:** download `GuideThreader-C-Written-ahead-Windows.zip` below, right-click it, **Extract All**, then double-click **Open the demo**. Nothing to install.

Windows might say it doesn't know this program. It isn't signed, signing costs money. If you're okay with that, click **More info**, then **Run anyway**. Everything in there is plain text you can read, except the pictures and `node.exe`, which is [Node](https://nodejs.org).

**Mac or Linux:** take the source code and see part 2 of the [manual](https://github.com/breaking-it-with-style/guidethreader/blob/main/MANUAL.md).
