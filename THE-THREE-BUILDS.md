# The three builds

> **First things first:** if [WoW-Pro](https://www.wow-pro.com/) or [Zelda Dungeon](https://www.zeldadungeon.net/) has your game, use theirs. They're the gold standard and none of these three builds comes close, and none of them is meant to replace a guide somebody wrote. [Why I say that](README.md#read-these-guides-first).

Same goal every time: a guide that fits around somebody who's in the middle of playing. But these aren't three settings of one app. Each one was built on its own idea, and most of the guide code got thrown out in between.

Trackers, accounts, adding games and connecting your AI work the same in all three. I put the later fixes into the old ones too, so you're comparing the guides and not the bugs.

| | 1. Whole pages | 2. Step list | 3. Written ahead |
|---|---|---|---|
| **The idea** | Give the AI everything and let it write a real page | Send as little as you can, all the time | Do all the work once, before anybody plays |
| **What the AI reads** | Your whole save, for every page | Only what changed since last time | Websites, videos and its own notes, for days |
| **What you get** | A full page for where you are | Steps, each with a box, always a few ahead of you | A whole guide, all of it ready before you start |
| **What gets the next part written** | You get near the end of the page, or ask for it | Almost anything: running low on steps, going somewhere else, dying | Nothing. It's all written before you play. |
| **Good** | Accurate. It really knew what I had. | Lightest. Follows you around. | Reads the best of the three. Free once it's written. |
| **Bad** | The price | So many boxes, so many ways to break | Look at the price |
| **What it cost me** | **About $4.80 a page**, from $0.44 to $7.99 | **About $1.50 an hour** | **About $28 to $39 a page**, once |
| **Game it ran on** | Kingdom Hearts III | Kingdom Hearts III | Crisis Core Reunion |
| **Get it** | [Code](https://github.com/breaking-it-with-style/guidethreader/tree/whole-pages) · [Download](https://github.com/breaking-it-with-style/guidethreader/releases/tag/whole-pages-v1.0) | [Code](https://github.com/breaking-it-with-style/guidethreader/tree/step-list) · [Download](https://github.com/breaking-it-with-style/guidethreader/releases/tag/step-list-v1.0) | [Code](https://github.com/breaking-it-with-style/guidethreader) · [Download](https://github.com/breaking-it-with-style/guidethreader/releases/latest) |

## 1. Whole pages

![Whole pages](pictures/whole-pages.jpg)

You say where you are, it reads your complete save, looks things up and writes a page. Finish that one, ask for the next.

It was right a lot, because it saw everything. It even told me which party member was low on health. The problem is that a save is huge. When I took a break, it had to read all of it again. That happened on 16 of 27 pages, and those were about 760,000 tokens and $7.22 each. The other 11 went on where it left off and were about $1.27.

## 2. Step list

![Step list](pictures/step-list.jpg)

This one turned it around. No pages, just steps. The app looks at your save by itself, checks off what it can see you did, and only tells the AI what changed. The AI keeps a few steps ready ahead of you.

30.5 hours, 352 steps, $44.62. By far the cheapest. But every box is something that can go wrong. Boxes that checked too early, boxes that didn't check at all, steps for a place I already left.

## 3. Written ahead

![A page that was written ahead](pictures/the-book.jpg)

The AI writes the whole guide before you start. It reads what people wrote, looks at stills from videos to see the way, writes a page, two more AI passes check it, and then it cuts what's too long. When you play, the app only turns pages. No waiting, and it doesn't cost anything anymore.

It reads the best of the three, and it's still an AI that never played the game. The sample page leans almost completely on one person's walkthrough videos, [Krow's Graveyard](https://www.youtube.com/@krowsgraveyard). Without those there wouldn't be a page. [Everybody else who's in there](THANKS.md).

It's also 13 million tokens for one page, and that game was planned at 58 pages.

### Two boxes that don't really do anything anymore

You'll see two checkboxes on every page, one in the middle and one at the end. They look important. In this build they're mostly leftovers.

They're from the version right before this one, where the AI wrote the guide **while you played**. Back then they ran the whole thing:

| Box | What it was for |
|---|---|
| **In the middle:** "I'm here and got everything above" | Checked your save, then told the AI to start on the next page, so it was done before you got there |
| **At the end:** "I finished this page" | Opened that page |

This build doesn't work like that. The whole guide gets written out in full before you start. So there's no next page to write, and nothing for the boxes to kick off. They still tell you what you missed when you check them, and the last one turns the page. That's all.

They only go back to work when your game doesn't have a finished guide. Then the AI writes page by page while you play, and the middle box is what tells it to go. That was about $0.60 to $1.75 a page.

## Why I kept changing it

**From whole pages to the step list: the price.** It read the whole save again every time I came back from a break. So the next one only got told what changed.

**From the step list to two boxes: the bugs.** I only wanted the boxes so I could see it was tracking something. But the whole guide ended up running on them. Every box could set something off, and every new game broke them in a new way: two checking at once, checked ones coming off again, pages in the wrong order, new steps getting written that I never asked for. It went back to the AI 60 times for 352 steps. So I cut it down to two boxes on a page: one that gets the next page written, one that opens it. Only two things that can go wrong, and I decide when it writes.

The steps also don't change under your nose anymore. Once a page is written it stays like that. Only the numbers in its tables keep counting.

**From writing as you play to writing ahead: how it reads.** The pages were right but a little dead. The AI can't make a good page in a few minutes while somebody's waiting for it. So now it gets all the time it needs, before you play. That's also why the two boxes don't have much left to do.

## Don't take those numbers as a price tag

They're from one person playing his way, on Claude Opus 5.5 and 5.6, at what the API would've charged. I used a normal plan, so nobody sent me a bill for that.

Yours could be a lot cheaper or a lot worse:

- **How much you play.** A few evenings a week is nothing. Twelve hours a day is another story.
- **How fast you play.** Running through areas means more pages per hour.
- **What you ask for.** 100% needs way more looking up than just the story.
- **How often you stop.** Every time you come back after about an hour, the AI reads your save from scratch.
- **Which AI.** Prices and models change all the time.

## Which one I'd start from

The third. If you can get pages like that for the price of the step list, you did what I couldn't. And if a person already wrote a good guide for that game, leave the AI off and read theirs.
