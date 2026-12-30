# The three versions

Same app, three tries at the same problem: how do you write a guide around somebody who's in the middle of playing? The demo has a real page out of each one. They're the pages I actually got, mistakes and all. I only took out the pictures from other sites and a line or two that was private.

| | 1. Step list | 2. Two boxes | 3. The book |
|---|---|---|---|
| **Game it ran on** | Kingdom Hearts III | Spyro, Crisis Core and others | Crisis Core Reunion |
| **How it goes** | Every step has its own box. The save ticks most of them for you. The AI keeps adding steps ahead of you. | A page has two boxes. Check the middle one, the next page gets written. | The whole game gets written before you play. The box just turns the page. |
| **Good** | Lightest. Follows you around. | Best trade. Calm to read, and it checks your save. | Reads the best by far. Doesn't cost a thing once it's written. |
| **Bad** | So many boxes, so many ways to break | Pages are right but a little dead | Look at the price |
| **What it cost me** | **About $1.50 an hour** ($44.62 for 30.5 hours, 352 steps) | **About $0.60 to $1.75 a page** | **About $28 to $39 a page.** That game was planned at 58 pages. |
| **The code** | `live-guide.mjs`, `live-steps.mjs` | `boxed-guide.mjs`, `page-boxes.mjs` | `guide-book.mjs`, `author-voice.mjs`, `tools/server/write-guide-book.mjs` |

## Don't take those numbers as a price tag

They're from one person playing his way, on Claude Opus 5.5 and 5.6 at what the API would've charged. I used a normal plan, so nobody sent me a bill for that.

Yours could be a lot cheaper or a lot worse:

- **How much you play.** A few evenings a week is nothing. Twelve hours a day is another story.
- **How fast you play.** Running through areas means more pages per hour.
- **What you ask for.** 100% needs way more looking up than just the story.
- **How often you stop.** Every time you come back after about an hour, the AI reads your save from scratch. That was about a third of what version 1 cost.
- **Which AI.** Prices and models change all the time.

## Which one I'd start from

Version 2 for how it works, version 3 for how it reads. If you can get version 3's writing at version 2's price, you did what I couldn't.
