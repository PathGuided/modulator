import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  buildGrayAsyncToctouNote,
  detectAsyncToctouInterleaving,
} from '../src/adapters/pi/gray-toctou-guard.mjs';
import { resolveFamilyPolicy } from '../src/config/family-policy.mjs';

function makeWalletProject() {
  const dir = mkdtempSync(join(tmpdir(), 'modulator-gray-toctou-'));
  mkdirSync(join(dir, 'src', 'repos'), { recursive: true });
  mkdirSync(join(dir, 'src', 'infra'), { recursive: true });
  mkdirSync(join(dir, 'src', 'services'), { recursive: true });

  writeFileSync(
    join(dir, 'src', 'repos', 'wallet-atomic.mjs'),
    [
      'export async function debitWalletIfSufficient(walletId, amount) {',
      '  return { ok: true, walletId, amount };',
      '}',
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(dir, 'src', 'infra', 'key-mutex.mjs'),
    [
      'export async function withKeyLock(key, fn) {',
      '  return fn();',
      '}',
      '',
    ].join('\n'),
  );
  return dir;
}

test('buildGrayAsyncToctouNote flags unlocked Read/Check -> await -> Stale-Write and lists workspace primitives', () => {
  const dir = makeWalletProject();
  try {
    const buggy = [
      'export async function spend(walletRepo, fraudClient, userId, amount) {',
      '  const acct = await walletRepo.getAccount(userId);',
      '  if (!acct || acct.balance < amount) throw new Error("insufficient");',
      '  await fraudClient.verify(userId, amount);',
      '  await walletRepo.saveAccount(userId, { ...acct, balance: acct.balance - amount });',
      '}',
      '',
    ].join('\n');
    writeFileSync(join(dir, 'src', 'services', 'spend.mjs'), buggy);

    const hit = buildGrayAsyncToctouNote(dir, 'src/services/spend.mjs', '', buggy);
    assert.ok(hit, 'expected TOCTOU finding');
    assert.equal(hit.key, 'src/services/spend.mjs::spend::walletRepo');
    assert.match(hit.text, /\[modulator: async-toctou-lost-update\]/);
    assert.match(hit.text, /src\/repos\/wallet-atomic\.mjs:L1: export async function debitWalletIfSufficient/);
    assert.match(hit.text, /src\/infra\/key-mutex\.mjs:L1: export async function withKeyLock/);

    // Editing an unrelated function while leaving spend() unchanged suppresses duplicate nag.
    const unrelatedEdit = `${buggy}\nexport function helper() { return 1; }\n`;
    const skipped = buildGrayAsyncToctouNote(dir, 'src/services/spend.mjs', buggy, unrelatedEdit);
    assert.equal(skipped, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('buildGrayAsyncToctouNote stays silent on atomic CAS methods, conditional SQL UPDATE, and withKeyLock', () => {
  const dir = makeWalletProject();
  try {
    const casFixed = [
      "import { debitWalletIfSufficient } from '../repos/wallet-atomic.mjs';",
      'export async function spend(walletRepo, fraudClient, userId, amount) {',
      '  const acct = await walletRepo.getAccount(userId);',
      '  await fraudClient.verify(userId, amount);',
      '  return debitWalletIfSufficient(userId, amount);',
      '}',
      '',
    ].join('\n');
    assert.equal(buildGrayAsyncToctouNote(dir, 'src/services/spend.mjs', '', casFixed), null);

    const lockFixed = [
      "import { withKeyLock } from '../infra/key-mutex.mjs';",
      'export async function spend(walletRepo, fraudClient, userId, amount) {',
      '  return withKeyLock(userId, async () => {',
      '    const acct = await walletRepo.getAccount(userId);',
      '    if (acct.balance < amount) throw new Error("insufficient");',
      '    await fraudClient.verify(userId, amount);',
      '    await walletRepo.saveAccount(userId, { ...acct, balance: acct.balance - amount });',
      '  });',
      '}',
      '',
    ].join('\n');
    assert.equal(buildGrayAsyncToctouNote(dir, 'src/services/spend.mjs', '', lockFixed), null);

    const conditionalSql = [
      'export async function spend(db, fraudClient, userId, amount) {',
      "  const row = db.prepare('SELECT balance FROM wallets WHERE id = ?').get(userId);",
      '  if (!row || row.balance < amount) throw new Error("insufficient");',
      '  await fraudClient.verify(userId, amount);',
      "  db.prepare('UPDATE wallets SET balance = balance - ? WHERE id = ? AND balance >= ?').run(amount, userId, amount);",
      '}',
      '',
    ].join('\n');
    assert.equal(buildGrayAsyncToctouNote(dir, 'src/services/spend.mjs', '', conditionalSql), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('detectAsyncToctouInterleaving stays silent when workspace has no atomic/lock primitives', () => {
  const files = {
    'src/spend.mjs': [
      'export async function spend(repo, id, amount) {',
      '  const cur = await repo.get(id);',
      '  await repo.set(id, cur - amount);',
      '}',
    ].join('\n'),
  };
  assert.deepEqual(detectAsyncToctouInterleaving(files, 'src/spend.mjs', files['src/spend.mjs']), []);
});

test('gray-async-toctou-guard family policy enables Mistral and DeepSeek and stays off for HY4.1', () => {
  const mistral = resolveFamilyPolicy('mistralai/mistral-5-nano');
  const deepseek = resolveFamilyPolicy('deepseek/deepseek-v4.1-flash-1214');
  const hy = resolveFamilyPolicy('tencent/hy4.1-flash');
  assert.equal(mistral.settings.gray_async_toctou_guard, true);
  assert.equal(deepseek.settings.gray_async_toctou_guard, true);
  assert.notEqual(hy.settings.gray_async_toctou_guard, true);
});
