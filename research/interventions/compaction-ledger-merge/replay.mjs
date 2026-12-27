import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseSession } from '../../../src/harness/saved-session.mjs';

const text = value => ({ type: 'text', text: value });
const window = 12000;
const header = '[harness] Deterministic symbol & failed-attempt ledger';
const note = '[operator] Keep both packages.';
const page = statement => statement + '\n' + '// Pricing examples and call sites.\n'.repeat(19);
const read = path => readFileSync(path, 'utf8');

// Script the same work for either compactor. The assertions concern the
// actual delivered record, independently of any retained private index.
export function replay(api, task, name = 'price') {
  const dir = mkdtempSync(join(tmpdir(), 'ledger-'));
  try {
    for (const part of ['core', 'legacy']) mkdirSync(join(dir, part));
    const path = 'core/' + name + '.mjs', sibling = 'legacy/' + name + '.mjs';
    const main = join(dir, path), other = join(dir, sibling);
    const source = n => page('export const LIMIT = ' + n + ';') + page('export const STEP = 3;');
    writeFileSync(main, source(10));
    writeFileSync(other, page('export const LIMIT = 90;'));
    const request = 'Update ' + name + ' in core.';
    let messages = [{ role: 'user', content: request }, { role: 'user', content: note }];
    let seq = 0;
    function step(tool, args, output, isError = false) {
      const id = String(++seq);
      messages.push({ role: 'assistant', content: [{ type: 'toolCall', id, name: tool, arguments: args }] },
        { role: 'toolResult', toolCallId: id, toolName: tool, content: [text(output)], isError });
    }
    function shorten() {
      step('bash', { command: 'node --test' }, 'ok - verification\n'.repeat(1700));
      assert.ok(api.estimateTokens(messages) >= api.compactAt(window));
      messages = api.compact(messages, { window }).messages;
      assert.equal(messages[0].content, request);
      assert.ok(messages[1].content.some(b => b.text === note));
    }
    function write(value) {
      writeFileSync(main, value);
      step('write', { path, content: value }, 'ok');
    }
    function fail(n) {
      write(source(n));
      step('bash', { command: 'node --test' }, 'AssertionError: failure ' + n, true);
    }
    const range = offset => {
      const lines = read(main).split('\n');
      step('read', { path, offset, limit: 20 }, lines.slice(offset - 1, offset + 19).join('\n'));
    };
    if (task === 'disjoint' || task === 'same-page') range(1);
    else step('read', { path }, read(main));
    step('read', { path: sibling }, read(other));
    if (task === 'repair' || task === 'saturated') fail(10);
    shorten();

    if (task === 'resume') {
      const saved = { version: 1, startCommit: '0'.repeat(40), messages, ledger: api.savedLedger?.(messages[1]) };
      messages = parseSession(JSON.parse(JSON.stringify(saved)), ['read', 'bash']).messages;
    }
    switch (task) {
      case 'stable': step('bash', { command: 'cat package.json' }, '{}'); break;
      case 'regenerated':
        writeFileSync(main, source(25));
        step('bash', { command: 'node generate.mjs' }, 'done');
        step('read', { path }, read(main));
        break;
      case 'failed': step('read', { path }, 'File unavailable', true); break;
      case 'short': step('read', { path, limit: 1 }, read(main).split('\n')[0]); break;
      case 'comment': write('// Updated examples.\n' + read(main)); break;
      case 'repeat': step('read', { path }, read(main)); break;
      case 'disjoint': range(21); break;
      case 'same-page': write(source(20)); range(1); break;
      case 'repair': fail(20); step('read', { path }, read(main)); break;
      case 'saturated': for (let i = 11; i <= 17; i++) fail(i); break;
      case 'rewrite':
      case 'resume':
      case 'restore':
      case 'triple':
        write(source(20));
        step('read', { path }, read(main));
        if (task === 'restore' || task === 'triple') {
          shorten();
          write(source(task === 'restore' ? 10 : 30));
          step('read', { path }, read(main));
        }
        break;
      default: throw Error('Unknown fixture ' + task);
    }
    shorten();
    const ledgers = messages[1].content.map(b => b.text).filter(t => t.startsWith(header));
    const lines = ledgers.join('\n').split('\n');
    const slices = [];
    let current;
    for (const line of lines) {
      if (line === path + ':') current = 'core';
      if (line === sibling + ':') current = 'legacy';
      if (line.startsWith('  ')) {
        const [, id, value] = line.match(/^  export const (LIMIT|STEP) = (\d+);$/);
        slices.push(current + '.' + id + '=' + value);
      }
    }
    const failures = lines.filter(line => line.startsWith('- Attempt')).map(line => {
      const [, id] = line.match(/ => FAILED: AssertionError: failure (\d+)$/);
      assert.ok(line.includes('edited ' + path + ' (write)'));
      return Number(id);
    });
    return { slices: slices.sort(), failures, blocks: ledgers.length, chars: ledgers.join('').length };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
