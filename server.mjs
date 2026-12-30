import { createServer } from 'node:http';
import { randomUUID, randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { createChatGPT } from './.dependencies/siwc/packages/local/dist/index.js';
import { credentialEncryption, openBrowser } from './windows-identity.mjs';
import { companion, scenarios } from './fixtures.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const preferred = 'gpt-6.2-sol';
const validEfforts = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const assetFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/guide', ['guide/index.html', 'text/html; charset=utf-8']],
  ['/guide/', ['guide/index.html', 'text/html; charset=utf-8']],
  ['/guide/ui.js', ['guide/ui.js', 'text/javascript; charset=utf-8']],
  ['/guide/style.css', ['guide/style.css', 'text/css; charset=utf-8']],
  ['/ui.js', ['ui.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/chatgpt-sign-in.svg', ['.dependencies/siwc/assets/readme/sign-in-with-chatgpt-white.svg', 'image/svg+xml']],
]);

class LocalError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function diagnostic(error) {
  if (typeof error?.toJSON === 'function') return error.toJSON();
  if (error instanceof LocalError) return { status: error.status, code: error.code, message: error.message };
  return { code: 'local_error', message: 'The local prototype encountered an unexpected error.' };
}

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

function writeJson(path, value) {
  return writeFile(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
}

async function readBody(req) {
  if (req.headers['content-type'] !== 'application/json') {
    throw new LocalError(415, 'content_type', 'Send a JSON request.');
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 64_000) throw new LocalError(413, 'body_limit', 'The request exceeds the local size limit.');
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error();
    return value;
  } catch {
    throw new LocalError(400, 'invalid_json', 'Send a JSON object.');
  }
}

function limitedText(value, max, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new LocalError(400, 'invalid_input', label + ' must contain between 1 and ' + max + ' characters.');
  }
  return value;
}

export async function startServer({
  port = 18765,
  data = join(root, 'data'),
  chatgpt = createChatGPT({
    appName: 'Game Guide Creator',
    appId: 'game-guide-creator',
    redirectPort: 0,
    sendHostId: true,
    storageDir: join(process.env.LOCALAPPDATA, 'Game Guide Creator', 'siwc'),
    credentialEncryption,
    openBrowser,
  }),
} = {}) {
  const runs = join(data, 'runs');
  const usage = join(data, 'usage');
  await Promise.all([mkdir(runs, { recursive: true }), mkdir(usage, { recursive: true })]);
  const lockFile = join(usage, 'quota-stop.json');
  let quotaStop = await readJson(lockFile);
  let busy = false;
  let models = [];
  let catalogProfile;
  let guideEngine;
  const csrf = randomBytes(32).toString('base64url');

  async function connected() {
    const session = await chatgpt.getSession();
    if (!session.sharing || session.status !== 'connected' || !session.profileId) {
      throw new LocalError(409, 'sharing_required', 'Connect and allow ChatGPT plan usage first.');
    }
    return session;
  }

  function usageFile(session, stage) {
    return join(usage, session.profileId + '-' + stage + '.json');
  }

  async function listModels() {
    if (quotaStop) throw new LocalError(429, 'quota_stop', 'Testing stopped after a usage limit. Review ChatGPT Settings → Usage.');
    const session = await connected();
    const start = Date.now();
    const entry = join(data, 'model-catalog-' + new Date().toISOString().replaceAll(':', '-') + '-' + randomUUID() + '.json');
    let choices;
    try {
      choices = await chatgpt.listModels({ includeMetadata: true, signal: AbortSignal.timeout(30_000) });
    } catch (error) {
      await writeJson(entry, { observedAt: new Date().toISOString(), latencyMs: Date.now() - start, error: diagnostic(error) });
      await stopOnQuota(diagnostic(error), null);
      throw error;
    }
    await writeJson(entry, { observedAt: new Date().toISOString(), latencyMs: Date.now() - start, models: choices });
    models = choices;
    catalogProfile = session.profileId;
    return { models: choices, preferred };
  }

  async function stopOnQuota(error, runId) {
    if (quotaStop || (error.status !== 429 && error.code !== 'subscription_sharing_usage_limit_exceeded')) return;
    quotaStop = { at: new Date().toISOString(), runId, error };
    await writeJson(lockFile, quotaStop);
  }

  async function guideInference({ model, effort, payload, trialId }) {
    const start = performance.now();
    const startedAt = new Date().toISOString();
    let request = null;
    let terminal;
    let output = '';
    let firstTextMs = null;
    let error = null;
    try {
      if (quotaStop) throw new LocalError(429, 'quota_stop', 'Testing stopped after a usage limit. Review ChatGPT Settings → Usage.');
      const session = await connected();
      const baseline = await readJson(usageFile(session, 'before'));
      if (!baseline?.includedOnlyConfirmed) {
        throw new LocalError(409, 'baseline_required', 'Confirm included-only plan usage in the Phase 1 connection page.');
      }
      if (session.profileId !== catalogProfile) await listModels();
      if (!models.some(({ slug }) => slug === model)) {
        throw new LocalError(400, 'model_unavailable', 'The requested model is absent from this account’s catalog.');
      }
      const result = await chatgpt.streamResponse({
        model, reasoningEffort: effort, input: payload.input, instructions: payload.instructions, jsonSchema: payload.jsonSchema,
        onRequest: async (body) => { request = body; },
        onDelta: (delta) => { firstTextMs ??= Math.round(performance.now() - start); output += delta; },
        onCompleted: (details) => { terminal = details; },
      });
      output = result.text;
      if (!terminal?.response?.model || !output.trim()) {
        throw new LocalError(502, 'no_complete_text', 'The direct stream did not return a model and completed text.');
      }
    } catch (failure) {
      error = diagnostic(failure);
      await stopOnQuota(error, trialId);
    }
    const response = terminal?.response;
    return {
      startedAt, requestedModel: model, requestedEffort: effort, returnedModel: response?.model ?? null,
      effectiveEffort: response?.reasoning?.effort ?? null, latencyMs: Math.round(performance.now() - start), firstTextMs,
      status: terminal?.status ?? error?.status ?? null, usage: response?.usage ?? null, requestId: terminal?.requestId ?? error?.requestId ?? null,
      request, response: response ?? null, output, error,
    };
  }

  async function guide() {
    if (!guideEngine) {
      const [{ GuideEngine }, { GuideStore }] = await Promise.all([import('./guide/engine.mjs'), import('./guide/store.mjs')]);
      guideEngine = new GuideEngine(new GuideStore(join(data, 'guide.sqlite')), guideInference);
    }
    return guideEngine;
  }

  async function snapshot(body) {
    const session = await connected();
    if (!['before', 'after'].includes(body.stage)) {
      throw new LocalError(400, 'usage_stage', 'Select a before or after observation.');
    }
    if (body.stage === 'before' && body.includedOnly !== true) {
      throw new LocalError(400, 'confirm_allowance', 'Confirm that the app is restricted to included plan usage.');
    }
    if (body.stage === 'after' && !await readJson(usageFile(session, 'before'))) {
      throw new LocalError(409, 'baseline_required', 'Record the before observation first.');
    }
    const entry = {
      recordedAt: new Date().toISOString(),
      source: 'Manual observation in ChatGPT Settings > Usage',
      stage: body.stage,
      ...(body.stage === 'before' ? { includedOnlyConfirmed: true } : {}),
      observation: limitedText(body.observation, 2000, 'Usage observation'),
    };
    try {
      await writeJson(usageFile(session, body.stage), entry);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      throw new LocalError(409, 'snapshot_exists', 'This usage observation is already saved.');
    }
    return entry;
  }

  async function run(body) {
    if (quotaStop) throw new LocalError(429, 'quota_stop', 'Testing stopped after a usage limit. Review ChatGPT Settings → Usage.');
    const session = await connected();
    if (!await readJson(usageFile(session, 'before'))) {
      throw new LocalError(409, 'baseline_required', 'Save a before-usage observation and confirm included-only usage.');
    }
    if (session.profileId !== catalogProfile || !models.some(({ slug }) => slug === body.model)) {
      throw new LocalError(400, 'model_unavailable', 'Discover models and choose one listed for this connection.');
    }
    const instructions = limitedText(body.instructions, 4000, 'Companion instructions');
    const scenario = Object.hasOwn(scenarios, body.scenario) ? scenarios[body.scenario] : null;
    if (body.scenario && !scenario) throw new LocalError(400, 'invalid_scenario', 'Choose an available test scenario.');
    const input = scenario?.messages ?? [{ role: 'user', content: limitedText(body.prompt, 12_000, 'Prompt') }];
    const reasoningEffort = body.effort || undefined;
    if (reasoningEffort && !validEfforts.includes(reasoningEffort)) {
      throw new LocalError(400, 'effort_unavailable', 'Choose a listed reasoning effort or the model default.');
    }
    const runId = new Date().toISOString().replaceAll(':', '-') + '-' + randomUUID();
    const evidence = join(runs, runId);
    await mkdir(evidence);
    const start = performance.now();
    const startedAt = new Date().toISOString();
    let firstTextMs = null;
    let text = '';
    let terminal;
    let failure;

    await writeJson(join(evidence, 'intent.json'), {
      startedAt, scenario: body.scenario || 'custom', model: body.model, instructions, input,
      ...(reasoningEffort ? { reasoningEffort } : {}),
      ...(scenario?.schema ? { schema: scenario.schema } : {}),
    });

    try {
      const result = await chatgpt.streamResponse({
        model: body.model, input, instructions, reasoningEffort, jsonSchema: scenario?.schema,
        onRequest: (payload) => writeJson(join(evidence, 'request.json'), payload),
        onDelta: (delta) => { firstTextMs ??= Math.round(performance.now() - start); text += delta; },
        onCompleted: (details) => { terminal = details; },
      });
      text = result.text;
      if (!terminal?.response?.model || !text.trim()) {
        throw new LocalError(502, 'no_complete_text', 'The stream did not produce a model identifier and readable completed text.');
      }
    } catch (error) {
      failure = diagnostic(error);
    }

    const latencyMs = Math.round(performance.now() - start);
    const response = terminal?.response;
    const record = {
      runId, startedAt, scenario: body.scenario || 'custom', requestedModel: body.model,
      returnedModel: response?.model ?? null, requestedEffort: reasoningEffort ?? null,
      returnedReasoning: response?.reasoning ?? null, latencyMs, firstTextMs,
      usage: response?.usage ?? null, status: terminal?.status ?? failure?.status ?? null,
      requestId: terminal?.requestId ?? failure?.requestId ?? null, error: failure ?? null,
      assessment: scenario?.check ?? null,
    };
    if (failure) await stopOnQuota(failure, runId);
    if (response) await writeJson(join(evidence, 'response.json'), response);
    await writeFile(join(evidence, 'output.txt'), text, { flag: 'wx' });
    await writeJson(join(evidence, 'result.json'), record);
    return { ...record, text };
  }

  const server = createServer(async (req, res) => {
    const host = '127.0.0.1:' + server.address().port;
    const origin = 'http://' + host;
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    const reply = (code, value) => {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(value));
    };

    let acquired = false;
    try {
      if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== origin)) {
        throw new LocalError(403, 'local_origin', 'Use the 127.0.0.1 address printed by the server.');
      }
      const asset = req.method === 'GET' && assetFiles.get(req.url);
      if (asset) {
        let content = await readFile(join(root, asset[0]));
        if (asset[1].startsWith('text/html')) content = content.toString('utf8').replace('__LOCAL_TOKEN__', csrf);
        res.writeHead(200, { 'Content-Type': asset[1] });
        res.end(content);
        return;
      }
      if (!req.url.startsWith('/api/') || req.headers['x-guide-token'] !== csrf) {
        throw new LocalError(404, 'not_found', 'Route unavailable.');
      }
      if (req.method === 'GET' && req.url === '/api/status') {
        const session = await chatgpt.getSession();
        const before = session.profileId ? await readJson(usageFile(session, 'before')) : null;
        const after = session.profileId ? await readJson(usageFile(session, 'after')) : null;
        const tests = Object.fromEntries(Object.entries(scenarios).map(([id, fixture]) => [
          id, { label: fixture.label, prompt: fixture.messages.at(-1).content },
        ]));
        reply(200, { session, before, after, quotaStop, busy, companion, preferred, tests });
        return;
      }
      if (req.method !== 'POST' || req.headers.origin !== origin) {
        throw new LocalError(403, 'local_request', 'Use the local interface for this action.');
      }
      if (busy) throw new LocalError(409, 'operation_in_progress', 'Wait for the current operation to finish.');
      busy = acquired = true;
      const body = await readBody(req);
      if (req.url === '/api/sign-in') {
        const session = await chatgpt.getSession();
        models = [];
        catalogProfile = undefined;
        reply(200, await chatgpt.signIn({
          ...(session.profileId ? { profileId: session.profileId } : {}),
          ...(body.reconsent === true ? { reconsent: true } : {}),
        }));
      } else if (req.url === '/api/models') {
        reply(200, await listModels());
      } else if (req.url === '/api/usage') {
        reply(200, await snapshot(body));
      } else if (req.url === '/api/run') {
        reply(200, await run(body));
      } else if (req.url.startsWith('/api/guide/')) {
        reply(200, await (await guide()).dispatch(req.url.slice('/api/guide/'.length), body));
      } else {
        throw new LocalError(404, 'not_found', 'Route unavailable.');
      }
    } catch (error) {
      const info = diagnostic(error);
      if (req.url === '/api/sign-in' && acquired) {
        await writeJson(join(data, 'auth-error-' + randomUUID() + '.json'), { at: new Date().toISOString(), error: info })
          .catch(() => {});
      }
      const status = info.status >= 400 && info.status < 600 ? info.status : 500;
      if (!res.headersSent) reply(status, { error: info });
    } finally {
      if (acquired) busy = false;
    }
  });

  await new Promise((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolveListen);
  });
  server.once('close', () => guideEngine?.store.close());
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startServer().then((server) => {
    console.log('Game Guide Creator is listening at http://127.0.0.1:' + server.address().port + '/');
  }).catch((error) => {
    console.error(error.code === 'EADDRINUSE' ? 'Game Guide Creator port 18765 is already in use.' : 'Game Guide Creator could not start.');
    process.exitCode = 1;
  });
}
