import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatClock, formatSeconds, confidenceFromLogprob, confidenceBand, segmentsToText,
  toPlainTranscript, srtTime, toSrt, speakableText, sentenceChunks, escapeHtml, wordCount,
} from '../src/core/format.js';

test('formatClock pads seconds and keeps minutes', () => {
  assert.equal(formatClock(0), '0:00');
  assert.equal(formatClock(7300), '0:07');
  assert.equal(formatClock(63_000), '1:03');
});

test('formatSeconds keeps one decimal under a minute', () => {
  assert.equal(formatSeconds(6400), '6.4s');
  assert.equal(formatSeconds(75_000), '1m 15s');
});

test('confidence comes back from log base e and is clamped', () => {
  assert.ok(Math.abs(confidenceFromLogprob(0) - 1) < 1e-9);
  assert.ok(Math.abs(confidenceFromLogprob(Math.log(0.5)) - 0.5) < 1e-9);
  assert.equal(confidenceFromLogprob(undefined), null);
  assert.equal(confidenceFromLogprob(5), 1);
});

test('confidence bands are coarse on purpose', () => {
  assert.equal(confidenceBand(0.9), 'high');
  assert.equal(confidenceBand(0.7), 'medium');
  assert.equal(confidenceBand(0.3), 'low');
  assert.equal(confidenceBand(null), null);
});

test('segments join into one sentence-flow line', () => {
  const text = segmentsToText([
    { text: 'Hi.' },
    { text: "I'm Deaf." },
    { text: ' Table for two?' },
  ]);
  assert.equal(text, "Hi. I'm Deaf. Table for two?");
  assert.equal(segmentsToText(null), '');
});

test('plain transcript names both speakers and keeps order', () => {
  const entries = [
    { speaker: 'deaf', text: 'Hello.', at: Date.UTC(2026, 11, 18, 1, 0) },
    { speaker: 'hearing', text: 'Hi there.', at: Date.UTC(2026, 11, 18, 1, 1) },
  ];
  const out = toPlainTranscript(entries, { header: false });
  assert.match(out, /Deaf signer: Hello\./);
  assert.match(out, /Hearing person: Hi there\./);
  assert.ok(out.indexOf('Hello.') < out.indexOf('Hi there.'));
});

test('srt timecodes and cues are well formed', () => {
  assert.equal(srtTime(0), '00:00:00,000');
  assert.equal(srtTime(65_432), '00:01:05,432');
  assert.equal(srtTime(3_723_001), '01:02:03,001');
  const srt = toSrt([{ start: 1.5, end: 2.75, text: 'Hello.' }]);
  assert.equal(srt.trim().split('\n')[0], '1');
  assert.equal(srt.trim().split('\n')[1], '00:00:01,500 --> 00:00:02,750');
});

test('speakable text drops markup, closes the sentence and cuts at a word', () => {
  assert.equal(speakableText('  Hi   there  '), 'Hi there.');
  const long = speakableText('a'.repeat(50) + ' ' + 'b'.repeat(50) + ' ' + 'c'.repeat(50), 120);
  assert.ok(long.length <= 122);
  assert.ok(!/\s…/.test(long));
  assert.equal(speakableText(''), '');
});

test('sentence chunks keep every word once', () => {
  const chunks = sentenceChunks('One. Two. Three four five six seven eight nine ten eleven twelve.', 20);
  assert.equal(chunks.join(' '), 'One. Two. Three four five six seven eight nine ten eleven twelve.');
  for (const c of chunks) assert.ok(c.length <= 20 || c.split(' ').length === 1);
});

test('escaping keeps user text out of the markup', () => {
  assert.equal(escapeHtml('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');
  assert.equal(escapeHtml('a & b'), 'a &amp; b');
});

test('word count treats whitespace as text-free', () => {
  assert.equal(wordCount('  hello   world '), 2);
  assert.equal(wordCount(''), 0);
});
