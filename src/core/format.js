// format.js — pure text/number helpers shared by the page and the tests.
// No DOM, no network: everything here runs the same in the browser and in node.

/** "0:07", "1:03" — for the recording timer. */
export function formatClock(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** "0:07.4" — one decimal, for the clip length shown on a transcript card. */
export function formatSeconds(ms) {
  const s = Math.max(0, ms) / 1000;
  return s < 60 ? `${s.toFixed(1)}s` : `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`;
}

/**
 * Sign-Speak returns confidences as log base e. Recover 0..1.
 * Returns null when the value is missing or not a number.
 */
export function confidenceFromLogprob(logprob) {
  if (typeof logprob !== 'number' || !Number.isFinite(logprob)) return null;
  const p = Math.exp(logprob);
  return Math.min(1, Math.max(0, p));
}

/**
 * Band a confidence for display. The bands are deliberately coarse:
 * a number with three decimals claims more certainty than the model has.
 */
export function confidenceBand(p) {
  if (typeof p !== 'number' || !Number.isFinite(p)) return null;
  if (p >= 0.85) return 'high';
  if (p >= 0.6) return 'medium';
  return 'low';
}

/** Join timed segments into one line of text. */
export function segmentsToText(segments) {
  if (!Array.isArray(segments)) return '';
  return segments
    .map((s) => (typeof s === 'string' ? s : s && s.text))
    .filter((t) => typeof t === 'string' && t.trim().length)
    .map((t) => t.trim())
    .join(' ')
    .replace(/\s+([,.!?;:])/g, '$1')
    .trim();
}

/** Whole conversation as plain text, for saving or copying. */
export function toPlainTranscript(entries, { header = true, startedAt = null } = {}) {
  const lines = [];
  if (header) {
    lines.push('SignTurn conversation');
    if (startedAt) lines.push(new Date(startedAt).toString());
    lines.push('');
  }
  for (const e of entries) {
    const who = e.speaker === 'deaf' ? 'Deaf signer' : 'Hearing person';
    const stamp = new Date(e.at).toTimeString().slice(0, 5);
    lines.push(`[${stamp}] ${who}: ${e.text}`);
  }
  return lines.join('\n').trimEnd() + '\n';
}

/** SRT timecode: HH:MM:SS,mmm */
export function srtTime(ms) {
  const t = Math.max(0, Math.round(ms));
  const h = Math.floor(t / 3600000);
  const m = Math.floor((t % 3600000) / 60000);
  const s = Math.floor((t % 60000) / 1000);
  const ms3 = t % 1000;
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(h)}:${p(m)}:${p(s)},${p(ms3, 3)}`;
}

/**
 * Subtitle file for the signed turns only — what a caption file of the
 * hearing person's speech would look like next to it.
 */
export function toSrt(segments, offsetMs = 0) {
  if (!Array.isArray(segments) || !segments.length) return '';
  return segments
    .map((s, i) => {
      const start = (s.start ?? s.startMs ?? 0) * (s.start !== undefined && s.start < 10000 ? 1000 : 1);
      const end = (s.end ?? s.endMs ?? 0) * (s.end !== undefined && s.end < 10000 ? 1000 : 1);
      return `${i + 1}\n${srtTime(offsetMs + start)} --> ${srtTime(offsetMs + end)}\n${String(s.text ?? '').trim()}\n`;
    })
    .join('\n');
}

/**
 * Text prepared for a speech synthesizer: no markup, one sentence flow,
 * cut at a word boundary rather than mid-word.
 */
export function speakableText(text, maxChars = 280) {
  let t = String(text ?? '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.!?;:])/g, '$1')
    .trim();
  if (!t) return '';
  if (!/[.!?]$/.test(t)) t += '.';
  if (t.length <= maxChars) return t;
  const cut = t.slice(0, maxChars);
  const at = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '), cut.lastIndexOf(' '));
  return at > maxChars * 0.5 ? cut.slice(0, at + 1).trim() : cut.trim() + '…';
}

/** Split into sentence-sized pieces, so long text can be spoken in order. */
export function sentenceChunks(text, maxChars = 220) {
  const parts = String(text ?? '')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  // A single sentence longer than the limit is cut at word boundaries, so no
  // chunk is ever much longer than the caller asked for.
  const fitted = [];
  for (const p of parts) {
    if (p.length <= maxChars) {
      fitted.push(p);
      continue;
    }
    let line = '';
    for (const word of p.split(' ')) {
      if ((line + ' ' + word).trim().length > maxChars && line) {
        fitted.push(line.trim());
        line = word;
      } else {
        line = (line + ' ' + word).trim();
      }
    }
    if (line) fitted.push(line.trim());
  }

  const out = [];
  let buf = '';
  for (const p of fitted) {
    if ((buf + ' ' + p).trim().length > maxChars && buf) {
      out.push(buf.trim());
      buf = p;
    } else {
      buf = (buf + ' ' + p).trim();
    }
  }
  if (buf) out.push(buf);
  return out;
}

export function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Word count is a rough reading-effort signal for the big-text view. */
export function wordCount(text) {
  const t = String(text ?? '').trim();
  return t ? t.split(/\s+/).length : 0;
}
