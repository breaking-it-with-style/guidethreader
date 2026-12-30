// Builds a Spyro Reignited Trilogy save of a player who never existed, so the tracker can be tried without the game and without
// anybody's own save. It has the parts of a real save that reader.js looks at, nothing more. Don't put it into the game.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

export const SAVE_NAME = 'FalconSave.106.sav';
const { PLACES, VALUE, hash } = runInNewContext(await readFile(new URL('./reader.js', import.meta.url), 'utf8') + '\n;({ PLACES, VALUE, hash })');
const GEM = Object.fromEntries(Object.entries(VALUE).filter(([name]) => !name.startsWith('S2')).map(([name, value]) => [value, 'EIT_' + name]));

const number = (method, size) => value => { const data = Buffer.alloc(size); data[method](value); return data; };
const i32 = number('writeInt32LE', 4), u32 = number('writeUInt32LE', 4), f32 = number('writeFloatLE', 4);
const text = value => Buffer.concat([i32(value.length + 1), Buffer.from(value + '\0', 'latin1')]);
const property = (name, type, extra, body) => Buffer.concat([text(name), text(type), i32(body.length), i32(0), ...extra, Buffer.from([0]), body]);
const words = (name, value) => property(name, 'StrProperty', [], text(value));
const decimal = (name, value) => property(name, 'FloatProperty', [], f32(value));
const flag = (name, value) => property(name, 'BoolProperty', [Buffer.from([value ? 1 : 0])], Buffer.alloc(0));
const kindOf = (name, value) => property(name, 'EnumProperty', [text('EItemType')], text(value));
const struct = (...parts) => Buffer.concat([...parts, text('None')]);
const inside = (name, body) => property(name, 'StructProperty', [text('Made'), Buffer.alloc(16)], body);
const list = (name, rows) => {
  const body = Buffer.concat(rows);
  return property(name, 'ArrayProperty', [text('StructProperty')], Buffer.concat([i32(rows.length), text(name), text('StructProperty'),
    i32(body.length), i32(0), text('Made'), Buffer.alloc(17), body]));
};
const map = (name, key, value, rows) => property(name, 'MapProperty', [text(key), text(value)], Buffer.concat([i32(0), i32(rows.length), ...rows.flat()]));

const thing = (kind, params = []) => struct(inside('itemData', struct(kindOf('ItemType', 'EIT_' + kind), flag('collected', true))),
  inside('itemParamList', struct(list('saveParams', params.map(([label, value]) => struct(words('paramName', label), decimal('paramValue', value)))))));
const level = (objects, gems) => struct(
  map('objectDataMap', 'StrProperty', 'StructProperty', objects.map(([name, rows]) => [text(name), struct(list('saveDataList', rows))])),
  map('gemHashTypeMap', 'UInt32Property', 'EnumProperty', gems.map(([id, kind]) => [u32(id), text(kind)])));

// Everything there is to get in the first game, in playing order. The made-up player walks past every ninth thing and comes back for
// it at the end, which is what makes the lists worth reading.
const everything = PLACES.filter(place => place.game === 1).flatMap(place => [
  ...(place.spots ?? []).map(spot => ({ place, gems: spot.o.flatMap(([name, kind, gems]) =>
    gems.map((value, n) => [hash(kind ? name + '_gem_' + n : name), GEM[value]])) })),
  ...(place.dragons ?? []).map(([object, name]) => ({ place, object: [object, thing('Dragon', [[name, 0]])] })),
  ...(place.thieves ?? []).map(([object]) => ({ place, object: [object, thing('Egg')] })),
  ...(place.goals ?? []).map(([id]) => ({ place, object: ['Goal_' + id, thing('S1FlightReward', [['', id]])] })),
]);
const missed = (_, n) => n % 9 === 5;
const order = [...everything.filter((row, n) => !missed(row, n)), ...everything.filter(missed)];
const START = 72, MORE = 6;
export const steps = Math.ceil((order.length - START) / MORE);

export function madeUpSave(step = 0) {
  const got = order.slice(0, START + MORE * Math.max(0, step)), places = [...new Set(got.map(row => row.place))], last = '/' + got.at(-1).place.id + '/Maps/';
  const levels = places.map(place => {
    const rows = got.filter(row => row.place === place);
    return [text('/' + place.id + '/Maps/'), level(rows.flatMap(row => row.object ? [[row.object[0], [row.object[1]]]] : []), rows.flatMap(row => row.gems ?? []))];
  });
  const general = level([['FalconGameState_1', [thing('LastLevelPlayed', [[last, 0]]), thing('Life', [['', 9]]), thing('TimePlayed', [['', got.length * 41]]),
    thing('LevelVisit', places.map(place => ['/' + place.id + '/Maps/', 0]))]]], []);
  const run = rows => struct(map('levelObjectMap', 'StrProperty', 'StructProperty', rows));
  const runs = Array.from({ length: 9 }, (_, n) => run(n ? [] : [[text('Global'), general], ...levels]));
  return Buffer.concat([Buffer.from('GVAS'), Buffer.alloc(18), text('made up'), i32(0), i32(0), text('MadeUpSave'), struct(
    map('globalFloatMap', 'StrProperty', 'FloatProperty', [[text('slot.index'), f32(0)], [text('game.index'), f32(0)]]), list('saveDataMapArray', runs))]);
}

// Writes the save into a folder. `forward` plays on from where it was, `again` starts over.
export async function playOn(folder, { forward = false, again = false } = {}) {
  await mkdir(folder, { recursive: true });
  const note = join(folder, 'step.txt'), was = Number(await readFile(note, 'utf8').catch(() => 0)) || 0;
  const step = again ? 0 : Math.min(steps, was + (forward ? 1 : 0));
  await writeFile(join(folder, SAVE_NAME), madeUpSave(step));
  await writeFile(note, String(step));
  return { step, steps };
}
