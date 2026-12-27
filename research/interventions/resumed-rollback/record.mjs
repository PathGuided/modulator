import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import { runSession } from '../../../src/harness/session.mjs';
import { parseSession } from '../../../src/harness/saved-session.mjs';
import { join } from 'node:path';
import { script, tool } from '../review-repair-effort/host.mjs';
import assert from 'node:assert/strict';
import { compact } from '../../../src/harness/compaction.mjs';
import { snapshot, smoke } from './projects.mjs';

const url = process.env.ATTEMPT_FORMATS ? pathToFileURL(process.env.ATTEMPT_FORMATS) :
  new URL('../attempt-space/formats.mjs', import.meta.url);
assert.equal(createHash('sha256').update(readFileSync(url)).digest('hex'),
  'e0e3ce633493437eafa46e8275fefa4b2bd30934bb45f3d6fbcb0617410cfe79');
const { policies } = await import(url);
export const arms = ['stock', 'brief', 'split'];
export async function seed(cwd, native, service, git, arm, root, model) {
  const steps = [
    ...Object.entries(service.changes).map(([path, edits]) => tool('change-' + path, 'edit', { path, edits })),
    tool('failed-check', 'bash', { command: smoke }),
    tool('notes', 'read', { path: 'guide.txt' }),
  ];
  const runDir = join(root, 'initial');
  const result = await runSession({
    role: 'build', mode: 'active', task: service.task, cwd, runDir, model,
    stateDir: join(root, 'initial-state'), contextWindow: 1048576,
    maxTurns: steps.length, minutes: Infinity, spend: { usd: 0, limit: 0.45 },
    signal: new AbortController().signal, createFileTools: native,
    complete: async () => script([steps.shift()]),
  });
  assert.equal(result.turns, 4);
  assert.equal(steps.length, 0);
  assert.deepEqual(snapshot(cwd), service.proposed);
  assert.doesNotMatch(readFileSync(join(runDir, 'events.jsonl'), 'utf8'), /auth failed/i);
  const raw = JSON.parse(readFileSync(join(runDir, 'session.json'), 'utf8'));
  const messages = raw.messages;
  const check = messages.find(m => m.toolCallId === 'failed-check');
  assert(check.isError);
  assert.match(check.content[0].text, /not ok 2 - .* fits storage/);
  const options = { window: 4200, changed: git('diff', '--name-only', 'HEAD').trim() };
  const compressed = policies[arm].compact(messages, options);
  const strip = xs => xs.map(({ timestamp, ...m }) => m);
  assert.deepEqual(strip(policies.stock.compact(messages, options).messages), strip(compact(messages, options).messages));
  const ledger = policies[arm].savedLedger(compressed.messages[1]);
  assert.equal(ledger.attempts.length, 1);
  const entry = ledger.attempts[0];
  assert(entry.includes('fits storage'));
  const saved = parseSession({ ...raw, messages: compressed.messages, ledger, compactedTurns: 3 },
    ['bash', 'edit', 'read']);
  assert.equal(saved.turns, 4);
  return { saved, delivery: { visible: entry.includes(String(service.original)), chars: entry.length } };
}
