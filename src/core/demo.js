// demo.js — what the page shows when there is no key, and the "play a sample
// conversation" walkthrough. Everything here is written down, not recognized:
// a sample card always says so.

/**
 * Stand-in translations for a recorded turn, in the shape the API returns.
 * They are ordinary ASL-to-English output for the situation the demo is set
 * in: a Deaf customer at a café counter.
 */
export const SAMPLE_TRANSLATIONS = [
  {
    text: "Hi. I'm Deaf. Can I get a table for two, please?",
    segments: [
      { start: 0, end: 1.2, text: 'Hi.', confidence: -0.18 },
      { start: 1.2, end: 3.1, text: "I'm Deaf.", confidence: -0.24 },
      { start: 3.1, end: 6.4, text: 'Can I get a table for two, please?', confidence: -0.31 },
    ],
  },
  {
    text: 'A booth would be better. May I see the menu?',
    segments: [
      { start: 0, end: 2.0, text: 'A booth would be better.', confidence: -0.29 },
      { start: 2.0, end: 4.2, text: 'May I see the menu?', confidence: -0.22 },
    ],
  },
  {
    text: 'One question. Does the soup have milk in it? I cannot have dairy.',
    segments: [
      { start: 0, end: 1.6, text: 'One question.', confidence: -0.33 },
      { start: 1.6, end: 5.0, text: 'Does the soup have milk in it?', confidence: -0.41 },
      { start: 5.0, end: 7.4, text: 'I cannot have dairy.', confidence: -0.27 },
    ],
  },
  {
    text: 'Thank you. Could we have two waters while we wait?',
    segments: [
      { start: 0, end: 1.4, text: 'Thank you.', confidence: -0.12 },
      { start: 1.4, end: 5.2, text: 'Could we have two waters while we wait?', confidence: -0.36 },
    ],
  },
];

export function sampleTranslationFor(index = 0) {
  const t = SAMPLE_TRANSLATIONS[index % SAMPLE_TRANSLATIONS.length];
  const confidence = t.segments.reduce((a, s) => a + Math.exp(s.confidence), 0) / t.segments.length;
  return { ...t, confidence };
}

/**
 * A whole exchange, both sides, for the walkthrough button. Offsets are
 * seconds from the start of the sample so the transcript reads in order.
 */
export const SAMPLE_CONVERSATION = [
  { speaker: 'deaf', at: 0, text: "Hi. I'm Deaf. Can I get a table for two, please?" },
  { speaker: 'hearing', at: 9, text: 'Of course. Would you like a table by the window, or a booth?' },
  { speaker: 'deaf', at: 18, text: 'A booth would be better. May I see the menu?' },
  { speaker: 'hearing', at: 27, text: 'Here you go. The soup today is tomato basil.' },
  { speaker: 'deaf', at: 36, text: 'One question. Does the soup have milk in it? I cannot have dairy.' },
  { speaker: 'hearing', at: 48, text: 'It does. I can ask the kitchen to make it with oat milk instead.' },
  { speaker: 'deaf', at: 58, text: 'That works. Thank you. Could we have two waters while we wait?' },
];

export function buildSampleEntries(makeId = ((i) => `sample_${i}`), now = 1_700_000_000_000) {
  return SAMPLE_CONVERSATION.map((turn, i) => ({
    id: makeId(i),
    speaker: turn.speaker,
    text: turn.text,
    at: now + turn.at * 1000,
    source: 'sample',
    confidence: turn.speaker === 'deaf' ? 0.72 + ((i % 3) * 0.05) : null,
    durationMs: turn.speaker === 'deaf' ? 6400 : null,
  }));
}
