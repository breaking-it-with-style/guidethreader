// Loads OpenAI's sign-in kit, if somebody got it with Connect ChatGPT. It is not in this project.
import { existsSync } from 'node:fs';

// OpenAI's sign-in kit is what connects a ChatGPT plan. Its license is for noncommercial use only, so it can't be packed in here.
// "Connect ChatGPT" (tools/get-chatgpt-sign-in.mjs) gets it from OpenAI and puts it in this folder.
const kit = new URL('../data/chatgpt-sign-in/', import.meta.url);
export const hasChatGpt = existsSync(new URL('ready.txt', kit));
const missing = () => { throw Error('The ChatGPT sign-in is not on this PC yet. Double-click "Connect ChatGPT" to get it.'); };
const part = name => hasChatGpt ? import(new URL(name, kit)) : {};

export const { createChatGPT = missing } = await part('index.js');
export const { verifyIdentity = missing } = await part('oauth.js');
export const { streamResponse = missing } = await part('responses.js');
export const { ConnectionStore = class { constructor() { missing(); } } } = await part('storage.js');
