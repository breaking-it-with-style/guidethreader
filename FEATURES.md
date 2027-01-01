# Everything it does

*An AI typed this list, from what I told it and from the code.*

It's a lot, so it's folded up. **Click what you want to know about, skip the rest.** For every feature it says what it does, when, and why it's there.

New here? Read [what the words mean](README.md#what-the-words-mean) first.

## The short version

| | A. Whole pages | B. Step list | C. Written ahead |
|---|:---:|:---:|:---:|
| Trackers and checklists | ✔ | ✔ | ✔ |
| Finds your games | ✔ | ✔ | ✔ |
| The Companion | ✔ | ✔ | ✔ |
| Companion fixes only the step you mean |  | ✔ | ✔ |
| Can put that step back |  | ✔ | ✔ |
| Sources on every page | ✔ | ✔ | ✔ |
| Your own ChatGPT or Claude | ✔ | ✔ | ✔ |
| Boxes | one on each step | one on each step | two on a page |
| Who checks the boxes | you | the app and you | you, and the app says what's missing |
| Pages change while you play | no | **yes** | no |
| Tables that count along |  |  | ✔ |
| Whole guide written before you play |  |  | ✔ |
| Reads a finished guide without an AI |  |  | ✔ |

## In all three builds

<details>
<summary><b>Reading your save</b></summary>

No AI in any of this. It works the same in all three builds, and it costs nothing.

| | What | When | Why |
|---|---|---|---|
| **Tracker** | Shows what you have, what you missed and where it is | A few seconds after your game saves | So you never have to check things off yourself. Every game needs its own tracker, because every game saves differently. |
| **Checklists** | Every collectible and side thing in lists, with counts | Any time, under **Checklists** | "63 of 66" doesn't tell you which three you're missing |
| **Progress audit** | Only what you missed so far | Any time, in the bar on the left | For when you don't want a walkthrough, just the leftovers |
| **Reading the running game** | A few trackers can look at the game while it runs, not only at the save | While you play, only with a tracker that can do it | Saves only change when the game saves. It only looks, never changes anything. Not for online games. |
| **Shared trackers** | A folder in `trackers/` works for everybody who has it | When the app starts | One person makes it, everybody has it |
| **Build tracker button** | Was supposed to make a tracker for any game by itself | **Turned off** | Those trackers were missing too much. Making one in a chat with an AI works. [How to](MANUAL.md#6-make-a-tracker-for-your-game) |

</details>

<details>
<summary><b>Adding a game</b></summary>

Same in all three.

| | What | When | Why |
|---|---|---|---|
| **Find installed games** | Lists what's on your PC: Steam, Epic, GOG, Ubisoft, EA, Battle.net, Xbox app | When you press **Add a game**. Windows only. | So you don't have to type it |
| **Pick the program yourself** | Point it at any .exe | When your game isn't in the list | Indie games, unzipped games, emulators |
| **Type a name** | Works for any game on any platform | Always, also on Mac and Linux | A guide doesn't need the game on this PC. A tracker does need a save. |
| **Setup chat** | The Companion asks what you want before it writes: what you're after, what to leave out, how much detail, spoilers. It looks up what your game has first, so it asks about the right things. | When you start a guide. You can skip it. Not with a guide that was written ahead, that one's the same for everybody. | A story run and a 100% run need different guides, and nobody should have to read about stuff they don't care for |
| **Run settings** | What came out of that chat, as a list. The AI is told to keep to it on every page. | You can read it any time, and change it by telling the Companion | So you don't have to repeat yourself |
| **More than one run** | Same game again, with its own guide and progress | **Manage adventure**, **Start another run** | Your first run stays the way it is |
| **Start over, rename, delete** | What it says. Deleting a guide keeps the tracker. | **Manage adventure** |  |

</details>

<details>
<summary><b>The guide</b></summary>

The three kinds of walkthrough. Interactive got all the love, the other two are pretty bare.

| | What | When | Why |
|---|---|---|---|
| **Interactive walkthrough** | Goes along with you, one page after the other | While you play | This is what the whole thing is about, and it's what's different in the three builds. See below. |
| **Complete walkthrough** | Everything written out, chapter by chapter | When you want to read ahead. The AI writes it first. | For people who want it all at once |
| **Free play & audit** | No route, it only tells you what's left | When you just want to run around |  |

</details>

<details>
<summary><b>The Companion</b></summary>

The chat next to the guide. Needs an AI, so every message uses your plan.

| | What | When | Why |
|---|---|---|---|
| **Ask something** | Answers about the game, with your save in mind | Any time | So you don't have to leave the game and search |
| **Fix the page** | Say what's wrong and it changes that part of the page | Whenever a page is off | The AI gets things wrong, and you're the one who can see it |
| **Adventure memory** | What it remembers about your run. You can read it and correct it. | It saves things as you talk | An AI forgets everything unless you tell it again |
| **Guide customizations** | Standing instructions, like "always tell me the level first" | You set them once | So you don't repeat yourself |
| **Drop in a file** | Notes, a spreadsheet, a PDF, a Word file | Any time. Needs Python on your PC for some kinds. | If you have your own list or plan, it can go by that |

</details>

<details>
<summary><b>Sources, pictures and videos</b></summary>

Other people made these. The app links to them and doesn't keep a copy.

| | What | When | Why |
|---|---|---|---|
| **Links to the sources** | Every page names the sites it was looked up on | On every page | They did the work, so they should get the click |
| **Checking the links** | Opens the linked page and looks if it's really about that thing | While a page is written | AIs make up links |
| **Pictures** | Shows a site's own picture of the thing, straight from that site | Where a step links to a page that has one | Easier to find a chest when you've seen it |
| **Video moments** | A link to the exact second in a video | Only for games where somebody collected the videos first. There's no such list in here. | Nobody wants to search a two hour video for one chest |
| **Maps** | Shows a map and lets the AI look at it | Same: only if there are maps for that game. None in here. |  |

</details>

<details>
<summary><b>Accounts, AI and the rest</b></summary>

Same in all three.

| | What | When | Why |
|---|---|---|---|
| **Your account** | A name and a password, only on your PC | The first time you start it | So two people on one PC don't mix up their guides. New computer, new account. |
| **Connect ChatGPT** | Signs in with your own ChatGPT plan | You double-click it once | I can't put my login in here, but you can use yours. [Click by click](MANUAL.md#with-chatgpt) |
| **Connect Claude** | Basically the same thing as signing in with ChatGPT. It uses your own Claude plan, so you don't need an API key. Claude Code runs in the background where you don't see it, that's what "headless" means. | You double-click it once | Same reason. [Click by click](MANUAL.md#with-claude) |
| **The helper** | Finds your games and sends copies of your saves | Built in. You only install it when the app runs on another computer. | That other computer can't see your saves. [More](README.md#do-i-need-to-install-the-helper) |
| **The demo** | A made-up player, sample pages and a pretend AI | Whenever you want to look around | Never goes online, can't break anything |
| **Pack for a bug report** | Makes a small zip with the app the way it is on your PC and what the black window said. Your account, guides, saves and AI sign-in stay out. | When something's broken and you want to report it | What the app said isn't always enough to see what's wrong. [How to report a bug](README.md#found-a-bug) |

</details>

## What's different in each build

Same app around it, completely different guide inside. What they cost and why I kept changing it: [The three builds](THE-THREE-BUILDS.md).

<details>
<summary><b>A. Whole pages</b></summary>

The AI gets your whole save and writes one full page.

| | What | When | Why |
|---|---|---|---|
| **A full page** | Written for exactly where you are and what you carry | You ask for it, or press **Next page ›** | It sees everything, so it's right more often |
| **Next page in the background** | Starts on the next page while you finish this one | When all boxes but one are checked, or you've been at the end of the page for a while | So you don't sit there waiting |
| **A box on each step** | You check it, so you know where you were | Whenever you did something | They're yours. The app only compares them with your save. |
| **Missed on the way** | The next page starts with what you skipped | When a new page is written | So you can still go back for it |
| **I'm stuck** | Tells the AI you can't get past this spot | You press it |  |

</details>

<details>
<summary><b>B. Step list</b></summary>

No fixed pages. A list of steps that stays a bit ahead of you.

| | What | When | Why |
|---|---|---|---|
| **Steps ahead of you** | The AI adds more when you run low | When fewer than 5 are left, when you go somewhere else, after some deaths, or when you ask | Only what changed gets sent, that's why it's cheap |
| **Boxes that check themselves** | The app sees in your save that you did it | After every save | Nice when it works. It broke all the time. |
| **Steps that open again** | Checked ones come back when you load an older save | After a death | You have to do them again |
| **I'm stuck** | Tells the AI you can't get past this spot | You press it |  |

</details>

<details>
<summary><b>C. Written ahead</b></summary>

The whole guide is there before you start. If your game doesn't have one, the AI writes page by page while you play.

| | What | When | Why |
|---|---|---|---|
| **Write a whole guide** | The AI plans the game, looks things up, writes the pages, checks them two more times, and cuts what's too long | Before you play. You start it yourself, and it asks first. | A page needs more time than anybody wants to wait for while playing |
| **Reads without an AI** | Turns the pages of a finished guide | Whenever there's one, yours or one in `guides/` | It's free, and you don't have to connect anything |
| **The box in the middle** | Looks at your save and says what's missing | You check it when you get there | If the guide is written as you play, this is also what gets the next page written. If it's written ahead, there's nothing left to write. |
| **The box at the end** | Opens the next page | You check it when you're done | So the page doesn't change while you're still on it |
| **Boxes that come off** | The ones you checked after your last save | When you die and load it | You're back there, so the page is too |
| **Something off?** | Goes to the Companion with that part of the page | You press it | Quicker than explaining where you are |
| **Tables that count along** | "Have 3 of 8" goes up by itself | After every save | No AI needed for counting |
| **Looking at videos** | Takes small pictures out of a video to see which way to go | Only if you say yes when it asks | YouTube's terms don't allow downloading without permission, so it's off until you decide |

</details>

## What it doesn't do

- **It doesn't replace a guide somebody wrote.** [Look there first](README.md#read-these-guides-first).
- **It never changes your save.** It reads a copy.
- **Nothing for online games or anti-cheat.**
- **It can't tell if the guide it got something from is wrong.** Then your page is wrong too, and it sounds just as sure.

Want to know which file does what? [FILES.md](FILES.md).
