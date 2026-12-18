// recorder.js — the parts of camera recording that can be reasoned about
// without a camera. The page supplies MediaRecorder and getUserMedia; these
// helpers decide formats, limits and the encoding the API receives.

/**
 * Browsers disagree about what they can record. MP4 first: the service reads
 * the media type from the bytes, and an H.264 MP4 is what every tool expects.
 */
export const MIME_CANDIDATES = [
  'video/mp4;codecs=avc1.42E01E',
  'video/mp4',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
];

export function pickMimeType(isSupported, candidates = MIME_CANDIDATES) {
  for (const c of candidates) {
    try {
      if (isSupported(c)) return c;
    } catch {
      /* a browser that throws on a type simply does not have it */
    }
  }
  return '';
}

/** The API takes a plain media type, not the codec parameters. */
export function containerMimeType(mimeType) {
  if (!mimeType) return 'video/webm';
  return String(mimeType).split(';')[0].trim().toLowerCase();
}

/** Inline input is capped at 100 MB by the API; stay well inside it. */
export function estimateBase64Length(byteLength) {
  if (!Number.isFinite(byteLength) || byteLength <= 0) return 0;
  return 4 * Math.ceil(byteLength / 3);
}

export const LIMITS = {
  maxClipMs: 20000,        // a turn is a sentence or two, not a monologue
  warnBeforeMs: 15000,
  maxInlineBytes: 12 * 1024 * 1024, // ~16 MB once base64 encoded
};

/** True when a recording should stop on its own. */
export function shouldStop({ elapsedMs, byteLength = 0, limits = LIMITS }) {
  if (elapsedMs >= limits.maxClipMs) return 'time';
  if (byteLength >= limits.maxInlineBytes) return 'size';
  return '';
}

export function isNearLimit(elapsedMs, limits = LIMITS) {
  return elapsedMs >= limits.warnBeforeMs;
}

/** Portable base64 for a byte array (browsers and node). */
export function bytesToBase64(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (typeof globalThis.btoa === 'function') {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < arr.length; i += chunk) {
      binary += String.fromCharCode.apply(null, arr.subarray(i, i + chunk));
    }
    return globalThis.btoa(binary);
  }
  // node
  return Buffer.from(arr).toString('base64');
}

/** Human label for what the browser is about to record. */
export function formatLabel(mimeType) {
  const c = containerMimeType(mimeType);
  return c === 'video/mp4' ? 'MP4' : c === 'video/webm' ? 'WebM' : c || 'unknown';
}
