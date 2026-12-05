# Held tests of the renderer unit (Bolt B13)

Two test files are held here on purpose and are NOT part of the checked tree:

- `scene-build.three.test.ts.txt` (T-RN-60 to T-RN-65)
- `renderer.three.test.ts.txt` (T-RN-66, T-RN-67)

They carry a `.txt` suffix so that tsc, ESLint, Prettier and Vitest do not pick them up (this
directory is tracked, unlike `.aidlc/`, which `.git/info/exclude` keeps out of every commit).

Reason. Both import a `*.three` module. The committed lint rule (`scripts/lib/boundary-rules.mjs`,
`BROWSER_BOUND_FILES` with `**/*.dom.ts`, `**/*.three.ts`, `**/*.react.tsx`) bans a test file from
importing `three` or a `.three` module, so they would turn the shared lint row red for every unit.
Request RQ-RN-2 (add `**/*.three.test.ts` to `BROWSER_BOUND_FILES`; the same request as RQ-SZ-01)
has no recorded outcome, and this unit may not edit that file. The files are held, not waived: the
behaviour they check (mesh and light construction, texture settings, shared typed arrays, anchor
structure, disposal, start-up failures) is undelivered as automated evidence until they are restored.

What ran instead. Under a Bun stand-in with a recording fake of `three` kept outside the repository
(it follows the property names recalled for three 0.171.0), the files were copied into
`web/src/renderer` (without the `.txt` suffix), run, and removed again. That shows the three-bound code executes and wires
correctly against those names. It does not show that the names exist in the real library.

Restore steps.

1. Apply RQ-RN-2: add `'**/*.three.test.ts'` to `BROWSER_BOUND_FILES` in
   `scripts/lib/boundary-rules.mjs`, and extend the matching test in `boundary-rules.test.mjs`.
   If the request is refused, move the same assertions to `scripts/renderer-scene.test.mjs`
   (fall-back SDD-RN-8).
2. Move both files into `web/src/renderer/`, dropping the `.txt` suffix (`git mv`). The relative
   imports are already in their final form.
3. Run `npm run verify`. `public-surface.test.ts` accepts exactly two states: both held files
   absent, or both present. A half restore fails its inventory test.
4. Install `three` and `@types/three` (pinned in `web/package.json`), then run typecheck, lint and
   Vitest. Expect to fix member names that the recalled API got wrong.
