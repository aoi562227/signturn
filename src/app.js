// app.js — the page. It owns the camera, the microphone and the DOM; the rules
// live in src/core/*.js and are tested there.

import { Conversation, SPEAKER, PHASE } from './core/session.js';
import { translateClip, readResult, SignSpeakError, MODELS } from './core/signspeak.js';
import {
  formatClock, formatSeconds, confidenceBand, toPlainTranscript, speakableText, escapeHtml,
} from './core/format.js';
import { sampleTranslationFor, buildSampleEntries } from './core/demo.js';
import {
  pickMimeType, containerMimeType, bytesToBase64, shouldStop, isNearLimit, formatLabel, LIMITS,
} from './core/recorder.js';
import { CONFIG } from './config.js';

const $ = (id) => document.getElementById(id);

const SETTINGS_KEY = 'signturn.settings.v1';
const DEFAULTS = { apiKey: '', model: CONFIG.defaultModel, voice: true, textSize: '2', theme: 'light' };

const params = new URLSearchParams(location.search);
const apiBase = (params.get('api') || CONFIG.apiBase).replace(/\/$/, '');

const el = {
  modeChip: $('modeChip'),
  startScreen: $('startScreen'),
  convScreen: $('convScreen'),
  startBtn: $('startBtn'),
  sampleBtn: $('sampleBtn'),
  turnbar: $('turnbar'),
  turnbarText: $('turnbarText'),
  turnbarMeta: $('turnbarMeta'),
  cameraBox: $('cameraBox'),
  cameraOff: $('cameraOff'),
  preview: $('preview'),
  recBadge: $('recBadge'),
  recTime: $('recTime'),
  recProgress: $('recProgress'),
  recProgressBar: $('recProgressBar'),
  signBtn: $('signBtn'),
  signBtnLabel: $('signBtnLabel'),
  signHint: $('signHint'),
  fileBtn: $('fileBtn'),
  fileInput: $('fileInput'),
  transcript: $('transcript'),
  emptyTranscript: $('emptyTranscript'),
  turnCount: $('turnCount'),
  thinking: $('thinking'),
  thinkingText: $('thinkingText'),
  cancelBtn: $('cancelBtn'),
  errorCard: $('errorCard'),
  errorTitle: $('errorTitle'),
  errorText: $('errorText'),
  errorHint: $('errorHint'),
  retryBtn: $('retryBtn'),
  dismissErrBtn: $('dismissErrBtn'),
  composer: $('composer'),
  micBtn: $('micBtn'),
  typeInput: $('typeInput'),
  composerHint: $('composerHint'),
  interim: $('interim'),
  undoBtn: $('undoBtn'),
  saveBtn: $('saveBtn'),
  endBtn: $('endBtn'),
  settingsBtn: $('settingsBtn'),
  settings: $('settings'),
  keyInput: $('keyInput'),
  keySave: $('keySave'),
  keyClear: $('keyClear'),
  keyState: $('keyState'),
  modelSelect: $('modelSelect'),
  modelNote: $('modelNote'),
  voiceToggle: $('voiceToggle'),
  settingsSample: $('settingsSample'),
  buildNote: $('buildNote'),
  announcer: $('announcer'),
  toast: $('toast'),
};

let settings = loadSettings();
const conv = new Conversation();

const camera = { stream: null, recorder: null, chunks: [], mime: '', startedAt: 0, timer: null, lastBytes: 0 };
let translationAbort = null;
let recognition = null;
let sampleIndex = 0;
let lastAnnouncedId = null;
let toastTimer = null;

// ── settings ────────────────────────────────────────────────

function loadSettings() {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}

function saveSettings(next = settings) {
  settings = next;
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    /* private mode: the settings simply do not persist */
  }
  applyAppearance();
  renderKeyState();
  render();
}

function applyAppearance() {
  document.documentElement.dataset.theme = settings.theme;
  document.documentElement.dataset.textsize = settings.textSize;
  for (const btn of document.querySelectorAll('[data-size]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.size === settings.textSize));
  }
  for (const btn of document.querySelectorAll('[data-theme]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.theme === settings.theme));
  }
  el.voiceToggle.checked = !!settings.voice;
}

// ?nokey=1 runs the deployed page in Sample mode on purpose — the end-to-end
// test uses it, and anyone can add it to a demo URL without touching code.
function builtInKey() {
  return params.has('nokey') ? '' : CONFIG.publishableKey || '';
}

function apiKey() {
  return settings.apiKey || builtInKey();
}

function renderKeyState() {
  const own = !!settings.apiKey;
  const shared = !own && !!builtInKey();
  el.keyState.textContent = own
    ? 'A key is saved in this browser.'
    : shared
      ? 'Using the site\'s publishable key. Add your own to use your credit.'
      : 'No key yet — turns show a sample translation.';
  el.modeChip.hidden = !!(own || shared);
}

// ── conversation ────────────────────────────────────────────

function startConversation({ sample = false } = {}) {
  conv.clear();
  conv.start();
  el.convScreen.scrollIntoView({ block: 'start' });
  if (sample) {
    conv.importEntries(buildSampleEntries());
    announce('Sample conversation loaded.');
  } else {
    ensureCamera();
  }
  render();
}

function ensureCamera() {
  if (camera.stream) return Promise.resolve(true);
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showCameraOff('This browser cannot open a camera. Use a video file instead.');
    return Promise.resolve(false);
  }
  return navigator.mediaDevices
    .getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' }, audio: false })
    .then((stream) => {
      camera.stream = stream;
      el.preview.srcObject = stream;
      el.preview.play().catch(() => {});
      el.cameraBox.classList.add('is-on');
      return true;
    })
    .catch((err) => {
      const denied = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
      showCameraOff(denied
        ? 'Camera blocked. Allow camera access, or use a video file.'
        : 'No camera found. Use a video file instead.');
      return false;
    });
}

function showCameraOff(message) {
  el.cameraBox.classList.remove('is-on');
  if (el.cameraOff) {
    const span = el.cameraOff.querySelector('span');
    if (span && message) span.textContent = message;
  }
}

function stopCamera() {
  if (camera.stream) {
    for (const track of camera.stream.getTracks()) track.stop();
    camera.stream = null;
  }
  el.cameraBox.classList.remove('is-on');
  el.preview.srcObject = null;
}

// ── Deaf turn: recording ────────────────────────────────────

async function onSignClick() {
  if (conv.phase === PHASE.RECORDING) return stopRecording('manual');
  if (conv.phase === PHASE.ERROR) return retryTurn();
  if (conv.phase !== PHASE.SIGN_READY || conv.turn !== SPEAKER.DEAF) return;

  const ok = await ensureCamera();
  if (!ok) {
    el.fileInput.click();
    return;
  }
  let mime = '';
  if (typeof MediaRecorder !== 'undefined') {
    mime = pickMimeType((t) => MediaRecorder.isTypeSupported(t));
  }
  if (!mime) {
    showToast('This browser cannot record video — pick a file instead.');
    el.fileInput.click();
    return;
  }

  try {
    conv.beginSigning();
  } catch (e) {
    return;
  }
  camera.mime = mime;
  camera.chunks = [];
  camera.lastBytes = 0;
  camera.startedAt = performance.now();
  camera.recorder = new MediaRecorder(camera.stream, { mimeType: mime, videoBitsPerSecond: 2_500_000 });
  camera.recorder.ondataavailable = (e) => {
    if (e.data && e.data.size) {
      camera.chunks.push(e.data);
      camera.lastBytes += e.data.size;
    }
  };
  camera.recorder.onstop = () => finishRecording();
  camera.recorder.onerror = () => {
    stopRecording('error');
  };
  camera.recorder.start(250);
  el.recBadge.hidden = false;
  el.recProgress.hidden = false;
  camera.timer = setInterval(tickRecording, 100);
  render();
}

function tickRecording() {
  const elapsed = performance.now() - camera.startedAt;
  el.recTime.textContent = formatClock(elapsed);
  const pct = Math.min(100, (elapsed / LIMITS.maxClipMs) * 100);
  el.recProgressBar.style.width = `${pct}%`;
  el.recProgress.classList.toggle('near', isNearLimit(elapsed));
  const why = shouldStop({ elapsedMs: elapsed, byteLength: camera.lastBytes });
  if (why) stopRecording(why);
}

function stopRecording(reason) {
  if (camera.timer) {
    clearInterval(camera.timer);
    camera.timer = null;
  }
  el.recBadge.hidden = true;
  el.recProgress.hidden = true;
  if (camera.recorder && camera.recorder.state !== 'inactive') {
    try {
      camera.recorder.stop();
    } catch {
      /* already stopping */
    }
  }
  if (reason === 'size') showToast('That clip reached the size limit — sending what we have.');
}

async function finishRecording() {
  const elapsed = performance.now() - camera.startedAt;
  const blob = new Blob(camera.chunks, { type: containerMimeType(camera.mime) });
  camera.chunks = [];
  stopCamera();
  if (!blob.size) {
    try {
      conv.setTurn(SPEAKER.DEAF);
    } catch {
      /* nothing to do */
    }
    showToast('Nothing was recorded — try again.');
    render();
    return;
  }
  await sendClip({ blob, mimeType: containerMimeType(camera.mime), durationMs: Math.round(elapsed) });
}

async function onFilePicked(e) {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;
  if (conv.phase !== PHASE.SIGN_READY && conv.phase !== PHASE.ERROR) {
    showToast('Finish the current turn first.');
    return;
  }
  if (conv.phase === PHASE.SIGN_READY) conv.beginSigning();
  await sendClip({
    blob: file,
    mimeType: containerMimeType(file.type || 'video/mp4'),
    durationMs: 0,
    fileName: file.name,
  });
}

async function sendClip(clip) {
  clip.translationId = null;
  clip.id = `clip_${Date.now().toString(36)}`;
  conv.finishSigning(clip);
  render();
  await translate(clip);
}

// ── Deaf turn: translation ──────────────────────────────────

async function translate(clip) {
  const key = apiKey();
  if (!key) {
    setThinking('Sample mode — no API key, showing a sample turn…');
    await delay(1100);
    const s = sampleTranslationFor(sampleIndex);
    sampleIndex += 1;
    conv.completeTranslation({
      text: s.text,
      segments: s.segments,
      confidence: s.confidence,
      source: 'sample',
      durationMs: clip.durationMs,
    });
    afterDeafTurn();
    return;
  }

  setThinking('Sending the clip…');
  const controller = new AbortController();
  translationAbort = controller;
  const startedAt = Date.now();
  try {
    const bytes = new Uint8Array(await clip.blob.arrayBuffer());
    const base64 = bytesToBase64(bytes);
    const job = await translateClip({
      fetchImpl: fetch.bind(globalThis),
      apiBase,
      apiKey: key,
      base64,
      mimeType: clip.mimeType,
      model: settings.model,
      language: CONFIG.language,
      signLanguage: CONFIG.signLanguage,
      idempotencyKey: makeIdempotencyKey(),
      signal: controller.signal,
      onProgress: (p) => {
        const secs = Math.round((Date.now() - startedAt) / 1000);
        const label = p.status === 'in_progress' ? 'Reading the signs' : 'Waiting for a slot';
        setThinking(`${label}… ${secs}s`);
      },
      poll: { intervalMs: 900, maxIntervalMs: 3000, timeoutMs: 150000 },
    });
    const { text, segments, confidence } = readResult(job);
    conv.completeTranslation({ text, segments, confidence, source: 'api', durationMs: clip.durationMs });
    afterDeafTurn();
  } catch (err) {
    if (err instanceof SignSpeakError && err.code === 'aborted') {
      conv.setTurn(SPEAKER.DEAF);
      render();
      return;
    }
    const message = err && err.message ? err.message : 'The translation failed.';
    const hint = (err && err.hint) || (/no text/i.test(message)
      ? 'The camera has to see a person signing — hands and face in frame, one or two sentences.'
      : 'Try the turn again.');
    conv.failTranslation({ message, hint, retryable: true });
    render();
  } finally {
    translationAbort = null;
  }
}

function afterDeafTurn() {
  const last = conv.entries[conv.entries.length - 1];
  if (last && settings.voice && last.speaker === SPEAKER.DEAF) speak(last.text);
  // The camera belongs to the signer's turn: close it while the hearing person
  // speaks, so the room does not watch itself and the microphone is clean.
  stopCamera();
  render();
}

function retryTurn() {
  try {
    conv.retryTranslation();
  } catch {
    return;
  }
  const clip = conv.state().clip;
  render();
  if (clip) translate(clip);
}

function cancelTranslation() {
  if (translationAbort) translationAbort.abort();
}

// ── Hearing turn ────────────────────────────────────────────

function speechAvailable() {
  return typeof window !== 'undefined' && !!(window.SpeechRecognition || window.webkitSpeechRecognition);
}

function onMicClick() {
  if (recognition) return stopListening();
  if (!speechAvailable()) {
    showToast('Speech isn\'t available in this browser — type instead.');
    el.typeInput.focus();
    return;
  }
  if (conv.turn !== SPEAKER.HEARING) {
    showToast('It\'s not the hearing person\'s turn.');
    return;
  }
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  recognition = new SR();
  recognition.lang = 'en-US';
  recognition.interimResults = true;
  recognition.continuous = false;
  recognition.onresult = (event) => {
    let interim = '';
    let final = '';
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const r = event.results[i];
      if (r.isFinal) final += r[0].transcript;
      else interim += r[0].transcript;
    }
    if (interim) conv.setInterim(interim);
    if (final.trim()) {
      try {
        conv.addHearingText({ text: final, source: 'speech' });
        ensureCamera();
      } catch {
        /* turn already moved */
      }
    }
  };
  recognition.onerror = (event) => {
    const code = event && event.error;
    if (code === 'not-allowed' || code === 'service-not-allowed') {
      showToast('Microphone blocked — type what they said instead.');
    } else if (code === 'no-speech') {
      showToast('No speech heard. Try again.');
    }
    stopListening();
  };
  recognition.onend = () => {
    if (conv.phase === PHASE.LISTENING) conv.endListening();
    recognition = null;
    render();
  };
  try {
    conv.beginListening();
    recognition.start();
    render();
  } catch (e) {
    recognition = null;
    showToast('Could not start listening.');
    render();
  }
}

function stopListening() {
  if (recognition) {
    try {
      recognition.stop();
    } catch {
      /* already stopped */
    }
  }
  recognition = null;
  if (conv.phase === PHASE.LISTENING) conv.endListening();
  render();
}

function onSubmitHearing(e) {
  e.preventDefault();
  const text = el.typeInput.value.trim();
  if (!text) return;
  try {
    conv.addHearingText({ text, source: 'typed' });
    el.typeInput.value = '';
    ensureCamera();
  } catch {
    showToast('Wait for the current turn to finish.');
  }
  render();
}

// ── voice ───────────────────────────────────────────────────

function speak(text) {
  if (!window.speechSynthesis || !text) return;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(speakableText(text));
    u.lang = 'en-US';
    u.rate = 0.98;
    window.speechSynthesis.speak(u);
  } catch {
    /* a browser without speech is fine */
  }
}

// ── rendering ───────────────────────────────────────────────

function render(state = conv.state()) {
  const active = state.active;
  el.startScreen.hidden = active;
  el.convScreen.hidden = !active;
  renderKeyState();
  if (!active) {
    stopCamera();
    return;
  }

  renderTurnbar(state);
  renderTranscript(state);
  renderThinking(state);
  renderError(state);
  renderControls(state);
}

function renderTurnbar(state) {
  const { phase, turn } = state;
  let who = 'deaf';
  let text = 'Deaf person\'s turn — sign when ready';
  let meta = '';
  if (phase === PHASE.RECORDING) {
    who = 'busy';
    text = 'Recording — tap Stop when the sentence is done';
  } else if (phase === PHASE.TRANSLATING) {
    who = 'busy';
    text = 'Turning the signs into English…';
  } else if (phase === PHASE.ERROR) {
    who = 'error';
    text = 'That turn didn\'t go through';
  } else if (phase === PHASE.LISTENING) {
    who = 'hearing';
    text = 'Hearing person is talking — it becomes text as they speak';
  } else if (turn === SPEAKER.HEARING) {
    who = 'hearing';
    text = 'Hearing person\'s turn — speak or type';
  }
  if (state.clip && state.clip.durationMs) meta = formatSeconds(state.clip.durationMs);
  el.turnbar.dataset.who = who;
  el.turnbarText.textContent = text;
  el.turnbarMeta.textContent = meta;
}

function renderTranscript(state) {
  const entries = state.entries;
  el.emptyTranscript.hidden = entries.length > 0;
  el.turnCount.textContent = entries.length ? `${entries.length} ${entries.length === 1 ? 'turn' : 'turns'}` : '';
  const nearBottom = el.transcript.scrollHeight - el.transcript.scrollTop - el.transcript.clientHeight < 80;

  el.transcript.innerHTML = entries.map(turnHtml).join('');
  if (nearBottom) el.transcript.scrollTop = el.transcript.scrollHeight;

  const last = entries[entries.length - 1];
  if (last && last.id !== lastAnnouncedId) {
    lastAnnouncedId = last.id;
    const who = last.speaker === SPEAKER.DEAF ? 'Deaf signer' : 'Hearing person';
    announce(`${who}: ${last.text}`);
  }
}

function turnHtml(entry) {
  const who = entry.speaker === SPEAKER.DEAF ? 'Deaf signer' : 'Hearing person';
  // 24-hour, locale-neutral: the interface is English for everyone who opens it.
  const time = new Date(entry.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  const band = confidenceBand(entry.confidence);
  const tags = [];
  if (entry.source === 'sample') tags.push('<span class="tag sample">sample</span>');
  if (band === 'low') tags.push('<span class="tag low">check this</span>');
  else if (band === 'medium') tags.push('<span class="tag medium">fair</span>');
  const len = entry.durationMs ? ` · ${formatSeconds(entry.durationMs)}` : '';
  return `
    <article class="turn" data-who="${entry.speaker}" data-id="${escapeHtml(entry.id)}">
      <div class="turn-meta">
        <span class="turn-who">${who}</span>
        <span>${time}${len}</span>
        ${tags.join('')}
      </div>
      <p class="turn-text">${escapeHtml(entry.text)}</p>
      <div class="turn-actions">
        <button class="ghost tiny" type="button" data-act="speak" data-id="${escapeHtml(entry.id)}">Speak</button>
        <button class="ghost tiny" type="button" data-act="copy" data-id="${escapeHtml(entry.id)}">Copy</button>
      </div>
    </article>`;
}

function renderThinking(state) {
  const busy = state.phase === PHASE.TRANSLATING;
  el.thinking.hidden = !busy;
  if (!busy) return;
  if (!el.thinkingText.textContent.trim()) el.thinkingText.textContent = 'Translating the turn…';
}

function setThinking(text) {
  el.thinkingText.textContent = text;
  el.thinking.hidden = false;
}

function renderError(state) {
  const err = state.lastError;
  const show = state.phase === PHASE.ERROR && !!err;
  el.errorCard.hidden = !show;
  if (!show) return;
  el.errorText.textContent = err.message || 'Something went wrong.';
  el.errorHint.textContent = err.hint || '';
  el.retryBtn.hidden = !state.clip;
  el.dismissErrBtn.hidden = !state.clip;
}

function renderControls(state) {
  const recording = state.phase === PHASE.RECORDING;
  const translating = state.phase === PHASE.TRANSLATING;
  const deafTurn = state.turn === SPEAKER.DEAF;
  const hearingTurn = state.turn === SPEAKER.HEARING;

  el.signBtn.classList.toggle('is-recording', recording);
  el.signBtnLabel.textContent = recording ? 'Stop' : state.phase === PHASE.ERROR ? 'Try again' : 'Sign';
  el.signBtn.disabled = !(deafTurn && (state.phase === PHASE.SIGN_READY || state.phase === PHASE.RECORDING || state.phase === PHASE.ERROR));
  el.signBtn.setAttribute('aria-label', recording ? 'Stop recording' : 'Start signing');

  el.signHint.textContent = recording
    ? 'Tap Stop when you finish the sentence. It stops on its own at 20 seconds.'
    : hearingTurn
      ? 'Waiting for the hearing person. The camera is off until your next turn.'
      : 'Sign at a normal speed, then stop. One or two sentences fits best.';

  const micOn = !!recognition;
  el.micBtn.setAttribute('aria-pressed', String(micOn));
  el.micBtn.disabled = !hearingTurn || state.phase === PHASE.ERROR;
  el.typeInput.disabled = !hearingTurn || state.phase === PHASE.ERROR;
  el.composer.querySelector('.send').disabled = !hearingTurn || state.phase === PHASE.ERROR;

  const speech = speechAvailable();
  el.composerHint.hidden = speech;
  if (!speech) el.composerHint.textContent = 'Speech recognition isn\'t available in this browser — typing works the same way.';

  el.interim.hidden = !state.interim;
  el.interim.textContent = state.interim;

  el.cancelBtn.hidden = !translating;
  el.undoBtn.disabled = !state.entries.length || recording || translating;
}

function announce(text) {
  el.announcer.textContent = text;
}

function showToast(text, ms = 3200) {
  el.toast.textContent = text;
  el.toast.hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.toast.hidden = true;
  }, ms);
}

function delay(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function makeIdempotencyKey() {
  if (globalThis.crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `idem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

// ── actions ─────────────────────────────────────────────────

function onUndo() {
  try {
    conv.undoLast();
  } catch (e) {
    showToast('Wait for this turn to finish.');
  }
  render();
}

function onEnd() {
  stopCamera();
  stopListening();
  conv.clear();
  lastAnnouncedId = null;
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function onSave() {
  const entries = conv.entries;
  if (!entries.length) {
    showToast('Nothing to save yet.');
    return;
  }
  const text = toPlainTranscript(entries, { startedAt: conv.startedAt });
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  a.href = url;
  a.download = `signturn-${stamp}.txt`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  showToast('Transcript saved.');
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    showToast('Copied.');
  } catch {
    showToast('This browser would not copy — select the text instead.');
  }
}

// ── wiring ──────────────────────────────────────────────────

function wire() {
  el.startBtn.addEventListener('click', () => startConversation());
  el.sampleBtn.addEventListener('click', () => startConversation({ sample: true }));
  el.settingsSample.addEventListener('click', () => {
    el.settings.close();
    startConversation({ sample: true });
  });

  el.signBtn.addEventListener('click', onSignClick);
  el.fileBtn.addEventListener('click', () => el.fileInput.click());
  el.fileInput.addEventListener('change', onFilePicked);
  el.cancelBtn.addEventListener('click', cancelTranslation);
  el.retryBtn.addEventListener('click', retryTurn);
  el.dismissErrBtn.addEventListener('click', () => {
    conv.setTurn(SPEAKER.DEAF);
    render();
  });

  el.micBtn.addEventListener('click', onMicClick);
  el.composer.addEventListener('submit', onSubmitHearing);
  el.undoBtn.addEventListener('click', onUndo);
  el.saveBtn.addEventListener('click', onSave);
  el.endBtn.addEventListener('click', onEnd);

  el.transcript.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const entry = conv.entries.find((x) => x.id === btn.dataset.id);
    if (!entry) return;
    if (btn.dataset.act === 'speak') speak(entry.text);
    if (btn.dataset.act === 'copy') copyText(entry.text);
  });

  el.settingsBtn.addEventListener('click', () => {
    el.keyInput.value = settings.apiKey ? '••••••••' : '';
    el.keyInput.dataset.saved = settings.apiKey ? '1' : '';
    el.modelNote.textContent = (MODELS.find((m) => m.id === settings.model) || MODELS[1]).note;
    el.settings.showModal();
  });
  el.keySave.addEventListener('click', () => {
    const value = el.keyInput.value.trim();
    if (!value || value.startsWith('••')) {
      showToast('Paste a key first.');
      return;
    }
    saveSettings({ ...settings, apiKey: value });
    el.keyInput.value = '••••••••';
    el.keyInput.dataset.saved = '1';
    showToast('Key saved in this browser.');
  });
  el.keyClear.addEventListener('click', () => {
    saveSettings({ ...settings, apiKey: '' });
    el.keyInput.value = '';
    el.keyInput.dataset.saved = '';
    showToast('Key removed.');
  });
  el.modelSelect.addEventListener('change', () => {
    saveSettings({ ...settings, model: el.modelSelect.value });
    el.modelNote.textContent = (MODELS.find((m) => m.id === settings.model) || MODELS[1]).note;
  });
  el.voiceToggle.addEventListener('change', () => saveSettings({ ...settings, voice: el.voiceToggle.checked }));

  for (const btn of document.querySelectorAll('[data-size]')) {
    btn.addEventListener('click', () => saveSettings({ ...settings, textSize: btn.dataset.size }));
  }
  for (const btn of document.querySelectorAll('[data-theme]')) {
    btn.addEventListener('click', () => saveSettings({ ...settings, theme: btn.dataset.theme }));
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && recognition) stopListening();
  });
}

function init() {
  for (const m of MODELS) {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = m.label;
    el.modelSelect.appendChild(opt);
  }
  el.modelSelect.value = settings.model;
  applyAppearance();
  renderKeyState();
  el.buildNote.textContent = `Model ${settings.model} · API ${apiBase.replace('https://', '')}`;
  wire();
  conv.subscribe((state) => render(state));
  render();
}

init();
