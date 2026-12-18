import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTranslationBody, requestHeaders, classifyStatus, retryDelayMs, translationId,
  createTranslation, fetchTranslation, waitForTranslation, translateClip, readResult,
  SignSpeakError, TERMINAL_STATUSES,
} from '../src/core/signspeak.js';

/** A transport that replays a script of responses, in order. */
function scriptedFetch(steps) {
  const calls = [];
  let i = 0;
  return {
    calls,
    fetch: async (url, init = {}) => {
      calls.push({ url, init });
      const step = steps[Math.min(i, steps.length - 1)];
      i += 1;
      const { status = 200, body = null, headers = {} } = typeof step === 'function' ? step(url, init) : step;
      return {
        status,
        ok: status >= 200 && status < 300,
        headers: { get: (n) => headers[n.toLowerCase()] ?? headers[n] ?? null },
        json: async () => body,
        text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
      };
    },
  };
}

const noSleep = async () => {};

test('a translation body names the model and one input', () => {
  const body = buildTranslationBody({
    model: 'iris.5.glimpse',
    input: { data: 'AAAA', mime_type: 'video/webm' },
  });
  assert.equal(body.model, 'iris.5.glimpse');
  assert.equal(body.input.mime_type, 'video/webm');
  assert.equal(body.sign_language, 'ase');
  assert.equal(body.language, 'en');
  assert.throws(() => buildTranslationBody({ input: {} }), /one input/);
});

test('no key is refused before any request is made', () => {
  assert.throws(() => requestHeaders({ apiKey: '' }), (e) => e instanceof SignSpeakError && e.code === 'missing_api_key');
});

test('the idempotency key travels on create only', () => {
  const h = requestHeaders({ apiKey: 's8k_sk_x', idempotencyKey: 'abc' });
  assert.equal(h.Authorization, 'Bearer s8k_sk_x');
  assert.equal(h['Idempotency-Key'], 'abc');
  const p = requestHeaders({ apiKey: 's8k_sk_x', contentType: null });
  assert.equal(p['Content-Type'], undefined);
});

test('statuses are sorted into retryable and not', () => {
  assert.equal(classifyStatus(401, { error: { code: 'invalid_api_key' } }).retryable, false);
  assert.equal(classifyStatus(401, {}).code, 'invalid_api_key');
  assert.equal(classifyStatus(429, {}).retryable, true);
  assert.equal(classifyStatus(500, {}).retryable, true);
  assert.equal(classifyStatus(503, {}, 2).retryAfterMs, 2000);
  assert.equal(classifyStatus(422, {}).code, 'unsupported_media');
  assert.match(classifyStatus(402, {}).hint, /Top up/);
});

test('backoff grows, stays capped, and honours Retry-After', () => {
  assert.equal(retryDelayMs(0), 600);
  assert.equal(retryDelayMs(1), 1200);
  assert.equal(retryDelayMs(10), 8000);
  assert.equal(retryDelayMs(3, 1500), 1500);
});

test('the job id comes from Location or the body', () => {
  assert.equal(translationId('https://api.sign-speak.com/v1/sign/translations/slrtx_abc', null), 'slrtx_abc');
  assert.equal(translationId('', { id: 'slrtx_body' }), 'slrtx_body');
});

test('create sends JSON and reads a queued job', async () => {
  const f = scriptedFetch([{ status: 202, body: { id: 'slrtx_1', status: 'queued' }, headers: { location: '/v1/sign/translations/slrtx_1' } }]);
  const job = await createTranslation({ fetchImpl: f.fetch, apiKey: 'k', body: { model: 'iris.5.glance', input: { data: 'x' } } });
  assert.equal(job.id, 'slrtx_1');
  assert.equal(f.calls[0].url, 'https://api.sign-speak.com/v1/sign/translations');
  assert.equal(f.calls[0].init.method, 'POST');
  assert.match(JSON.parse(f.calls[0].init.body).input.data, /x/);
});

test('polling walks queued → in_progress → completed', async () => {
  const f = scriptedFetch([
    { status: 202, body: { id: 'slrtx_2', status: 'queued' } },
    { status: 200, body: { id: 'slrtx_2', status: 'queued' } },
    { status: 200, body: { id: 'slrtx_2', status: 'in_progress' } },
    { status: 200, body: { id: 'slrtx_2', status: 'completed', text: 'Hello there.', segments: [{ text: 'Hello there.', confidence: -0.2 }] } },
  ]);
  const seen = [];
  const job = await translateClip({
    fetchImpl: f.fetch, apiKey: 'k', base64: 'AAA', mimeType: 'video/webm',
    onProgress: (p) => seen.push(p.status),
    poll: { sleep: noSleep, intervalMs: 10 },
  });
  assert.equal(job.status, 'completed');
  assert.deepEqual(seen, ['queued', 'queued', 'in_progress', 'completed']);
  const out = readResult(job);
  assert.equal(out.text, 'Hello there.');
  assert.ok(out.confidence > 0.7 && out.confidence <= 1);
});

test('a 429 while polling waits and then succeeds', async () => {
  const f = scriptedFetch([
    { status: 202, body: { id: 'slrtx_3' } },
    { status: 429, body: { error: { code: 'rate_limited' } }, headers: { 'retry-after': '1' } },
    { status: 200, body: { id: 'slrtx_3', status: 'completed', text: 'done' } },
  ]);
  const job = await waitForTranslation({ fetchImpl: f.fetch, apiKey: 'k', id: 'slrtx_3', sleep: noSleep });
  assert.equal(job.text, 'done');
});

test('a failed job surfaces the service message', async () => {
  const f = scriptedFetch([
    { status: 200, body: { id: 'slrtx_4', status: 'failed', error: { message: 'unsupported media' } } },
  ]);
  await assert.rejects(
    () => waitForTranslation({ fetchImpl: f.fetch, apiKey: 'k', id: 'slrtx_4', sleep: noSleep }),
    /unsupported media/,
  );
});

test('a bad key stops the poll instead of hammering the service', async () => {
  const f = scriptedFetch([{ status: 401, body: { error: { code: 'invalid_api_key' } } }]);
  await assert.rejects(
    () => waitForTranslation({ fetchImpl: f.fetch, apiKey: 'k', id: 'slrtx_5', sleep: noSleep }),
    (e) => e instanceof SignSpeakError && e.status === 401,
  );
  assert.equal(f.calls.length, 1);
});

test('polling gives up at the timeout instead of waiting forever', async () => {
  let clock = 0;
  const f = scriptedFetch([{ status: 200, body: { status: 'in_progress' } }]);
  await assert.rejects(
    () => waitForTranslation({
      fetchImpl: f.fetch, apiKey: 'k', id: 'x',
      now: () => (clock += 60_000), sleep: noSleep, timeoutMs: 120_000,
    }),
    (e) => e instanceof SignSpeakError && (e.code === 'timeout' || e.retryable),
  );
});

test('a network failure is retried and then reported', async () => {
  let n = 0;
  const f = async () => {
    n += 1;
    throw new Error('offline');
  };
  await assert.rejects(
    () => waitForTranslation({ fetchImpl: f, apiKey: 'k', id: 'x', sleep: noSleep, timeoutMs: 3000, now: () => n * 10_000 }),
    (e) => e && e.code === 'network',
  );
});

test('an aborted poll stops without a result', async () => {
  const controller = new AbortController();
  const f = scriptedFetch([{ status: 202, body: { id: 'slrtx_6' } }, { status: 200, body: { status: 'in_progress' } }]);
  const p = translateClip({
    fetchImpl: f.fetch, apiKey: 'k', base64: 'AA', mimeType: 'video/webm',
    signal: controller.signal, poll: { sleep: async () => controller.abort(), intervalMs: 5 },
  });
  await assert.rejects(p, (e) => e.code === 'aborted');
});

test('readResult falls back to segments when there is no text', () => {
  const out = readResult({ segments: [{ text: 'One.' }, { text: 'Two.' }] });
  assert.equal(out.text, 'One. Two.');
  assert.equal(out.confidence, null);
});

test('a job without an id is refused', async () => {
  const f = scriptedFetch([{ status: 202, body: { status: 'queued' } }]);
  await assert.rejects(
    () => translateClip({ fetchImpl: f.fetch, apiKey: 'k', base64: 'A', mimeType: 'video/webm' }),
    /job id/,
  );
});

test('terminal states are exactly the three the API documents', () => {
  assert.deepEqual([...TERMINAL_STATUSES].sort(), ['canceled', 'completed', 'failed']);
});
