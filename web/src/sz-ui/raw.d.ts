// Types for the source-reading tests (LG-SZ-13, BLM 8.1, AM-SZ-S17).
// `?raw` imports give the text of a file without any Node API, so the tests need neither
// `node:fs` nor `vite/client` types, and web/tsconfig.json keeps `types: []`.
declare module '*?raw' {
  const text: string;
  export default text;
}

// Vite replaces `import.meta.glob` at build time. Two files call it: sources-core.test.ts (the
// inventory test R-17, keys only) and barrel.test.ts (the held-state and surface tests T-SZD-12 and
// T-SZD-13: the keys of two folders and, through the options form, the raw text of other
// directories). The options form returns loaders that the test awaits. AM-SDD-SZ-13.
interface ImportMeta {
  glob(pattern: string): Record<string, unknown>;
  glob(
    pattern: string | readonly string[],
    options: { readonly query?: string; readonly import?: string; readonly eager?: false },
  ): Record<string, () => Promise<unknown>>;
}
