# SZ UI accessibility notes

This note is the accessibility statement for `story-accessible-menus` (acceptance criterion 3). It
covers the components in this directory and the menus, overlays and end-of-round screens that
`ui-screens` builds from them.

## Claim

The target is WCAG 2.1 level AA for menus, overlays and result screens.

The 3D combat view is outside the AA claim. It needs a mouse and a fast visual reaction, so this
note does not say it meets AA (decision C-8 of the accessibility checklist).

## What the design provides

- Native elements first: `button`, `fieldset` with radio inputs, `input type="range"`, `progress`,
  `output`, `table` and `dialog`. ARIA appears only where HTML cannot express the meaning.
- Every interactive target is at least 44 px high (`--sz-target`). This is a design choice. It is
  level AAA in WCAG 2.1 and is not part of the AA claim.
- One focus ring for every control: 3 px, in a colour that is used for nothing else, with a 3 px
  offset. The ring is never removed.
- Selection is never shown by fill alone. A selected choice has an amber border, a filled dot and a
  bold label. Success and danger colours are always paired with an icon and a word.
- All motion comes from two timing tokens. Under `prefers-reduced-motion: reduce` both are 0ms, so
  nothing moves.
- Text and non-text colours are checked against the contrast thresholds (4.5 and 3) for all 78
  pairs of the required matrix by `contrast.test.ts`. A token change that breaks a pair fails the
  build.
- No component takes a class name or an inline style, so a consumer cannot bypass the tokens.

## What has been checked

The contrast ratios are calculated by a test in this directory. That test and the other Node tests
run only when the toolchain is installed.

Keyboard-only operation, focus visibility, zoom to 200 percent, text spacing, reflow, screen
reader announcements, Esc handling in the dialog and the `progress` look in Chrome, Edge and
Firefox are **not run**. They need a browser and, for some, a screen reader. The manual scripts
MT-1 to MT-7 and MS-SZ-1 to MS-SZ-3 cover them. No browser, scanner or screen-reader check counts
as passed unless a test report lists that run.

## Known limits

- Whether a screen reader speaks the Stepper `output` and a newly inserted status message is
  unverified (MT-5).
- A native `progress` element may be spoken by a screen reader on its own schedule, in addition to
  the bucketed status text.
- Key remapping is not supported (A-7). Ctrl+W, the default crouch chord, can close the tab (A-6).
