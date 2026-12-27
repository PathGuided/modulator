import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { buildExceptionContractNote } from '../src/adapters/pi/exception-contract-guard.mjs';

test('buildExceptionContractNote flags Mode A thrown error class/code drift across barrel-aliased callers', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mod-ex-modea-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'src'), { recursive: true });

  writeFileSync(
    join(root, 'src/errors.mjs'),
    [
      'export class QuotaError extends Error { constructor(m) { super(m); this.code = "E_QUOTA"; } }',
      'export class RateLimitExceededError extends Error { constructor(m) { super(m); this.code = "ERR_RATE_LIMIT"; } }',
    ].join('\n') + '\n',
  );
  const prev = 'import { QuotaError } from "./errors.mjs";\nexport function consumeToken(n) {\n  if (n <= 0) throw new QuotaError("empty");\n  return n - 1;\n}\n';
  const next = 'import { RateLimitExceededError } from "./errors.mjs";\nexport function consumeToken(n) {\n  if (n <= 0) throw new RateLimitExceededError("empty");\n  return n - 1;\n}\n';
  writeFileSync(join(root, 'src/quota.mjs'), next);
  writeFileSync(join(root, 'src/index.mjs'), 'export { consumeToken as takeToken } from "./quota.mjs";\n');
  writeFileSync(
    join(root, 'src/handler.mjs'),
    [
      'import { takeToken } from "./index.mjs";',
      'export function handle(n) {',
      '  try { return takeToken(n); }',
      '  catch (err) { if (err instanceof QuotaError) return 429; throw err; }',
      '}',
    ].join('\n') + '\n',
  );

  const hit = buildExceptionContractNote(root, 'src/quota.mjs', prev, next);
  assert.ok(hit, 'expected Mode A exception drift note');
  assert.match(hit.text, /\[Modulator: Exception-Boundary Drift\]/);
  assert.match(hit.text, /src\/handler\.mjs:4 \(via `takeToken`\)/);
});

test('buildExceptionContractNote flags Mode B nullable->throw transition and skips already try/catched callers', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mod-ex-modeb-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'src'), { recursive: true });

  const prev = 'export function lookupSession(tok) {\n  if (!tok) return null;\n  return { tok };\n}\n';
  const next = 'export function lookupSession(tok) {\n  if (!tok) throw new SessionInvalidError(tok);\n  return { tok };\n}\n';
  writeFileSync(join(root, 'src/auth.mjs'), next);
  writeFileSync(
    join(root, 'src/unsafe.mjs'),
    'import { lookupSession } from "./auth.mjs";\nexport function run(t) {\n  const s = lookupSession(t);\n  if (!s) return 401;\n  return 200;\n}\n',
  );
  writeFileSync(
    join(root, 'src/safe.mjs'),
    'import { lookupSession } from "./auth.mjs";\nexport function safeRun(t) {\n  try { return lookupSession(t); } catch { return null; }\n}\n',
  );

  const hit = buildExceptionContractNote(root, 'src/auth.mjs', prev, next);
  assert.ok(hit, 'expected Mode B nullable->throw note');
  assert.match(hit.text, /\[Modulator: Uncaught Nullable->Throw Transition\]/);
  assert.match(hit.text, /src\/unsafe\.mjs:3/);
  assert.equal(hit.text.includes('src/safe.mjs'), false, 'already try/catched caller must be excluded');
});
