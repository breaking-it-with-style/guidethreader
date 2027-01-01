# The three builds

> **First things first:** if [WoW-Pro](https://www.wow-pro.com/) or [Zelda Dungeon](https://www.zeldadungeon.net/) has your game, use theirs. They're the gold standard and none of these three builds comes close, and none of them is meant to replace a guide somebody wrote. [Why I say that](README.md#read-these-guides-first).

I always wanted the same thing: a guide that goes along with you while you play. I tried it three times, and every time I threw out most of the guide code and started over with a different idea.

Trackers, accounts, adding games and connecting your AI work the same in all three. I put the later fixes into the old ones too, so you're comparing the guides and not the bugs.

| | A. Whole pages | B. Step list | C. Written ahead |
|---|---|---|---|
| **The idea** | Give the AI everything and let it write a real page | Send as little as you can, all the time | Do all the work once, before anybody plays |
| **What the AI reads** | Your whole save, for every page | Only what changed since last time | Websites, videos and its own notes, for days |
| **What you get** | A full page for where you are | Steps, each with a box, always a few ahead of you | A whole guide, all of it ready before you start |
| **What gets the next part written** | You get near the end of the page, or ask for it | Almost anything: running low on steps, going somewhere else, dying | Nothing. It's all written before you play. |
| **Good** | It really knew what I had. | The cheapest one. Goes where you go. | The nicest to read. Free once it's written. |
| **Bad** | Expensive | Too many boxes, and they kept breaking | Really expensive |
| **What it cost me** | **About $4.80 a page**, from $0.44 to $7.99 | **About $1.50 an hour** | **About $28 to $39 a page**, once |
| **Game it ran on** | Kingdom Hearts III | Kingdom Hearts III | Crisis Core Reunion |
| **Get it** | [Code](https://github.com/breaking-it-with-style/guidethreader/tree/whole-pages) · [Download](https://github.com/breaking-it-with-style/guidethreader/releases/tag/whole-pages-v0.1.3) | [Code](https://github.com/breaking-it-with-style/guidethreader/tree/step-list) · [Download](https://github.com/breaking-it-with-style/guidethreader/releases/tag/step-list-v0.1.3) | [Code](https://github.com/breaking-it-with-style/guidethreader) · [Download](https://github.com/breaking-it-with-style/guidethreader/releases/latest) |

## A. Whole pages

![Whole pages](pictures/whole-pages.jpg)

You say where you are, it reads your complete save, looks things up and writes a page. Finish that one, ask for the next.

It was right a lot, because it saw everything. It even told me which party member was low on health. The problem is that a save is huge. When I took a break, it had to read all of it again. That happened on 16 of 27 pages, and those were about 760,000 tokens and $7.22 each. The other 11 went on where it left off and were about $1.27.

## B. Step list

![Step list](pictures/step-list.jpg)

This one has no pages, just steps. The app looks at your save by itself, checks off what it can see you did, and only tells the AI what changed. The AI keeps a few steps ready ahead of you.

30.5 hours, 352 steps, $44.62. That's by far the cheapest. But the boxes kept going wrong. Some checked too early, some didn't check at all, and I got steps for places I already left.

## C. Written ahead

![A page that was written ahead](pictures/the-book.jpg)

The AI writes the whole guide before you start. It reads what people wrote, looks at pictures from videos to see the way, writes a page, checks it two more times, and then cuts what's too long. When you play, the app only turns the pages. You don't have to wait, and it doesn't cost anything anymore.

It's the nicest to read, but it's still an AI that never played the game. The sample page comes almost completely from one person's walkthrough videos, [Krow's Graveyard](https://www.youtube.com/@krowsgraveyard). Without those there wouldn't be a page. [Everybody else who's in there](THANKS.md).

It's also 13 million tokens for one page, and that game was planned at 58 pages.

### Two boxes that don't really do anything anymore

You'll see two checkboxes on every page, one in the middle and one at the end. In this build they're mostly leftovers.

They're from the version right before this one, where the AI wrote the guide **while you played**. Back then they did a lot more:

| Box | What it was for |
|---|---|
| **In the middle:** "I'm here and got everything above" | Checked your save, then told the AI to start on the next page, so it was done before you got there |
| **At the end:** "I finished this page" | Opened that page |

This build doesn't work like that. The whole guide gets written out in full before you start. So there's no next page to write. They still tell you what you missed when you check them, and the last one turns the page.

They only matter when your game doesn't have a finished guide. Then the AI writes page by page while you play, and the middle box is what tells it to go. That was about $0.60 to $1.75 a page.

## Why I kept changing it

**From whole pages to the step list: the price.** It read the whole save again every time I came back from a break. So the next one only got told what changed.

**From the step list to two boxes: the bugs.** I only wanted the boxes so I could see it was tracking something. But the whole guide ended up running on them. Every box could make something happen, and in every new game something else broke: two checking at once, checked ones coming off again, pages in the wrong order, new steps getting written that I never asked for. It went back to the AI 60 times for 352 steps. So I cut it down to two boxes on a page: one that gets the next page written, one that opens it. Only two things that can go wrong, and I decide when it writes.

The steps also don't change while you're reading them anymore. Once a page is written it stays like that. Only the numbers in its tables keep counting.

**From writing as you play to writing ahead: how it reads.** The pages were right, but boring to read. The AI can't make a good page in a few minutes while somebody's waiting for it. So now it gets all the time it needs, before you play. That's also why the two boxes don't have much left to do.

## Yours will cost something else

They're from one person playing his way, on Claude Opus 5.5 and 5.6, and it's what I would've paid for every token. I used a normal plan, so nobody sent me a bill for that.

Yours could be a lot cheaper or a lot worse:

- **How much you play.** A few evenings a week is nothing. Twelve hours a day is a lot.
- **How fast you play.** Running through areas means more pages per hour.
- **What you ask for.** 100% needs way more looking up than just the story.
- **How often you stop.** Every time you come back after about an hour, the AI has to read your whole save again.
- **Which AI.** Prices and models change all the time.

## Which one I'd start from

The third. If you can get pages like that for the price of the step list, you did what I couldn't. And if a person already wrote a good guide for that game, leave the AI off and read theirs.

## Where I want this to go

Ideally we work on this as a community, take the best of all three and make one solid version. I can't do that alone. I only have so many games, and other people are going to have other ideas. It needs a lot of fresh eyes.

If you tried one of them, tell me which one, with what game, and what worked and what didn't. You don't have to try all three. The [Discord](https://discord.gg/4XMC6UKAdE) is the easiest place for it, or [open an issue](https://github.com/breaking-it-with-style/guidethreader/issues/new?template=something-is-wrong.yml).
