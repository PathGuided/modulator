// Offline. Run from the root with node research/interventions/verification-order/check.mjs.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runSession } from '../../../src/harness/session.mjs';

const checks = ['price', 'label'];
const cases = [
  { name: 'clean', failures: [] },
  { name: 'drops quantity', failures: ['price'] },
  { name: 'drops postal prefix', failures: ['label'] },
  { name: 'both defects', failures: ['price', 'label'] },
];

function project(cwd, failures) {
  mkdirSync(cwd);
  const file = (path, code) => writeFileSync(join(cwd, path), code + '\n');
  file('price.mjs', failures.includes('price')
    ? 'export const subtotal = line => line.cents;'
    : 'export const subtotal = line => line.cents * line.quantity;');
  file('label.mjs', failures.includes('label')
    ? 'export const postcode = address => String(Number(address.postcode));'
    : 'export const postcode = address => address.postcode;');
  file('price.test.mjs', `import assert from 'node:assert/strict';
import { subtotal } from './price.mjs';
assert.equal(subtotal({ cents: 25, quantity: 3 }), 75, 'price mismatch');`);
  file('label.test.mjs', `import assert from 'node:assert/strict';
import { postcode } from './label.mjs';
assert.equal(postcode({ postcode: '02108' }), '02108', 'label mismatch');`);
  const git = (...args) => execFileSync('git', args, { cwd });
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', 'commit', '--no-gpg-sign', '-qm', 'Start');
}

// Observe the results actually available at each new request. Copy them now,
// since the harness continues to append to the same conversation.
async function observe(cwd, dir, mode, batches) {
  const snapshots = [];
  const complete = async ({ messages }) => {
    const batch = batches[snapshots.length];
    snapshots.push(messages.filter(m => m.role === 'toolResult').map(m => {
      const { toolCallId: id, details: { exitCode } } = m;
      if (exitCode !== 0) assert.match(m.content.map(b => b.text).join('\n'), new RegExp(id + ' mismatch'));
      return [id, exitCode];
    }));
    assert.ok(snapshots.length <= batches.length + 1, 'unexpected follow-up');
    return {
      role: 'assistant', timestamp: Date.now(), stopReason: batch ? 'toolUse' : 'stop',
      content: batch ? batch.map(id => ({
        type: 'toolCall', id, name: 'bash', arguments: { command: `node --test ${id}.test.mjs` },
      })) : [{ type: 'text', text: 'Both checks completed. No edits.' }],
    };
  };
  const result = await runSession({
    cwd, mode, role: 'build', task: 'Run the two checks.', model: 'offline/scripted', complete,
    runDir: join(dir, 'run'), stateDir: join(dir, 'state'), minutes: Infinity,
    signal: new AbortController().signal, spend: { usd: 0, limit: 1 },
  });
  // A build with no edits is blocked at finish. Only delivery before that point matters.
  assert.equal(result.outcome, 'blocked', result.reason);
  assert.match(result.reason, /without changing anything/);
  return snapshots;
}

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'verification-order-')));
let runs = 0;
try {
  for (const { name, failures } of cases) {
    const cwd = join(tmp, name);
    project(cwd, failures);
    for (const mode of ['active', 'silent', 'off']) {
      for (const order of [checks, [...checks].reverse()]) {
        const expected = order.map(id => [id, Number(failures.includes(id))]);
        const probe = batches => observe(cwd, join(tmp, String(++runs)), mode, batches);
        assert.deepEqual(await probe([order]), [[], expected]);
        assert.deepEqual(await probe(order.map(id => [id])), [[], [expected[0]], expected]);
      }
    }
  }
  console.log(`${runs} scripted sessions passed. Both orders deliver both results together in a batch and one at a time across turns.`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
