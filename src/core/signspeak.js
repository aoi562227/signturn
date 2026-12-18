// signspeak.js — a small client for the Sign-Speak v1 sign translation API.
//
// Everything that touches the network takes its `fetch`, clock and sleep as
// arguments, so the tests run the real code against a fake transport and the
// page runs it against the real service. Nothing here holds a key at rest.

export const DEFAULT_API_BASE = 'https://api.sign-speak.com/v1';

/** Recognition models, fastest first. `glance` is the service's default. */
export const MODELS = [
  { id: 'iris.5.glimpse', label: 'Glimpse — fastest', note: 'Best for short back-and-forth turns.' },
  { id: 'iris.5.glance', label: 'Glance — balanced (default)', note: 'Default in real time. Good speed and accuracy.' },
  { id: 'iris.5.view', label: 'View — more accurate', note: 'Slower; better on longer turns.' },
  { id: 'iris.5.gaze', label: 'Gaze — most accurate', note: 'Most accurate on long video. Slowest.' },
];

export const TERMINAL_STATUSES = new Set(['completed', 'failed', 'canceled']);

export class SignSpeakError extends Error {
  constructor(message, { code = 'unknown', status = 0, retryable = false, retryAfterMs = 0, hint = '' } = {}) {
    super(message);
    this.name = 'SignSpeakError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
    this.retryAfterMs = retryAfterMs;
    this.hint = hint;
  }
}

/** The body for POST /sign/translations with a recorded clip sent inline. */
export function buildTranslationBody({ model, input, language = 'en', signLanguage = 'ase', responseFormat, hint } = {}) {
  if (!input || (!input.data && !input.file_id && !input.url)) {
    throw new SignSpeakError('A translation needs one input: data, file_id or url.', { code: 'bad_input' });
  }
  const body = { model: model || 'iris.5.glance', input };
  if (language) body.language = language;
  if (signLanguage) body.sign_language = signLanguage;
  if (responseFormat) body.response_format = responseFormat;
  if (hint) body.hint = hint;
  return body;
}

export function requestHeaders({ apiKey, idempotencyKey, contentType = 'application/json' } = {}) {
  if (!apiKey) throw new SignSpeakError('No API key.', { code: 'missing_api_key', status: 401, hint: 'Add a Sign-Speak key in Settings.' });
  const headers = { Authorization: `Bearer ${apiKey}` };
  if (contentType) headers['Content-Type'] = contentType;
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  return headers;
}

/** Read `{error:{code,message}}` from either shape the API uses. */
export function readErrorBody(body) {
  if (!body || typeof body !== 'object') return { code: '', message: '' };
  const err = body.error && typeof body.error === 'object' ? body.error : body;
  return {
    code: String(err.code || err.type || ''),
    message: String(err.message || err.detail || ''),
  };
}

/**
 * Turn an HTTP failure into something the page can act on: which failures are
 * worth retrying, and what the person in front of the camera should do.
 */
export function classifyStatus(status, body, retryAfterHeaderSeconds = 0) {
  const { code, message } = readErrorBody(body);
  const retryAfterMs = Number.isFinite(retryAfterHeaderSeconds) && retryAfterHeaderSeconds > 0
    ? retryAfterHeaderSeconds * 1000
    : 0;
  const base = { status, code: code || `http_${status}`, retryAfterMs };
  switch (status) {
    case 400:
      return new SignSpeakError(message || 'The request was refused.', { ...base, code: code || 'bad_request', hint: 'Check the clip: it must be a video, under 4 hours and under 100 MB inline.' });
    case 401:
      return new SignSpeakError(message || 'The API key was not accepted.', { ...base, code: code || 'invalid_api_key', hint: 'Open Settings and check the key, then try again.' });
    case 402:
      return new SignSpeakError(message || 'The account has no credit left.', { ...base, code: code || 'insufficient_credits', hint: 'Top up in the Sign-Speak portal, or keep using Sample mode.' });
    case 403:
      return new SignSpeakError(message || 'This key cannot use that endpoint.', { ...base, code: code || 'wrong_key_type', hint: 'Use a secret or publishable key, not an admin key.' });
    case 404:
      return new SignSpeakError(message || 'That job is gone.', { ...base, code: code || 'not_found', hint: 'Start the turn again.' });
    case 409:
      return new SignSpeakError(message || 'The job is not in a state for that.', { ...base, code: code || 'conflict', retryable: code === 'file_not_ready' || code === '' , hint: '' });
    case 413:
      return new SignSpeakError(message || 'The clip is too large.', { ...base, code: code || 'too_large', hint: 'Record a shorter turn (20 seconds is plenty).' });
    case 415:
    case 422:
      return new SignSpeakError(message || 'That media could not be read.', { ...base, code: code || 'unsupported_media', hint: 'Record again, or use a file the service accepts (MP4 or WebM).' });
    case 429:
      return new SignSpeakError(message || 'Too many requests just now.', { ...base, code: code || 'rate_limited', retryable: true, hint: 'Waiting a moment and trying again is enough.' });
    default:
      if (status >= 500) {
        return new SignSpeakError(message || 'The service had a problem.', { ...base, code: code || 'server_error', retryable: true, hint: 'Trying again usually works.' });
      }
      return new SignSpeakError(message || `Unexpected response (${status}).`, base);
  }
}

/** Exponential backoff with a ceiling, plus whatever Retry-After asked for. */
export function retryDelayMs(attempt, retryAfterMs = 0, { base = 600, ceiling = 8000 } = {}) {
  if (retryAfterMs > 0) return Math.min(retryAfterMs, 30000);
  return Math.min(ceiling, base * 2 ** Math.max(0, attempt));
}

function headerNumber(headers, name) {
  try {
    const v = headers && typeof headers.get === 'function' ? headers.get(name) : null;
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

/** `slrtx_...` from a Location header or a response body. */
export function translationId(locationHeader, body) {
  if (body && typeof body.id === 'string' && body.id) return body.id;
  if (!locationHeader) return '';
  const m = String(locationHeader).match(/(slrtx_[A-Za-z0-9]+)\s*$/);
  return m ? m[1] : String(locationHeader).split('/').filter(Boolean).pop() || '';
}

/** POST /sign/translations. Returns the created job (status: queued). */
export async function createTranslation({ fetchImpl = globalThis.fetch, apiBase = DEFAULT_API_BASE, apiKey, body, idempotencyKey } = {}) {
  const url = `${apiBase.replace(/\/$/, '')}/sign/translations`;
  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: requestHeaders({ apiKey, idempotencyKey }),
      body: JSON.stringify(body),
    });
  } catch (e) {
    throw new SignSpeakError(e && e.message ? e.message : 'The network did not answer.', { code: 'network', retryable: true, hint: 'Check the connection, then try again.' });
  }
  if (res.status !== 201 && res.status !== 202) {
    throw classifyStatus(res.status, await safeJson(res), headerNumber(res.headers, 'retry-after'));
  }
  const job = (await safeJson(res)) || {};
  return { ...job, id: translationId(res.headers && res.headers.get ? res.headers.get('location') : '', job) };
}

/** GET /sign/translations/{id}. */
export async function fetchTranslation({ fetchImpl = globalThis.fetch, apiBase = DEFAULT_API_BASE, apiKey, id } = {}) {
  const url = `${apiBase.replace(/\/$/, '')}/sign/translations/${id}`;
  let res;
  try {
    res = await fetchImpl(url, { headers: requestHeaders({ apiKey, contentType: null }) });
  } catch (e) {
    throw new SignSpeakError(e && e.message ? e.message : 'The network did not answer.', { code: 'network', retryable: true, hint: 'Check the connection, then try again.' });
  }
  if (!res.ok) throw classifyStatus(res.status, await safeJson(res), headerNumber(res.headers, 'retry-after'));
  return await safeJson(res);
}

/**
 * Poll until the job reaches a terminal state.
 * `onProgress` gets the raw job each time so the page can show queued/in_progress.
 */
export async function waitForTranslation({
  fetchImpl = globalThis.fetch,
  apiBase = DEFAULT_API_BASE,
  apiKey,
  id,
  intervalMs = 1200,
  maxIntervalMs = 4000,
  timeoutMs = 180000,
  now = () => Date.now(),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  onProgress = () => {},
  signal = null,
} = {}) {
  const started = now();
  let attempt = 0;
  let last = null;
  while (true) {
    if (signal && signal.aborted) throw new SignSpeakError('Canceled.', { code: 'aborted' });
    try {
      last = await fetchTranslation({ fetchImpl, apiBase, apiKey, id });
      onProgress(last);
      if (last && TERMINAL_STATUSES.has(last.status)) {
        if (last.status === 'completed') return last;
        const msg = last.error && last.error.message ? last.error.message : `The job ended as ${last.status}.`;
        // The job is finished: retrying the poll would only ask the same question.
        throw new SignSpeakError(msg, {
          code: last.status,
          status: 0,
          retryable: false,
          hint: 'Start the turn again — a shorter clip often helps.',
        });
      }
    } catch (e) {
      const retryable = e instanceof SignSpeakError ? e.retryable : true;
      if (!retryable) throw e;
      const wait = retryDelayMs(attempt, e.retryAfterMs || 0, { base: intervalMs, ceiling: maxIntervalMs });
      if (now() - started + wait > timeoutMs) throw e;
      await sleep(wait);
      attempt += 1;
      continue;
    }
    if (now() - started > timeoutMs) {
      throw new SignSpeakError('The translation is taking longer than expected.', { code: 'timeout', retryable: true, hint: 'The job may still finish. Try again, or check the portal.' });
    }
    const wait = Math.min(maxIntervalMs, intervalMs + attempt * 400);
    await sleep(wait);
    attempt += 1;
  }
}

/** One call in the page: upload a clip inline, wait, return the finished job. */
export async function translateClip({
  fetchImpl = globalThis.fetch,
  apiBase = DEFAULT_API_BASE,
  apiKey,
  base64,
  mimeType,
  model = 'iris.5.glance',
  language = 'en',
  signLanguage = 'ase',
  idempotencyKey,
  onProgress,
  signal,
  poll = {},
} = {}) {
  const body = buildTranslationBody({
    model,
    input: { data: base64, mime_type: mimeType },
    language,
    signLanguage,
  });
  const job = await createTranslation({ fetchImpl, apiBase, apiKey, body, idempotencyKey });
  if (!job.id) throw new SignSpeakError('The service did not return a job id.', { code: 'no_job_id' });
  if (onProgress) onProgress({ status: job.status || 'queued', id: job.id });
  return await waitForTranslation({ fetchImpl, apiBase, apiKey, id: job.id, onProgress, signal, ...poll });
}

/** Text + confidence out of a completed job, whatever shape the segments take. */
export function readResult(job) {
  const text = (job && typeof job.text === 'string' && job.text.trim())
    ? job.text.trim()
    : joinSegments(job && job.segments);
  const segments = Array.isArray(job && job.segments) ? job.segments : [];
  const conf = segments.map((s) => firstConfidence(s)).filter((v) => v !== null);
  const confidence = conf.length ? conf.reduce((a, b) => a + b, 0) / conf.length : null;
  return { text, segments, confidence };
}

function joinSegments(segments) {
  if (!Array.isArray(segments)) return '';
  return segments
    .map((s) => (s && typeof s.text === 'string' ? s.text.trim() : ''))
    .filter(Boolean)
    .join(' ')
    .replace(/\s+([,.!?;:])/g, '$1');
}

function firstConfidence(seg) {
  if (!seg || typeof seg !== 'object') return null;
  const raw = seg.confidence ?? seg.log_confidence ?? seg.logprob;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  const p = Math.exp(raw);
  return Math.min(1, Math.max(0, p));
}

async function safeJson(res) {
  try {
    return await res.json();
  } catch {
    return null;
  }
}
