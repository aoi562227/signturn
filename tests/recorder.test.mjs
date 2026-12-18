import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MIME_CANDIDATES, pickMimeType, containerMimeType, estimateBase64Length, shouldStop,
  isNearLimit, bytesToBase64, formatLabel, LIMITS,
} from '../src/core/recorder.js';

test('MP4 wins when the browser can record it', () => {
  assert.equal(pickMimeType((t) => t.startsWith('video/mp4')), 'video/mp4;codecs=avc1.42E01E');
});

test('WebM is the fallback for browsers without MP4 recording', () => {
  assert.equal(pickMimeType((t) => t.startsWith('video/webm')), 'video/webm;codecs=vp9');
});

test('a browser that supports nothing returns an empty choice, not a guess', () => {
  assert.equal(pickMimeType(() => false), '');
});

test('a browser that throws on a type is treated as not supporting it', () => {
  const weird = (t) => {
    if (t.includes('mp4')) throw new Error('nope');
    return t === 'video/webm';
  };
  assert.equal(pickMimeType(weird), 'video/webm');
});

test('the API receives a plain media type', () => {
  assert.equal(containerMimeType('video/webm;codecs=vp9'), 'video/webm');
  assert.equal(containerMimeType('video/mp4;codecs=avc1.42E01E'), 'video/mp4');
  assert.equal(containerMimeType(''), 'video/webm');
});

test('base64 growth is accounted for before sending', () => {
  assert.equal(estimateBase64Length(3), 4);
  assert.equal(estimateBase64Length(0), 0);
  assert.ok(estimateBase64Length(9 * 1024 * 1024) < 100 * 1024 * 1024);
});

test('a recording stops on time or on size, never past the limit', () => {
  assert.equal(shouldStop({ elapsedMs: 1000 }), '');
  assert.equal(shouldStop({ elapsedMs: LIMITS.maxClipMs }), 'time');
  assert.equal(shouldStop({ elapsedMs: 2000, byteLength: LIMITS.maxInlineBytes }), 'size');
  assert.equal(isNearLimit(14_000), false);
  assert.equal(isNearLimit(15_500), true);
});

test('bytes encode to base64 the same way everywhere', () => {
  assert.equal(bytesToBase64(new Uint8Array([72, 105])), 'SGk=');
  assert.equal(bytesToBase64(new Uint8Array([])), '');
});

test('the format label tells a person what is being recorded', () => {
  assert.equal(formatLabel('video/webm;codecs=vp9'), 'WebM');
  assert.equal(formatLabel('video/mp4'), 'MP4');
  assert.equal(formatLabel(''), 'WebM');
  assert.equal(MIME_CANDIDATES.at(-1), 'video/webm');
});
