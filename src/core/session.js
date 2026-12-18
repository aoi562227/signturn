// session.js — who is talking, whose turn it is, and the transcript.
//
// A conversation between one Deaf person and one hearing person has exactly
// one turn at a time. This module owns that rule so the page can be a renderer
// and the tests can drive every branch without a camera.

export const SPEAKER = { DEAF: 'deaf', HEARING: 'hearing' };

export const PHASE = {
  IDLE: 'idle',            // before the conversation starts
  SIGN_READY: 'sign_ready',// Deaf person's turn, waiting for them to sign
  RECORDING: 'recording',  // camera is recording
  TRANSLATING: 'translating',
  HEAR_READY: 'hear_ready',// hearing person's turn
  LISTENING: 'listening',  // hearing person's speech is being transcribed
  ERROR: 'error',          // a turn failed; the clip is kept for a retry
};

const PHASES_BY_TURN = {
  [SPEAKER.DEAF]: new Set([PHASE.SIGN_READY, PHASE.RECORDING, PHASE.TRANSLATING, PHASE.ERROR]),
  [SPEAKER.HEARING]: new Set([PHASE.HEAR_READY, PHASE.LISTENING]),
};

let counter = 0;
function defaultId(prefix = 'e') {
  counter += 1;
  return `${prefix}_${Date.now().toString(36)}_${counter}`;
}

export class Conversation {
  constructor({ now = () => Date.now(), makeId = defaultId } = {}) {
    this.now = now;
    this.makeId = makeId;
    this.phase = PHASE.IDLE;
    this.turn = SPEAKER.DEAF;
    this.entries = [];
    this.clip = null;       // the pending clip, kept across a failed turn
    this.lastError = null;
    this.pendingId = null;  // id of the translation being polled
    this.interim = '';      // live speech text before it is committed
    this.startedAt = null;
    this.listeners = new Set();
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    const state = this.state();
    for (const fn of this.listeners) fn(state);
    return state;
  }

  state() {
    return {
      phase: this.phase,
      turn: this.turn,
      entries: this.entries,
      clip: this.clip,
      lastError: this.lastError,
      pendingId: this.pendingId,
      interim: this.interim,
      startedAt: this.startedAt,
      active: this.phase !== PHASE.IDLE,
    };
  }

  start({ speaker = SPEAKER.DEAF } = {}) {
    if (this.phase !== PHASE.IDLE) return this.state();
    this.startedAt = this.now();
    this.turn = speaker;
    this.phase = speaker === SPEAKER.DEAF ? PHASE.SIGN_READY : PHASE.HEAR_READY;
    return this.emit();
  }

  /** Deaf turn: the camera starts. */
  beginSigning() {
    if (this.phase === PHASE.ERROR) return this.retryTranslation();
    if (this.turn !== SPEAKER.DEAF || this.phase !== PHASE.SIGN_READY) {
      throw new Error(`Cannot begin signing in ${this.phase}.`);
    }
    this.phase = PHASE.RECORDING;
    return this.emit();
  }

  /** Deaf turn: recording stopped; the clip goes to the translator. */
  finishSigning(clip) {
    if (this.phase !== PHASE.RECORDING) throw new Error(`Cannot finish signing in ${this.phase}.`);
    if (!clip || !clip.mimeType) throw new Error('A clip needs its media type.');
    this.clip = clip;
    this.phase = PHASE.TRANSLATING;
    this.lastError = null;
    this.pendingId = clip.translationId || null;
    return this.emit();
  }

  retryTranslation() {
    if (this.phase !== PHASE.ERROR || !this.clip) throw new Error('Nothing to retry.');
    this.phase = PHASE.TRANSLATING;
    this.lastError = null;
    return this.emit();
  }

  failTranslation(error) {
    if (this.phase !== PHASE.TRANSLATING) return this.state();
    this.phase = PHASE.ERROR;
    this.lastError = error || { message: 'Something went wrong.' };
    return this.emit();
  }

  completeTranslation({ text, segments = [], confidence = null, source = 'api', durationMs = null } = {}) {
    if (this.phase !== PHASE.TRANSLATING) throw new Error(`No translation pending in ${this.phase}.`);
    const clean = String(text || '').trim();
    if (!clean) {
      return this.failTranslation({ message: 'The service returned no text for that turn.', retryable: true });
    }
    this.entries.push({
      id: this.makeId('s'),
      speaker: SPEAKER.DEAF,
      text: clean,
      at: this.now(),
      source,
      segments,
      confidence,
      durationMs: durationMs ?? (this.clip ? this.clip.durationMs : null),
    });
    this.clip = null;
    this.pendingId = null;
    this.turn = SPEAKER.HEARING;
    this.phase = PHASE.HEAR_READY;
    return this.emit();
  }

  /** Hearing turn: speech-to-text or typing. */
  beginListening() {
    if (this.turn !== SPEAKER.HEARING || this.phase !== PHASE.HEAR_READY) {
      throw new Error(`Cannot listen in ${this.phase}.`);
    }
    this.phase = PHASE.LISTENING;
    return this.emit();
  }

  setInterim(text) {
    this.interim = String(text || '');
    return this.emit();
  }

  endListening() {
    if (this.phase === PHASE.LISTENING) {
      this.phase = PHASE.HEAR_READY;
      this.interim = '';
      return this.emit();
    }
    return this.state();
  }

  /** A hearing-person turn that is finished (speech committed or text typed). */
  addHearingText({ text, source = 'typed' } = {}) {
    if (this.turn !== SPEAKER.HEARING) throw new Error('It is not the hearing person\'s turn.');
    if (this.phase === PHASE.ERROR) throw new Error('Finish the failed turn first.');
    const clean = String(text || '').trim();
    if (!clean) {
      if (this.phase === PHASE.LISTENING) return this.endListening();
      return this.state();
    }
    this.entries.push({ id: this.makeId('h'), speaker: SPEAKER.HEARING, text: clean, at: this.now(), source });
    this.interim = '';
    this.turn = SPEAKER.DEAF;
    this.phase = PHASE.SIGN_READY;
    return this.emit();
  }

  /** "I need to go back" — put the turn back with whoever had it. */
  setTurn(speaker) {
    if (!PHASES_BY_TURN[speaker]) throw new Error(`Unknown speaker ${speaker}.`);
    if (this.phase === PHASE.RECORDING || this.phase === PHASE.TRANSLATING || this.phase === PHASE.LISTENING) {
      throw new Error('Cannot change turns while a turn is running.');
    }
    this.turn = speaker;
    this.phase = speaker === SPEAKER.DEAF ? PHASE.SIGN_READY : PHASE.HEAR_READY;
    this.clip = null;
    this.lastError = null;
    return this.emit();
  }

  /** Remove the last entry and give that person the turn again. */
  undoLast() {
    if (!this.entries.length) return this.state();
    if (this.phase === PHASE.RECORDING || this.phase === PHASE.TRANSLATING) throw new Error('Wait for the current turn to finish.');
    const removed = this.entries.pop();
    this.turn = removed.speaker;
    this.phase = removed.speaker === SPEAKER.DEAF ? PHASE.SIGN_READY : PHASE.HEAR_READY;
    this.interim = '';
    this.clip = null;
    return this.emit();
  }

  /** Load a saved or sample transcript, then give the turn to whoever spoke last's opposite. */
  importEntries(list) {
    if (!Array.isArray(list)) throw new Error('Entries must be an array.');
    this.entries = list.map((e) => ({ ...e, id: e.id || this.makeId(e.speaker === SPEAKER.HEARING ? 'h' : 's') }));
    const last = this.entries[this.entries.length - 1];
    this.turn = !last || last.speaker === SPEAKER.HEARING ? SPEAKER.DEAF : SPEAKER.HEARING;
    this.phase = this.turn === SPEAKER.DEAF ? PHASE.SIGN_READY : PHASE.HEAR_READY;
    this.clip = null;
    this.lastError = null;
    this.interim = '';
    if (this.startedAt === null) this.startedAt = this.now();
    return this.emit();
  }

  clear() {
    this.phase = PHASE.IDLE;
    this.turn = SPEAKER.DEAF;
    this.entries = [];
    this.clip = null;
    this.lastError = null;
    this.pendingId = null;
    this.interim = '';
    this.startedAt = null;
    return this.emit();
  }

  /** For tests and for saving a session to storage. */
  snapshot() {
    return {
      phase: this.phase,
      turn: this.turn,
      startedAt: this.startedAt,
      entries: this.entries.map((e) => ({ ...e })),
    };
  }
}
