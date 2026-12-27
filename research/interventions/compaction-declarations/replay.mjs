import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { studyCompactor } from '../../trials/compactor.mjs';
import { helper } from './histories.mjs';
import { eligibility } from './policy.mjs';

const { compact, compactAt, estimateTokens, extractEvictedLedger } = await studyCompactor('declarations');

const path = 'charges.mjs', sibling = 'units.mjs';
const marker = 'Evicted read symbol/guard slices:\n';
const text = value => ({ type: 'text', text: value });

function turn(id, name, args, output) {
  return [
    { role: 'assistant', content: [{ type: 'toolCall', id, name, arguments: args }] },
    { role: 'toolResult', toolCallId: id, toolName: name, content: [text(output)] },
  ];
}
const project = (file, output) => extractEvictedLedger(turn('1', 'read', { path: file }, output)).split(marker)[1];

// Probe only these generated fixtures. No source text executes in policy.mjs.
async function probe(filename, version, name) {
  const mod = await import(pathToFileURL(filename).href + '?' + version);
  const run = mod.Charges?.charge ?? mod[name];
  assert.equal(typeof run, 'function');
  return Array.from({ length: 41 }, (_, x) => {
    try { return run(x); }
    catch (error) {
      assert.equal(error.message, 'limit');
      return 'rejected';
    }
  });
}

async function run(dir, task, options) {
  const filename = join(dir, path);
  const save = contents => writeFileSync(filename, contents);
  save(task.before);
  writeFileSync(join(dir, sibling), helper);
  const before = await probe(filename, 'before', task.name ?? 'charge');
  const window = 12_000;
  let messages = [{ role: 'user', content: 'Update charges while preserving the unit conversion.' }];
  let seq = 0, threshold = compactAt(window);
  const step = (...args) => messages.push(...turn(String(++seq), ...args));
  const reads = [];
  function read(file, id, partial = false) {
    const full = readFileSync(join(dir, file), 'utf8');
    const source = partial ? full.split('\n').slice(1).join('\n') : full;
    assert.ok(source.length > 500);
    step('read', partial ? { path: file, offset: 2 } : { path: file }, source);
    reads.push({ id, file, source, complete: !partial, block: project(file, source) });
  }
  function shorten() {
    step('bash', { command: 'node --test' }, 'ok - passed\n'.repeat(2500));
    assert.ok(estimateTokens(messages) >= threshold);
    messages = compact(messages, { window }).messages;
    threshold = compactAt(window, estimateTokens(messages));
  }
  read(path, 'prior', task.partial);
  read(sibling, 'units');
  if (task.twice) shorten();
  if (task.intermediate) {
    save(task.intermediate);
    step('write', { path, content: task.intermediate }, 'ok');
  }
  if (task.after === null) {
    renameSync(filename, join(dir, 'archived.mjs'));
    step('bash', { command: 'mv charges.mjs archived.mjs' }, '');
  } else {
    save(task.after);
    step('write', { path, content: task.after }, 'ok');
  }
  if (task.reread) read(path, 'current');
  shorten();

  // Match real rendered entries to this fixture's ordered read receipts.
  // Fail closed on clipping, missing entries or uncertain provenance.
  const blocks = messages[1].content.flatMap(({ text }) => {
    if (!text.startsWith('[harness] Deterministic symbol')) return [];
    return text.split(marker)[1].split(/\n(?=(?:charges|units)\.mjs:\n)/);
  });
  assert.deepEqual(blocks, reads.map(r => r.block));
  const live = new Map();
  for (const file of [path, sibling]) {
    try { live.set(file, readFileSync(join(dir, file), 'utf8')); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      live.set(file, null);
    }
  }
  const received = {};
  for (const record of reads) {
    const verdicts = eligibility(record, live.get(record.file), s => project(record.file, s), options);
    for (const [arm, keep] of Object.entries(verdicts)) {
      received[arm] ??= [];
      if (keep) received[arm].push(record.id);
    }
  }
  const after = live.get(path) == null ? null : await probe(filename, 'after', task.name ?? 'charge');
  const expected = ['units'];
  if (task.reread) expected.push('current');
  else if (after && before.every((v, i) => v === after[i])) expected.unshift('prior');
  return { expected, received };
}

export async function replay(task, options) {
  const dir = mkdtempSync(join(tmpdir(), 'compact-declarations-'));
  try { return await run(dir, task, options); }
  finally { rmSync(dir, { force: true, recursive: true }); }
}
