// Rules of the CSP source guard (IS-SI-9, contract-csp-obligations CSP-C1 to CSP-C9). Not a test
// file. The scan is textual and heuristic: no AST, dynamic URL construction and minified
// dependencies are not seen, so a pass does not prove the CSP holds. A finding carries the file,
// the line and the rule id, and never the matched text (a finding must not leak a value). There is
// no bypass list: an owner who needs a forbidden construct asks for a change of the contract
// record and of CSP_DIRECTIVES in policy.ts.

export type CspRuleId =
  | 'CSP-C1'
  | 'CSP-C2'
  | 'CSP-C3'
  | 'CSP-C4'
  | 'CSP-C5'
  | 'CSP-C6'
  | 'CSP-C7'
  | 'CSP-C8';

export interface CspFinding {
  readonly file: string;
  readonly line: number;
  readonly rule: CspRuleId;
}

interface CspRule {
  readonly id: CspRuleId;
  /** File name suffixes the rule applies to. */
  readonly appliesTo: readonly string[];
  readonly pattern: RegExp;
}

const CODE = ['.ts', '.tsx', '.js', '.mjs', '.jsx'];
const HTML = ['.html', '.htm'];
const STYLE = ['.css'];
const URL_LIKE = /blob:|data:|createObjectURL|toDataURL/;

const RULES: readonly CspRule[] = [
  { id: 'CSP-C1', appliesTo: HTML, pattern: /<script\b(?![^>]*\bsrc\s*=)[^>]*>/i },
  { id: 'CSP-C1', appliesTo: HTML, pattern: /\son[a-z]+\s*=\s*["']/i },
  { id: 'CSP-C1', appliesTo: CODE, pattern: /\beval\s*\(|\bnew\s+Function\s*\(|\bFunction\s*\(\s*["'`]/ },
  { id: 'CSP-C1', appliesTo: CODE, pattern: /\bset(?:Timeout|Interval)\s*\(\s*["'`]/ },
  { id: 'CSP-C2', appliesTo: CODE, pattern: /\bWebAssembly\b|\.wasm\b/ },
  { id: 'CSP-C4', appliesTo: [...CODE, ...STYLE, ...HTML], pattern: /data:(?:font\/|application\/(?:x-)?font|audio\/|application\/ogg)/i },
  { id: 'CSP-C6', appliesTo: CODE, pattern: /\b(?:fetch|WebSocket|EventSource)\s*\(\s*["'`](?:https?:)?\/\//i },
  { id: 'CSP-C6', appliesTo: CODE, pattern: /\bnew\s+URL\s*\(\s*["'`]https?:\/\//i },
  { id: 'CSP-C6', appliesTo: HTML, pattern: /<(?:script|link|img|iframe)\b[^>]*\b(?:src|href)\s*=\s*["'](?:https?:)?\/\//i },
  { id: 'CSP-C6', appliesTo: STYLE, pattern: /@import\s+(?:url\()?\s*["']?(?:https?:)?\/\//i },
  { id: 'CSP-C7', appliesTo: [...HTML, '.tsx', '.jsx'], pattern: /<form\b[^>]*\baction\s*=/i },
  { id: 'CSP-C8', appliesTo: CODE, pattern: /\bserviceWorker\b/ },
  { id: 'CSP-C8', appliesTo: HTML, pattern: /<link\b[^>]*\brel\s*=\s*["']manifest["']/i },
];

/** A call whose argument text mentions a blob or data URL, for the statement-level rules. */
const CALL_RULES: readonly { id: CspRuleId; call: RegExp }[] = [
  // CSP-C3: a worker or worklet module from blob: or data:
  { id: 'CSP-C3', call: /\bnew\s+(?:Shared)?Worker\s*\(([^)]*)\)/ },
  { id: 'CSP-C3', call: /\.addModule\s*\(([^)]*)\)/ },
  // CSP-C5: a fetch-class request to blob: or data:
  { id: 'CSP-C5', call: /\bfetch\s*\(([^)]*)\)/ },
  { id: 'CSP-C5', call: /\bnew\s+(?:WebSocket|EventSource)\s*\(([^)]*)\)/ },
  { id: 'CSP-C5', call: /\.open\s*\(\s*["'`][A-Z]+["'`]\s*,([^)]*)\)/ },
];

/** A loader built on fetch used in a file that also builds blob or data URLs (CSP-C5). */
const FETCH_LOADERS = /\b(?:ImageBitmapLoader|FileLoader)\b/;

function suffixOf(file: string): string {
  const index = file.lastIndexOf('.');
  return index === -1 ? '' : file.slice(index).toLowerCase();
}

/** Remove block and line comments from code. A `//` that follows a colon (a URL) is kept. */
export function stripCodeComments(text: string): string {
  return text
    .replace(/(^|[^'"`])\/\*[\s\S]*?\*\//g, (m, lead: string) => lead + m.slice(lead.length).replace(/[^\n]/g, ' '))
    .replace(/(^|[^:\\'"`])\/\/.*$/gm, '$1');
}

export function scanCspSource(file: string, text: string): readonly CspFinding[] {
  const suffix = suffixOf(file);
  const isCode = CODE.includes(suffix);
  const body = isCode ? stripCodeComments(text) : text;
  const lines = body.split('\n');
  const findings: CspFinding[] = [];
  const add = (rule: CspRuleId, line: number) => {
    if (!findings.some((f) => f.rule === rule && f.line === line)) findings.push({ file, line, rule });
  };
  lines.forEach((content, index) => {
    for (const rule of RULES) {
      if (rule.appliesTo.includes(suffix) && rule.pattern.test(content)) add(rule.id, index + 1);
    }
    if (isCode) {
      for (const { id, call } of CALL_RULES) {
        const match = call.exec(content);
        if (match && URL_LIKE.test(match[1] ?? '')) add(id, index + 1);
      }
    }
  });
  if (isCode && FETCH_LOADERS.test(body) && URL_LIKE.test(body)) {
    const line = lines.findIndex((l) => FETCH_LOADERS.test(l));
    add('CSP-C5', line + 1);
  }
  return findings;
}
