"""Follows the running Spyro Reignited Trilogy for its tracker (Game Guide Creator, phase4c/tracker-programs.mjs).

The game keeps its save in memory as one object with the same parts as the save file, and writes a gem down there the moment it is picked
up. The save file only follows when the game saves. This program reads that object and hands it over in the shape reader.js makes of a save
file (`values.save`), so the same reader.js reads both. The way there: the program's world, its game state, the save component, the save.
Each object is checked by its kind. A game update can move them; then nothing is used, the tracker keeps to the saves and says so.
Nothing is ever written to the game.

Only what can change is read each time: the lists of levels, the level he is in, and one other level in turn.
"""
import base64
import json
from struct import unpack, unpack_from
import sys
import traceback

WORLD = 0x3659B68                                     # in Spyro-Win64-Shipping.exe: the address of the world
STATE, COMPONENT, SAVE = 0xF8, 0x3F0, 0x1B8           # world -> game state -> save component -> the save
KINDS = {"state": 0x22BDED0, "component": 0x22BDAC8, "save": 0x2386BD0}  # what each of them starts with, counted from the program's base
BUILD = "996a7789384c60706c0596dc48540c4c7b791f3c38739936e42428a5c66d4fd6"  # that program's SHA-256
GAMES, FLOATS = 0x78, 0x88                            # in the save: the nine playthroughs (three games, three slots), and the settings
GAME_SIZE, LEVEL_SIZE, OBJECT_SIZE, ENTRY_SIZE, PARAM_SIZE, FLOAT_SIZE, GEM_SIZE = 80, 0x108, 0x28, 24, 24, 0x20, 16
MOST = 200_000                                        # entries in one list: far above any real one, only against nonsense

TYPES = """None Treasure BlueGem RedGem GreenGem YellowGem PurpleGem S2RedGem S2GreenGem S2PurpleGem S2YellowGem S2MagentaGem S1FlightReward
S2FlightReward TreasureEnd Egg Dragon Orb Life LifeOrb Health Checkpoint PushBlock S2GreenOrb S2SpiritParticle LevelVisit PortalExit LevelDiode
Talisman S3Egg Climbing HeadBash Swimming Superflame TreasureSpent FlightResult SkillPoint Butterfly Difficulty LastLevelPlayed TimePlayed
S2BlueButterfly S2Boss S1Boss S3Boss SparxPower_GemCollectRange SparxPower_GemFinder SparxPower_ExtraHP SparxPower_ChestBreaking ShowOrbs
S3BonusEgg""".split()


class Wrong(Exception):
    """What was read is not what it should be: the game is loading, or it was updated."""


class Follower:
    def __init__(self):
        self.revision = 0
        self.closed()

    def closed(self, request=None):
        self.blocks, self.token, self.asked, self.used, self.missing = {}, None, [], {}, []
        self.levels, self.hot, self.turn, self.values, self.pid, self.rounds, self.build = {}, (), 0, None, None, 0, None
        return {}

    # Reading. What a round lacks is noted and asked for in the next one, together with all that was used so far, so that
    # the last round holds everything from one moment.
    def get(self, address, size):
        if not size:
            return b""
        if not (0x10000 <= address < 0x800000000000 and 0 < size <= 8 << 20):
            raise Wrong("address")
        span = (address, size)
        self.used[span] = True
        if span not in self.blocks:
            self.missing.append(span)
            return None
        if self.blocks[span] is None:
            raise Wrong("unreadable")
        return self.blocks[span]

    def number(self, address):
        data = self.get(address, 8)
        return None if data is None else unpack("<Q", data)[0]

    def text(self, row, at):
        """A piece of text, by the 16 bytes that describe it."""
        start, length = unpack_from("<Qi", row, at)
        if not length:
            return ""
        if not 0 < length < 5000:
            raise Wrong("text")
        data = self.get(start, length * 2)
        return None if data is None else data.decode("utf-16-le", "replace").rstrip("\0")

    def rows(self, row, at, size):
        """The entries of a plain list."""
        start, length = unpack_from("<Qi", row, at)
        if not 0 <= length < MOST:
            raise Wrong("list")
        data = self.get(start, length * size) if length else b""
        return None if data is None else [data[n:n + size] for n in range(0, len(data), size)]

    def entries(self, row, at, size):
        """The entries of a list with names: which places in it are in use stands in a row of bits, in it or apart."""
        rows = self.rows(row, at, size)
        apart, count = unpack_from("<Qi", row, at + 0x20)
        length = unpack_from("<i", row, at + 8)[0]
        if not 0 <= length <= count + 31 or count > MOST:
            raise Wrong("named list")
        bits = self.get(apart, (count + 31) // 32 * 4) if apart and count else row[at + 0x10:at + 0x20]
        if rows is None or bits is None:
            return None
        if len(bits) * 8 < length:
            raise Wrong("bits")
        return [data for n, data in enumerate(rows) if bits[n >> 3] >> (n & 7) & 1]

    def object(self, address, kind):
        start = self.number(address)
        if start is not None and start - self.base != KINDS[kind]:
            raise Wrong("kind")
        return start is not None

    def level(self, row):
        objects, gems = self.entries(row, 0x10, OBJECT_SIZE), self.entries(row, 0xB0, GEM_SIZE)
        if objects is None or gems is None:
            return None
        found, whole = [], True
        for data in objects:
            listed = self.rows(data, 0x10, ENTRY_SIZE)
            if listed is None:
                whole = False
                continue
            kept = []
            for entry in listed:
                kind, done = entry[0], entry[1]
                if not kind:
                    continue  # Something broken or opened that no list has.
                if kind >= len(TYPES) or done > 1:
                    raise Wrong("thing")
                params = self.rows(entry, 8, PARAM_SIZE)
                names = None if params is None else [self.text(param, 0) for param in params]
                if names is None or None in names:
                    whole = False
                    continue
                kept.append({"itemData": {"ItemType": TYPES[kind], "collected": done == 1}, "itemParamList": {"saveParams": [
                    {"paramName": name, "paramValue": unpack_from("<f", param, 0x10)[0]} for name, param in zip(names, params)]}})
            if kept:
                name = self.text(data, 0)
                whole = whole and name is not None
                found.append([name, {"saveDataList": kept}])
        for gem in gems:
            if gem[4] >= len(TYPES):
                raise Wrong("gem")
        return {"objectDataMap": found, "gemHashTypeMap": [[unpack_from("<I", gem)[0], TYPES[gem[4]]] for gem in gems]} if whole else None

    def walk(self):
        world = self.number(self.base + WORLD)
        state = world and self.number(world + STATE)
        component = state and self.object(state, "state") and self.number(state + COMPONENT)
        save = component and self.object(component, "component") and self.number(component + SAVE)
        if not save:
            return None if self.missing else False
        self.object(save, "save")
        head = self.get(save + GAMES, FLOATS + 0x50 - GAMES)
        if head is None:
            return None
        games, floats = self.rows(head, 0, GAME_SIZE), self.entries(head, FLOATS - GAMES, FLOAT_SIZE)
        if games is None or floats is None:
            return None
        settings = [[self.text(row, 0), unpack_from("<f", row, 0x10)[0]] for row in floats]
        levels = [self.entries(row, 0, LEVEL_SIZE) for row in games]
        if None in levels or None in [name for name, _ in settings]:
            return None
        names = {(n, row): self.text(row, 0) for n, rows in enumerate(levels) for row in rows}
        if None in names.values():
            return None
        if not names:
            return False  # The title screen of a new game.
        others = [key for key in ((n, name) for (n, _), name in names.items()) if key not in self.hot]
        turn = others[self.turn % len(others)] if others else None
        known, whole, common = {}, True, self.used
        for (n, row), name in names.items():
            key, was = (n, name), self.levels.get((n, name))
            if was and was[0] == row and key not in self.hot and key != turn:
                known[key] = was
                continue
            self.used = {}
            level = self.level(row)
            whole = whole and level is not None
            known[key] = (row, level, self.used)
        if not whole:
            self.used = {**common, **{span: True for key, was in known.items() if was is not self.levels.get(key) for span in was[2]}}
            return None
        self.levels, self.turn = known, self.turn + 1
        self.hot = tuple(key for key in known if key[1] == "Global" or key[1] in {
            param["paramName"] for _, thing in known.get((key[0], "Global"), (0, {"objectDataMap": []}, {}))[1]["objectDataMap"]
            for entry in thing["saveDataList"] if entry["itemData"]["ItemType"] == "LastLevelPlayed" for param in entry["itemParamList"]["saveParams"]})
        # To read next time: the lists, the levels that move, and the one whose turn it is then.
        others = [key for key in known if key not in self.hot]
        soon = (*self.hot, *([others[self.turn % len(others)]] if others else []))
        self.used = {**common, **{span: True for key in soon for span in known[key][2]}}
        made = [{"levelObjectMap": []} for _ in games]
        for (n, name), (_, level, _) in known.items():
            made[n]["levelObjectMap"].append([name, level])
        return {"saveDataMapArray": made, "globalFloatMap": settings}

    def ask(self, spans, done=False, **more):
        self.asked = list(spans)
        return {"reads": [[address - self.base, size] for address, size in self.asked], "modules": [], "since": self.token, "done": done, **more}

    def nothing(self):
        # Loading, or the title screen: nothing to say. In a program it doesn't know, that nothing is found means it was changed.
        problem = "the game was updated: its save is not where it was" if self.build not in (None, BUILD) else None
        self.blocks, self.levels, self.hot, self.values, self.rounds, self.token = {}, {}, (), None, 0, None
        return self.ask([(self.base + WORLD, 8)], done=True, live=False, revision=self.revision, problem=problem)

    def memory(self, request):
        seen = request.get("seen")
        if seen is None or self.pid != (seen["pid"], seen["base"]):
            self.closed()
            self.base, self.pid = (seen["base"], (seen["pid"], seen["base"])) if seen else (0, None)
            return self.ask([(self.base + WORLD, 8)])
        if len(seen["blocks"]) != len(self.asked) or any(data == 0 and not isinstance(data, str) and span not in self.blocks
                                                         for span, data in zip(self.asked, seen["blocks"])):
            self.blocks, self.token = {}, None
            return self.ask([(self.base + WORLD, 8)])
        self.blocks = {span: self.blocks[span] if data == 0 and not isinstance(data, str) else None if data is None else base64.b64decode(data)
                       for span, data in zip(self.asked, seen["blocks"])}
        self.build = seen.get("build")
        self.token, self.used, self.missing, self.rounds = seen.get("token") or None, {}, [], self.rounds + 1
        try:
            save = self.walk()
        except Wrong:
            return self.nothing()
        if save is False:
            return self.nothing()
        if save is None:
            if self.rounds > 60:
                return self.nothing()  # It would not hold still. Tried again at the next reading.
            return self.ask(self.used)
        self.rounds, values = 0, {"save": save}
        if values != self.values:
            self.values, self.revision = values, self.revision + 1
        return self.ask(self.used, done=True, live=True, revision=self.revision, values=self.values)


def main():
    answers, sys.stdout = sys.stdout, sys.stderr
    followers = {}
    for line in sys.stdin:
        try:
            request = json.loads(line)
            follower = followers.setdefault(request["tracker"], Follower())
            answer = {"ok": True, **{"memory": follower.memory, "closed": follower.closed}[request["op"]](request)}
        except Exception as error:  # One bad request must not stop the program for the next.
            traceback.print_exc()
            answer = {"ok": False, "error": f"{type(error).__name__}: {error}"}
        answers.write(json.dumps(answer, separators=(",", ":")) + "\n")
        answers.flush()


if __name__ == "__main__":
    main()
