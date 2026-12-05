import { describe, expect, it } from 'vitest';
import { compilePatterns, findSecretMatches } from './patterns.mjs';
import { HOLD, LineRedactor, OutputCapture, redactLine, redactText } from './redactor.mjs';
import { fake } from './test-support.mjs';

const ids = (text) => findSecretMatches(text).map((m) => m.patternId);

describe('secret patterns (VT-1)', () => {
  it('matches each shape built at run time', () => {
    expect(ids(`x ${fake.awsKeyId()} y`)).toContain('aws-access-key-id');
    expect(ids(fake.awsSecretAssignment())).toContain('aws-secret-assignment');
    expect(ids(fake.pemBegin())).toContain('pem-private-key');
    expect(ids(fake.npmAuthLine())).toContain('npm-auth-line');
    expect(ids(fake.npmToken())).toContain('npm-token');
    expect(ids(fake.githubToken())).toContain('github-token');
    expect(ids(fake.githubFineGrained())).toContain('github-fine-grained-pat');
    expect(ids(fake.slackToken())).toContain('slack-token');
  });

  it('does not match lockfile integrity values, variable names or env references', () => {
    const integrity = `sha512-${'Zm9vYmFy'.repeat(10)}==`;
    expect(ids(integrity)).toHaveLength(0);
    expect(ids('npm_config_registry=https://registry.npmjs.org/')).toHaveLength(0);
    expect(ids(['//registry.npmjs.org/:_auth', 'Token=${NPM_TOKEN}'].join(''))).toHaveLength(0);
  });

  it('requires word boundaries around key ids and tokens', () => {
    expect(ids(`Z${fake.awsKeyId()}`)).toHaveLength(0);
    expect(ids(`${fake.npmToken()}Z`)).toHaveLength(0);
  });

  it('never reports the matched text', () => {
    const hits = findSecretMatches(fake.awsKeyId());
    expect(Object.keys(hits[0]).sort()).toEqual(['index', 'patternId']);
  });

  it('finishes adversarial input in linear time', () => {
    const adversarial = 'A'.repeat(1024 * 1024);
    const started = Date.now();
    for (const { re } of compilePatterns()) {
      re.lastIndex = 0;
      re.exec(adversarial);
    }
    expect(Date.now() - started).toBeLessThan(3000);
  });
});

function collect(chunks) {
  let out = '';
  const r = new LineRedactor((t) => {
    out += t;
  });
  for (const c of chunks) r.write(c);
  r.end();
  return out;
}

describe('streaming redactor (VT-2)', () => {
  it('redacts a token split across two chunks, even inside the prefix', () => {
    const token = fake.npmToken();
    for (let cut = 1; cut < token.length; cut += 5) {
      const out = collect([`line ${token.slice(0, cut)}`, `${token.slice(cut)} tail\n`]);
      expect(out).not.toContain(token);
      expect(out).toContain('[redacted:npm-token]');
    }
  });

  it('redacts a token with no trailing newline at the end of the stream', () => {
    const out = collect([`value ${fake.githubToken()}`]);
    expect(out).toContain('[redacted:github-token]');
  });

  it('keeps a multi-byte character that is split across chunks', () => {
    const bytes = Buffer.from('caf\u00e9 ok\n', 'utf8');
    const out = collect([bytes.subarray(0, 4), bytes.subarray(4)]);
    expect(out).toBe('caf\u00e9 ok\n');
  });

  it('replaces a PEM body up to the END line', () => {
    const text = [
      'before',
      fake.pemBegin(),
      'MIIEvQIBADANBgkqhkiG9w0BAQEFAASC',
      fake.pemEnd(),
      'after',
      '',
    ].join('\n');
    const out = collect([text]);
    expect(out).not.toContain('MIIEvQ');
    expect(out).toContain('after');
    expect(out.split('\n').filter((l) => l === '[redacted]')).toHaveLength(2);
  });

  it('redacts the rest of the stream when it ends inside a PEM block', () => {
    const out = collect([`${fake.pemBegin()}\nMIIEvQIBADAN\nmore`]);
    expect(out).not.toContain('MIIEvQ');
    expect(out).not.toContain('more');
  });

  it('fails closed on a very long unbroken run: one marker, the last HOLD characters stay (T-WFN-6)', () => {
    const out = collect(['A'.repeat(70000), 'B'.repeat(10), '\nnext line\n']);
    expect(out).toContain('[redacted: unbroken run of');
    expect(out).not.toContain('[redacted: unbroken run of 70010');
    expect(out).toContain('next line');
    // The marker line does not end the line (the run has not ended), and at most HOLD characters of
    // the run are released afterwards.
    expect(out.length).toBeLessThan(HOLD + 200);
  });

  it('releases text before a long run and keeps the run pending', () => {
    const out = collect([`start ${'x'.repeat(70000)}`, '\n']);
    expect(out.startsWith('start ')).toBe(true);
  });

  it('redactText works on whole strings', () => {
    expect(redactText(`a ${fake.slackToken()} b`)).toContain('[redacted:slack-token]');
    expect(redactLine('plain')).toBe('plain');
  });
});

describe('output capture', () => {
  it('drops whole pieces after the cap, so no token is cut at the boundary', () => {
    const cap = new OutputCapture({ capBytes: 20 });
    cap.add('0123456789\n');
    cap.add('abcdefghij\n');
    cap.add('this line does not fit\n');
    expect(cap.truncated).toBe(true);
    expect(cap.text).toBe('0123456789\n');
  });

  it('keeps a head and a tail for long output', () => {
    const cap = new OutputCapture({ headChars: 5, tailChars: 5 });
    cap.add('HEAD-middle-middle-TAIL');
    expect(cap.excerpt).toContain('HEAD-');
    expect(cap.excerpt).toContain('-TAIL');
    expect(cap.excerpt).toContain('omitted');
  });
});
