# Held tests of the actor-view unit (Bolt B14)

Two test files are held here on purpose and are NOT part of the checked tree:

- `actor-build.three.test.ts.txt` (T-AV-13, T-AV-14, T-AV-55, T-AV-59, T-AV-60, T-AV-62, T-AV-80,
  T-AV-110, T-AV-113, T-AV-114, T-AV-129 to T-AV-131)
- `actor-view.three.test.ts.txt` (T-AV-8, T-AV-9, T-AV-56 to T-AV-58, T-AV-115, T-AV-120,
  T-AV-125, T-AV-136)

They carry a `.txt` suffix so that tsc, ESLint, Prettier and Vitest do not pick them up. This
directory is tracked; `.aidlc/` is not (`.git/info/exclude` hides it), so it must not be used for
held files.

Reason. Both import `three`. The committed lint rule (`scripts/lib/boundary-rules.mjs`,
`BROWSER_BOUND_FILES` with `**/*.dom.ts`, `**/*.three.ts`, `**/*.react.tsx`) bans a test file from
importing `three`, so they would turn the shared lint row red for every unit. Request RQ-AV-2 (add
`'**/*.three.test.ts'` to `BROWSER_BOUND_FILES`; the same request as RQ-RN-2 and RQ-SZ-01) has no
recorded outcome and this unit may not edit that file. The files are held, not waived: the
behaviour they check (anchor structure, material flags, shared resources, upload self-healing,
`prepare` and `dispose`) is undelivered as automated evidence until they are restored.

What ran instead. Under a Bun stand-in with a recording fake of `three` kept outside the repository
(`mock.module('three', ...)` in a preload; the fake follows the names recalled for three 0.171.0),
the files were copied into `web/src/actor-view` without the `.txt` suffix, run, and removed again.
That shows the three-bound code executes and wires correctly against those names. It does not show
that the names exist in the real library.

Restore steps.

1. Apply RQ-AV-2: add `'**/*.three.test.ts'` to `BROWSER_BOUND_FILES` in
   `scripts/lib/boundary-rules.mjs` and extend the matching test in `boundary-rules.test.mjs`.
   If the request is refused, move the same assertions to `scripts/actor-view-scene.test.mjs`
   with `vi.mock('three')` and a recording fake (fall-back SDD-AV-8).
2. Move both files into `web/src/actor-view/` dropping the `.txt` suffix (`git mv`). The relative
   imports are already in their final form. Rename the held `actor-view.three.test.ts` target if
   the renamed name clashes with nothing else.
3. Run `npm run verify`. `public-surface.test.ts` accepts exactly two states: both held files absent
   or both present. A half restore fails its inventory test.
4. Install `three` and `@types/three` (pinned in `web/package.json`), then run typecheck, lint and
   Vitest. Expect to fix member names that the recalled API got wrong.
