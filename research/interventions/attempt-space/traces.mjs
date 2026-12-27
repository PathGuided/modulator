import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { temporary } from '../stream-buffer/matrix.mjs';
import { policies } from './formats.mjs';

const native = await openPiFileTools();
const format = data => JSON.stringify(data, null, 2) + '\n';

export function trace({ shape, count, reads, seed, pass = false }) {
  return temporary(async cwd => {
    const put = (path, data) => writeFileSync(join(cwd, path), data);
    const tools = native(cwd);
    const expected = [];
    const messages = [{ role: 'user', content: 'Correct the routing weights and check each affected carrier.' }];
    const calls = async (name, args) => {
      const id = 'call' + messages.length;
      const call = { type: 'toolCall', id, name, arguments: args };
      let result;
      if (name === 'bash') {
        const proc = spawnSync(process.execPath, args.command.split(' ').slice(1),
          { cwd, encoding: 'utf8' });
        assert([0, 1].includes(proc.status));
        result = { content: [{ type: 'text', text: proc.stdout + proc.stderr }],
          isError: proc.status !== 0, details: { exitCode: proc.status } };
      } else {
        const t = tools.find(t => t.declaration.name === name);
        result = await t.execute(id, t.parse(call), new AbortController().signal);
        assert(!result.isError);
      }
      messages.push({ role: 'assistant', content: [call] },
        { ...result, role: 'toolResult', toolCallId: id, toolName: name });
      return result;
    };
    if (reads) {
      put('labels.mjs', Array.from({ length: reads }, (_, i) =>
        'export const deliveryRegion' + i + ' = "outer";').join('\n') + '\n// ' + 'x'.repeat(675));
      await calls('read', { path: 'labels.mjs' });
    }

    const rounds = [];
    for (let i = 0; i < count; i++) {
      const path = 'carrier' + i + '.json';
      const field = shape === 'long' ? 'overnightDeliveryWeight' : 'weight';
      const old = String(seed * 100 + 1101 + 10 * i);
      const next = String(Number(old) + 3);
      const label = 'region ' + seed + ' carrier ' + i + ' has correct weight';
      const current = { channel: 'local', available: true, [field]: Number(old), scale: 10, unit: 'g' };
      const a = format(current);
      const b = format({ ...current, [field]: Number(next) });
      const line = text => text.split('\n').find(l => l.includes(field));
      const short = { oldText: line(a), newText: line(b) };
      let edits = [{ oldText: a, newText: b }];
      if (shape === 'short' || (shape === 'mixed' && i === count - 1)) edits = [short];
      if (shape === 'two') edits = [{ oldText: '"local"', newText: '"regional"' }, short];
      const clean = pass && i === count - 1;
      put(path, a);
      put('service' + i + '.mjs', `import c from './${path}' with { type: 'json' };
export const weight = () => c.${field};`);
      put('validate' + i + '.test.mjs', `import { weight } from './service${i}.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
test('${label}', () => assert.equal(weight(), ${Number(next) + (clean ? 0 : 1)}));`);
      rounds.push({ path, edits, field, next, clean, old, label,
        command: 'node --test --test-reporter=tap validate' + i + '.test.mjs' });
    }
    put('catalog.txt', 'delivery matrix\n'.repeat(600));
    for (const { path, edits, field, next, clean, old, label, command } of rounds) {
      await calls('edit', { path, edits });
      assert.equal(String(JSON.parse(readFileSync(join(cwd, path), 'utf8'))[field]), next);
      const verify = await calls('bash', { command });
      assert.equal(verify.isError, !clean);
      if (!clean) expected.push({ path, field, old, next, label });
    }
    await calls('read', { path: 'catalog.txt' });
    return { messages, expected };
  });
}

export function observe(t, arm, window) {
  const api = policies[arm];
  const record = api.compact(t.messages, { window }).inserted[0];
  const ledger = api.savedLedger(record);
  const block = record.content.find(b => b.text.includes('Deterministic symbol & failed-attempt ledger'));
  assert((block?.text.length ?? 0) <= Math.min(6000, Math.floor(window * 3 * 0.25 * 0.35)));
  if (block) {
    const restored = structuredClone(record);
    api.restoreLedger(restored, structuredClone(ledger));
    assert.deepEqual(api.savedLedger(restored), ledger);
  }
  return { attempts: ledger?.attempts ?? [], chars: block?.text.length ?? 0, slices: ledger?.slices ?? [] };
}
export function grade(expected, attempts) {
  let complete = 0, labels = 0, latest = false;
  for (const x of expected) {
    const row = attempts.find(s => s.startsWith('edited ' + x.path + ' ') && s.endsWith('FAILED: ' + x.label));
    if (!row) continue;
    labels++;
    const [a, b] = row.split(' -> + ');
    if (a.includes(x.field) && a.includes(x.old) && b?.includes(x.next)) {
      complete++;
      if (x === expected.at(-1)) latest = true;
    }
  }
  const mark = expected.length === complete && attempts.length === complete ? 'P' : 'F';
  return { complete, latest, labels, mark };
}
