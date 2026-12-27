import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { studyCompactor } from '../../trials/compactor.mjs';

const { compact, compactAt, estimateTokens } = await studyCompactor('freshness');

const padding = '// Previous examples and usage notes.\n'.repeat(20);
const text = value => ({ type: 'text', text: value });
const file = (name, limit) => [
  'export function ' + name + '(amount) {',
  '  if (amount > ' + limit + ') throw new RangeError("over limit");',
  '  return amount;',
  '}',
  padding,
].join('\n');

// Decode only our fixture grammar. This is a measurement of the emitted
// blocks. A runtime implementation would carry metadata on the original
// entries and would never open a path supplied by a rendered message.
function slices(record) {
  const rows = [];
  for (const block of record.content) {
    if (!block.text.startsWith('[harness] Deterministic symbol')) continue;
    const lines = block.text.split('\n');
    const start = lines.indexOf('Evicted read symbol/guard slices:');
    if (start === -1) continue;
    for (let i = start + 1; lines[i]; i += 4) {
      assert.match(lines[i], /^[a-z]+\.mjs:$/);
      const path = lines[i].slice(0, -1);
      const body = lines.slice(i + 1, i + 4).map(line => line.trim()).join('\n');
      rows.push({ path, body });
    }
  }
  return rows;
}

function trace(cwd, operation, name) {
  const target = name + '.mjs', sibling = 'units.mjs';
  const newer = file(name, 25), original = file(name, 20);
  const save = (path, contents) => writeFileSync(join(cwd, path), contents);
  const load = path => readFileSync(join(cwd, path), 'utf8');
  save(target, original);
  save(sibling, file('units', 90));

  const window = 12_000;
  let shortenAt = compactAt(window);
  const task = { role: 'user', content: 'Update the limit and preserve unit conversion.' };
  let messages = [task], seq = 0;
  const edits = new Map();
  const reads = [];
  function step(tool, args, output, isError = false) {
    const id = String(++seq);
    messages.push({ role: 'assistant', content: [{ type: 'toolCall', id, name: tool, arguments: args }] },
      { role: 'toolResult', toolName: tool, toolCallId: id, content: [text(output)], isError });
    if (tool === 'read' && output.length > 500) reads.push({ path: args.path, contents: output, seq });
    if (['edit', 'write'].includes(tool) && !isError) edits.set(args.path, seq);
  }
  function shorten() {
    // Force preceding turns out of the recent tail. The shell output is
    // synthetic and only sets the size of that tail.
    step('bash', { command: 'node --test' }, 'ok - passed\n'.repeat(2500));
    assert.ok(estimateTokens(messages) >= shortenAt);
    messages = compact(messages, { window, changed: null }).messages;
    shortenAt = compactAt(window, estimateTokens(messages));
    assert.deepEqual(messages[0], task);
  }
  step('read', { path: target }, load(target));
  step('read', { path: sibling }, load(sibling));
  if (operation.startsWith('twice-')) shorten();

  if (operation === 'unrelated') {
    const content = 'export const scale = 1000;';
    save('scale.mjs', content);
    step('write', { path: 'scale.mjs', content }, 'ok');
  } else if (operation === 'move') {
    renameSync(join(cwd, target), join(cwd, 'archive.mjs'));
    step('bash', { command: 'mv ' + target + ' archive.mjs' }, '');
  } else if (operation === 'regenerate') {
    save(target, newer);
    step('bash', { command: 'node generate.mjs' }, 'regenerated');
  } else if (operation === 'failed') {
    step('edit', { path: target, oldText: 'amount > 50', newText: 'amount > 25' }, 'Target missing', true);
  } else if (operation === 'rewrite') {
    save(target, newer);
    step('write', { path: target, content: newer }, 'ok');
  } else if (operation !== 'stable') {
    const oldText = operation === 'comment' ? padding : 'amount > 20';
    const newText = operation === 'comment' ? padding.replace('Previous', 'Latest') : 'amount > 25';
    save(target, original.replace(oldText, newText));
    step('edit', { path: target, oldText, newText }, 'ok');
    if (operation === 'restore') {
      save(target, original);
      step('edit', { path: target, oldText: newText, newText: oldText }, 'ok');
    }
    if (operation === 'short') step('read', { path: target, limit: 3 }, load(target).split('\n').slice(0, 3).join('\n'));
    if (operation.endsWith('long')) step('read', { path: target }, load(target));
  }
  shorten();

  // Apply both shadow filters to just the entries the shipped compactor
  // actually emitted. Neither arm can restore a missing entry.
  const stock = [], invalidated = [], version = [];
  const snapshots = new Map();
  for (const { path, body } of slices(messages[1])) {
    const read = reads.findLast(r => r.path === path &&
      r.contents.split('\n').slice(0, 3).map(line => line.trim()).join('\n') === body);
    assert.ok(read, 'Every rendered excerpt must come from a known read');
    const claim = path + ':' + body;
    stock.push(claim);
    if (read.seq > (edits.get(path) ?? 0)) invalidated.push(claim);
    if (!snapshots.has(path)) {
      try { snapshots.set(path, load(read.path)); }
      catch (error) {
        if (error.code !== 'ENOENT') throw error;
        snapshots.set(path, null);
      }
    }
    if (read.contents === snapshots.get(path)) version.push(claim);
  }
  return { stock, invalidated, version };
}

export function replay(operation, name = 'quota') {
  const cwd = mkdtempSync(join(tmpdir(), 'read-freshness-'));
  try {
    return trace(cwd, operation, name);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
