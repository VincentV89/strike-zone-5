// Types for the source-reading tests (LG-SZ-13, BLM 8.1, AM-SZ-S17).
// `?raw` imports give the text of a file without any Node API, so the tests need neither
// `node:fs` nor `vite/client` types, and web/tsconfig.json keeps `types: []`.
declare module '*?raw' {
  const text: string;
  export default text;
}

// Vite replaces `import.meta.glob` at build time. Only the inventory test (R-17) calls it, and
// only for the keys.
interface ImportMeta {
  glob(pattern: string): Record<string, unknown>;
}
