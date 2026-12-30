# Spyro Reignited Trilogy tracker

This reads your save from the PC version and tells you what you're still missing in all three games, and where it is. It lists every single gem, because the last few in a level are the ones that take forever to find.

It's finished, so you can use it as an example for your own. Claude wrote it in a chat, and a person checked it against the game and real saves. The app's "Build tracker" button didn't make this one.

This is a fan project. It has nothing to do with Activision or Toys for Bob, and there are no game files in here. The names and distances were taken from an installed copy.

## Use it

In the app: [part 5 of the manual](../../MANUAL.md#5-check-your-own-spyro-save). Without the app, type one of these in a terminal, in the app's folder:

```
node trackers/spyro/read.mjs                  your own newest save, or a made-up one if you don't have the game
node trackers/spyro/read.mjs <path to a save>
node trackers/spyro/read.mjs --made-up        always the made-up one
```

It only reads. Your save is never changed.

In the demo app, `node trackers/spyro/play.mjs` lets a made-up player pick up a few more things, and the lists follow within seconds. `--again` starts over.

## The files

| File | What it is |
|---|---|
| `reader.js` | The tracker. One function gets the bytes of the save and returns lists. It holds every spot of all three games. |
| `read.mjs` | Runs it in the console |
| `made-up-save.mjs`, `play.mjs` | Build a save of a player who never existed, so there is something to try it on |
| `main.py` | Follows the running game, so a gem counts the moment it is picked up. Needs the full app with its helper; the demo doesn't use it. |

## What it lists

| Game | Lists |
|---|---|
| 1 | gems, dragons, eggs from thieves, flight goals, bosses, skill points |
| 2 | gems, talismans, orbs, speedway goals, bosses, skill points, moves from Moneybags |
| 3 | gems, dragon eggs, speedway goals, skill points |

Directions are straight lines from the spot where Spyro arrives in the level. Heights are given, walls are not known. "Probably for a second visit" is a hint from one finished run, not a fact.

## How the save works

From here on it's for people who make trackers.

- An Unreal save (GVAS), in `%LOCALAPPDATA%\Falcon\Saved\SaveGames`. `saveDataMapArray[game * 3 + slot]`: three games with three slots each. `slot.index` and `game.index` say which is in use.
- A gem is stored as the CityHash32 of its object's name: the name itself, `_gem_<n>` for chests, `_<state>_Collectible_<n>` for enemies, where the state is how the enemy died. The reader tries them all.
- Capitals count in that hash, and ten gems are spelled differently in the save than in the level file. The reader tries both.
- Skill points are numbered through: game 1 = n, game 2 = 14 + n, game 3 = 30 + n.
- The treasure of each game comes out at exactly 14,000, 10,000 and 20,000.

## The running game

The game keeps its save in memory as one object. `main.py` reads it and hands `reader.js` the same shape a save file gives. The way there, in `Spyro-Win64-Shipping.exe`: world at `0x3659B68`, game state `+0xF8`, save component `+0x3F0`, save `+0x1B8`. It checks what each object is, so after a game update it says that it can't find the save instead of guessing. It never writes. The game has no online play and no anti-cheat.

## Checked

- 105 saves that Spyro speedrunners share with everybody (thank you!), in playing order, and one finished save (none of them is in here): levels fill in in the right order, nothing dropped, no two entries alike.
- One player's real game, while it ran: right slot, right level, same counts as the save.
- Every gem outside the Super Bonus Round has a spot, and the spots of a level add up to its treasure.

## Not known

- 34 of the 50 skill points were seen to appear in the right level. The other 16 follow the same numbering but were not seen.
- The minigame gems of the Super Bonus Round are one entry.
- A game update can move things in memory. The save files should go on working.
