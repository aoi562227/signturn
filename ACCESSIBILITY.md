# Accessibility — what was built and how it was checked

The people this page is for read English as a second language, at speed, on a screen held between
two people. Everything below exists for that, and each item was checked in a real browser by
`scripts/verify_ui.py` (the check's name is in brackets).

## Reading

- **Large type, adjustable.** A turn is set at 27 px by default; Settings offers 22 / 27 / 33 px
  and the choice is remembered. [`transcript text is large enough to read across a table`]
- **Contrast.** Transcript text is at least 4.5:1 against its card in every theme — the check
  measures the computed colours, not the stylesheet's intent. [`transcript text clears 4.5:1 against its background`]
- **Three themes.** Light for daylight, dark for evening, and a **high contrast** theme of white on
  black with a yellow accent and 2 px borders. [`high-contrast theme applies at once`]
- **Nothing is squeezed sideways.** At 390 px wide — a phone held between two people — the page
  does not scroll horizontally. [`nothing pushes the page sideways on a phone`]
- **No auto-dismissing text.** A turn stays until the person clears it. There are no toasts that
  carry meaning; the toast only repeats something already on screen.

## Turn-taking, signalled without colour or sound

- The turn bar states the turn **in words** ("Deaf person's turn — sign when ready"), and its
  marker changes **shape** as well as colour (square for the signer, circle for the hearing
  person). Colour is never the only difference.
- The sign button's label changes with the state (Sign → Stop → Try again), so the state is readable
  without watching the timer.
- No sound is required anywhere. The voice is optional and off-able; everything it says is also on
  screen.

## Screen readers and keyboard

- Every visible control has a name a screen reader can announce — checked by walking the DOM, not
  by reading the markup. [`every visible control has a name a screen reader can read`]
- Each finished turn is announced once through a polite live region: "Deaf signer: …" / "Hearing
  person: …". The transcript itself is not a live region, so a reader is not flooded by the whole
  history on every render. [`the new turn is announced to a screen reader`]
- The transcript is a labelled, focusable scroll region with its own heading, so keyboard users can
  scroll it without leaving the conversation.
- Focus is always visible: a 3 px outline with 2 px offset on every interactive element, plus a
  "Skip to the conversation" link that appears on first Tab.
- The settings sheet is a native `<dialog>`, so focus is trapped and Escape closes it by default.

## The camera and the microphone

- The camera opens when the signer's turn begins and closes when the turn ends — the red light is
  on only while someone is signing. [`the camera closes once the turn is over`]
- The microphone opens only while the hearing person holds the button, and its button shows a
  pressed state with text (`aria-pressed`).
- If the camera is refused, the page says so and offers a recorded file instead of failing.
- If the browser has no speech recognition, the composer says so in place and typing is identical.

## Errors people can act on

- A failed turn keeps the clip and offers **Try again**; the person never has to sign it again.
  [`trying again finishes the turn without re-recording`]
- A refused key says to check Settings; a rate limit waits by itself; a timeout is reported as one.
- The error card is a `role="alert"`, so it is announced when it appears.

## What is still missing

- **Captions for the video demo** — the submission video is spoken and captioned in the edit, not
  by this app.
- **Sign-language UI** — the interface is English text. An ASL navigation mode (short signed
  instructions for each control) would be the honest next step, and needs real signing footage,
  not a mock.
- **Screen-reader walkthrough by a real user** — the checks here are structural. A session with a
  Deaf screen-reader user is worth more than any of them, and is not claimed.
