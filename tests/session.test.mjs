import test from 'node:test';
import assert from 'node:assert/strict';
import { Conversation, SPEAKER, PHASE } from '../src/core/session.js';

function makeConv() {
  let t = 1_700_000_000_000;
  let n = 0;
  return new Conversation({ now: () => (t += 1000), makeId: (p = 'e') => `${p}${++n}` });
}

test('a conversation starts on the Deaf person\'s turn', () => {
  const c = makeConv();
  assert.equal(c.phase, PHASE.IDLE);
  c.start();
  assert.equal(c.phase, PHASE.SIGN_READY);
  assert.equal(c.turn, SPEAKER.DEAF);
  assert.ok(c.startedAt);
});

test('a signed turn goes recording → translating → hearing turn', () => {
  const c = makeConv();
  c.start();
  c.beginSigning();
  assert.equal(c.phase, PHASE.RECORDING);
  c.finishSigning({ mimeType: 'video/webm', durationMs: 5400 });
  assert.equal(c.phase, PHASE.TRANSLATING);
  c.completeTranslation({ text: 'Hello.', segments: [{ text: 'Hello.' }], confidence: 0.8 });
  assert.equal(c.turn, SPEAKER.HEARING);
  assert.equal(c.phase, PHASE.HEAR_READY);
  assert.equal(c.entries.length, 1);
  assert.equal(c.entries[0].speaker, SPEAKER.DEAF);
  assert.equal(c.clip, null);
});

test('you cannot record out of turn', () => {
  const c = makeConv();
  c.start();
  c.beginSigning();
  c.finishSigning({ mimeType: 'video/webm', durationMs: 3000 });
  c.completeTranslation({ text: 'Hi.' });
  assert.throws(() => c.beginSigning(), /Cannot begin signing/);
});

test('typing a hearing turn hands the turn back to the signer', () => {
  const c = makeConv();
  c.start();
  c.beginSigning();
  c.finishSigning({ mimeType: 'video/webm', durationMs: 3000 });
  c.completeTranslation({ text: 'Table for two.' });
  c.addHearingText({ text: 'Right this way.' });
  assert.equal(c.turn, SPEAKER.DEAF);
  assert.equal(c.phase, PHASE.SIGN_READY);
  assert.equal(c.entries.length, 2);
});

test('empty hearing text does not create a turn', () => {
  const c = makeConv();
  c.start();
  c.beginSigning();
  c.finishSigning({ mimeType: 'video/webm', durationMs: 1000 });
  c.completeTranslation({ text: 'Hi.' });
  const before = c.entries.length;
  c.addHearingText({ text: '   ' });
  assert.equal(c.entries.length, before);
  assert.equal(c.turn, SPEAKER.HEARING);
});

test('a failed translation keeps the clip and can be retried', () => {
  const c = makeConv();
  c.start();
  c.beginSigning();
  c.finishSigning({ mimeType: 'video/webm', durationMs: 2200 });
  c.failTranslation({ message: 'Network down', retryable: true });
  assert.equal(c.phase, PHASE.ERROR);
  assert.ok(c.clip);
  c.retryTranslation();
  assert.equal(c.phase, PHASE.TRANSLATING);
  assert.equal(c.lastError, null);
  c.completeTranslation({ text: 'Second try works.' });
  assert.equal(c.entries.length, 1);
});

test('an empty translation is a failure, not a blank turn', () => {
  const c = makeConv();
  c.start();
  c.beginSigning();
  c.finishSigning({ mimeType: 'video/webm', durationMs: 2000 });
  c.completeTranslation({ text: '   ' });
  assert.equal(c.phase, PHASE.ERROR);
  assert.equal(c.entries.length, 0);
});

test('undo removes the last turn and gives it back', () => {
  const c = makeConv();
  c.start();
  c.beginSigning();
  c.finishSigning({ mimeType: 'video/webm', durationMs: 2000 });
  c.completeTranslation({ text: 'First.' });
  c.addHearingText({ text: 'Second.' });
  c.undoLast();
  assert.equal(c.entries.length, 1);
  assert.equal(c.turn, SPEAKER.HEARING);
  c.undoLast();
  assert.equal(c.entries.length, 0);
  assert.equal(c.turn, SPEAKER.DEAF);
});

test('turns cannot be switched mid-recording', () => {
  const c = makeConv();
  c.start();
  c.beginSigning();
  assert.throws(() => c.setTurn(SPEAKER.HEARING), /Cannot change turns/);
});

test('importing a transcript resumes with the right person', () => {
  const c = makeConv();
  c.importEntries([
    { speaker: 'deaf', text: 'A', at: 1 },
    { speaker: 'hearing', text: 'B', at: 2 },
  ]);
  assert.equal(c.entries.length, 2);
  assert.equal(c.turn, SPEAKER.DEAF);
  c.importEntries([{ speaker: 'deaf', text: 'A', at: 1 }]);
  assert.equal(c.turn, SPEAKER.HEARING);
});

test('listening is only available to the hearing person', () => {
  const c = makeConv();
  c.start();
  assert.throws(() => c.beginListening(), /Cannot listen/);
});

test('state listeners see every change and can unsubscribe', () => {
  const c = makeConv();
  const seen = [];
  const off = c.subscribe((s) => seen.push(s.phase));
  c.start();
  c.beginSigning();
  off();
  c.finishSigning({ mimeType: 'video/webm', durationMs: 1500 });
  assert.deepEqual(seen, [PHASE.SIGN_READY, PHASE.RECORDING]);
});

test('a snapshot copies the entries rather than aliasing them', () => {
  const c = makeConv();
  c.start();
  c.beginSigning();
  c.finishSigning({ mimeType: 'video/webm', durationMs: 1500 });
  c.completeTranslation({ text: 'Keep me.' });
  const snap = c.snapshot();
  snap.entries[0].text = 'changed';
  assert.equal(c.entries[0].text, 'Keep me.');
});
