// config.js — the handful of values that differ between a local run and a
// deployment. Nothing secret belongs here: this file is served to the browser.

export const CONFIG = {
  // Sign-Speak v1 API. Overridable with ?api=… for the local mock server,
  // which is how the end-to-end test runs without spending credit.
  apiBase: 'https://api.sign-speak.com/v1',

  // A publishable key (s8k_pk_…) is designed to be public: it is capped by a
  // quota in the portal. Leave empty to run in Sample mode. A personal key
  // pasted in Settings overrides this.
  publishableKey: 's8k_pk_7009fe87c29c71384c0b821a4f53f43c4a0174f136bd4ff97b613245913b37d0',

  defaultModel: 'iris.5.glance',
  signLanguage: 'ase',
  language: 'en',
};
