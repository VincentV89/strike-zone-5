import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Credential shapes that must never ship in the static bundle (nfr-security). */
export const SECRET_PATTERNS: ReadonlyArray<{ name: string; pattern: RegExp }> = [
  { name: 'AWS access key id', pattern: /\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b/ },
  {
    name: 'AWS secret access key assignment',
    pattern: /aws_?secret_?access_?key["'\s:=]+[A-Za-z0-9/+=]{40}\b/i,
  },
  { name: 'private key block', pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
];

export interface SecretFinding {
  file: string;
  name: string;
}

export function scanText(file: string, text: string): SecretFinding[] {
  return SECRET_PATTERNS.filter(({ pattern }) => pattern.test(text)).map(({ name }) => ({
    file,
    name,
  }));
}

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? listFiles(path) : [path];
  });
}

export function scanDirectory(dir: string): SecretFinding[] {
  return listFiles(dir).flatMap((path) =>
    scanText(relative(dir, path), readFileSync(path, 'latin1')),
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = resolve(process.argv[2] ?? process.env.STRIKEZONE_OUT_DIR ?? 'dist');
  let findings: SecretFinding[];
  try {
    findings = scanDirectory(dir);
  } catch (error) {
    console.error(`[scan-secrets] cannot read ${dir}: ${(error as Error).message}`);
    process.exit(2);
  }
  if (findings.length > 0) {
    for (const f of findings) console.error(`[scan-secrets] ${f.name} in ${f.file}`);
    process.exit(1);
  }
  console.info(`[scan-secrets] no credential patterns in ${dir}`);
}
