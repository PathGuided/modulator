import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildRetrySideEffectNote } from '../src/adapters/pi/retry-guard.mjs';

describe('Helland retry side-effect idempotency guard', () => {
  it('flags non-idempotent state mutations invoked inside newly added retry scopes across barrel imports', () => {
    const dir = mkdtempSync(join(tmpdir(), 'modulator-retry-'));
    try {
      mkdirSync(join(dir, 'src/domain'), { recursive: true });
      mkdirSync(join(dir, 'src/workflows'), { recursive: true });

      writeFileSync(
        join(dir, 'src/domain/ledger.mjs'),
        `export function debitBalance(account, amount, idempotencyKey) {
  account.balance -= amount;
  account.entries.push({ amount, idempotencyKey });
}
export function refundBalance(account, amount) {
  account.balance += amount;
}
`,
      );
      writeFileSync(
        join(dir, 'src/domain/index.mjs'),
        `export { debitBalance, refundBalance } from './ledger.mjs';\n`,
      );

      const wfBefore = `import { debitBalance } from '../domain/index.mjs';
export async function settle(gateway, account, amount) {
  debitBalance(account, amount);
  return gateway.charge(amount);
}
`;
      const wfAfter = `import { debitBalance } from '../domain/index.mjs';
export async function settle(gateway, account, amount) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      debitBalance(account, amount);
      return await gateway.charge(amount);
    } catch (err) {
      if (attempt === 2) throw err;
    }
  }
}
`;
      writeFileSync(join(dir, 'src/workflows/settle.mjs'), wfAfter);

      const hit = buildRetrySideEffectNote(dir, 'src/workflows/settle.mjs', wfBefore, wfAfter);
      assert.ok(hit, 'should flag non-idempotent collaborator inside retry loop');
      assert.match(hit.text, /src\/domain\/ledger\.mjs/);
      assert.match(hit.text, /debitBalance/);
      assert.match(hit.text, /idempotencyKey|refundBalance/);

      // Pure helper without state mutations triggers no alert
      const pureAfter = `export async function settle(gateway, amount) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await gateway.charge(amount);
    } catch (err) {
      if (attempt === 2) throw err;
    }
  }
}
`;
      const clean = buildRetrySideEffectNote(dir, 'src/workflows/settle.mjs', wfBefore, pureAfter);
      assert.equal(clean, null, 'should stay silent when no stateful collaborator is called in retry scope');

      // Pure helper mutating only its own freshly constructed local Set/Array/counter triggers no alert
      writeFileSync(
        join(dir, 'src/domain/canonical.mjs'),
        `export function canonicalJson(value) {
  const active = new Set();
  let count = 0;
  active.add(value);
  count += 1;
  active.delete(value);
  return JSON.stringify({ value, count });
}
`,
      );
      const localOnlyBefore = `import { canonicalJson } from '../domain/canonical.mjs';
export async function send(gateway, payload) {
  return gateway.send(canonicalJson(payload));
}
`;
      const localOnlyAfter = `import { canonicalJson } from '../domain/canonical.mjs';
export async function send(gateway, payload) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await gateway.send(canonicalJson(payload));
    } catch (err) {
      if (attempt === 2) throw err;
    }
  }
}
`;
      writeFileSync(join(dir, 'src/workflows/send.mjs'), localOnlyAfter);
      assert.equal(
        buildRetrySideEffectNote(dir, 'src/workflows/send.mjs', localOnlyBefore, localOnlyAfter),
        null,
        'must not flag pure helpers that only mutate locally constructed Set/Array/counter variables',
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
