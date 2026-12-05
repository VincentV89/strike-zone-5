HELD sz-ui FILES (Bolt B16)

These 22 files (plus this note) are the React and DOM side of the sz-ui unit. They are written and
complete, but they are held out of web/src/sz-ui/ so the repository does not carry a known-red
typecheck, lint, test or build-web row.

Why this folder and why .txt
- It is tracked by git (an earlier home under .aidlc/ was ignored by .git/info/exclude, so a clean
  clone lost the files; request RQ-SZ-07).
- tsc includes only web/src and vite.config.ts. Vitest includes web/src, infra, scripts and config.
- Every file keeps a .txt suffix so Prettier and ESLint do not select it. This note is .txt, not
  Markdown, so no table padding is checked. After the first install, confirm with
  "npx prettier --file-info web/held/sz-ui-b16/button.react.tsx.txt" that it is not formatted.

Why they are held
Gate GN-1 (logical-components-sz-ui) names two requests that have no recorded outcome. The file
owner is workspace-foundation and the decider is SH-2. This lane may not edit web/tsconfig.json or
scripts/lib/boundary-rules.mjs.
- RQ-SZ-02: add "jsx": "react-jsx" to web/tsconfig.json. Without it tsc reports TS17004 on every
  .tsx file and Vitest compiles with the classic runtime, so components that do not import React
  fail at run time. This is the hard prerequisite.
- RQ-SZ-01: add '**/*.dom.test.ts' and '**/*.react.test.tsx' to BROWSER_BOUND_FILES in
  scripts/lib/boundary-rules.mjs. Without it sources.dom.test.ts and markup.react.test.tsx fail
  lint, because core files may not import .react modules.

Files
18 .react.tsx files (16 components, use-reduced-motion, the barrel index.react), styles.dom.ts,
focus.dom.ts, sources.dom.test.ts and markup.react.test.tsx. Each is stored as <name>.txt.

Restore (only after both requests have a recorded outcome)
1. Confirm web/tsconfig.json has "jsx": "react-jsx" and BROWSER_BOUND_FILES has the two test globs, or that
   SH-2 recorded a different outcome. Do not restore without both.
2. Rename every file except this note into web/src/sz-ui/, removing the .txt suffix.
3. In web/src/sz-ui/sources-core.test.ts and in the restored sources.dom.test.ts, empty the HELD
   list inside the kit block. Both copies must stay identical (a test compares them).
   web/src/sz-ui/barrel.test.ts (held-state test T-SZD-13) keeps its own copy of the 22 names and
   needs no edit: while the HELD list holds 22 names it expects the held state, and once the list is
   empty it expects the restored state. A half restore fails it in both directions.
4. Delete this folder before any test run: with restored files and a populated folder the
   held-state test fails by design.
5. Run npm run format, then npm run verify. Expect the scan tests, tsc and ESLint to find things on
   the first real run. For a scan misfire fix the rule or its fixture, never the scanned source.

Nothing here has been type-checked, linted, formatted or run under real Vitest or real React. The
markup tests ran once against a local stand-in before the hold (42 tests passed).

Change after the move: dialog.react.tsx.txt calls openWithFallback (dialog-logic.ts) at both open
sites and focuses the default action unless the result is 'failed' (AM-SDD-SZ-12). It has still
never been type-checked or run.
