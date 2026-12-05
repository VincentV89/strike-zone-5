// Error type of the tooling modules (tokens, contrast, css-rules). Tooling only: no render path
// throws (BR-SZ-18), and no production module imports this file (LG-SZ-13).
// The message comes from a closed code and never contains a received value (AM-SZ-S9).

export type SzUiErrorCode =
  | 'unknown-token'
  | 'not-a-colour-token'
  | 'unresolved-pair'
  | 'bad-argument';

function messageFor(code: SzUiErrorCode): string {
  switch (code) {
    case 'unknown-token':
      return 'sz-ui: unknown token name';
    case 'not-a-colour-token':
      return 'sz-ui: token is not a colour';
    case 'unresolved-pair':
      return 'sz-ui: contrast pair has an unresolved token';
    case 'bad-argument':
      return 'sz-ui: bad argument';
  }
}

export class SzUiInvariantError extends Error {
  readonly code: SzUiErrorCode;
  /** Set only from a closed source: a pair id of REQUIRED_PAIRS or a token name of the parsed table. */
  readonly subject: string | undefined;

  constructor(code: SzUiErrorCode, subject?: string) {
    super(messageFor(code));
    this.name = 'SzUiInvariantError';
    this.code = code;
    this.subject = subject;
  }
}
