// Lets the made-up player of the demo play on for a bit. With the demo open, its lists follow within seconds.
import { fileURLToPath } from 'node:url';
import { playOn } from './made-up-save.mjs';

const directory = process.env.GGC_PREVIEW_DIRECTORY ?? fileURLToPath(new URL('../../data/phase4c-preview', import.meta.url));
const { step, steps } = await playOn(directory + '/made-up saves', { forward: true, again: process.argv.includes('--again') });
console.log(step === 0 ? 'Started over.' : step < steps ? 'Played on a bit (' + step + ' of ' + steps + '). Look at the Tracker page.' : 'Every gem, dragon and egg of the first game is found. Start over with --again.');
