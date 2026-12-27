import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';

const run = promisify(execFile);
const limit = 512 * 1024;
const id = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

// Only host-owned data from the dedicated review checkout enters Git.
// Each instance lives for exactly one runSession. A failed capture stays failed.
export function snapshot({ cwd, base, head }) {
  if (!id.test(base) || !id.test(head) || base.length !== head.length) return null;
  let started = false;
  let text;
  let next = 0;
  let cursor;
  const stats = { commands: 0, bytes: 0 };
  async function page(input, signal) {
    if (!input || typeof input !== 'object' || Array.isArray(input)
      || Object.keys(input).sort().join(',') !== (started ? 'cursor,offset' : 'offset')
      || input.offset !== next || (started && (!cursor || input.cursor !== cursor))) {
      throw new Error('Unavailable review cursor.');
    }
    signal?.throwIfAborted();
    if (!started) {
      started = true;
      stats.commands++;
      const { stdout, stderr } = await run('git', [
        '--no-replace-objects', 'diff', '--no-ext-diff', '--no-textconv', '--no-color', base, head, '--',
      ], { cwd, signal, timeout: 10_000, encoding: 'buffer', maxBuffer: limit })
        .catch(() => { throw new Error('Review capture failed or exceeded 512 KiB.'); });
      if (stderr.length || stdout.length > limit) throw new Error('Incomplete review capture.');
      text = new TextDecoder('utf-8', { fatal: true }).decode(stdout);
      stats.bytes = stdout.length;
    }
    let end = Math.min(next + 60_000, text.length);
    if (end < text.length) {
      const newline = text.lastIndexOf('\n', end - 1);
      if (newline >= next) end = newline + 1;
      else if (/[\ud800-\udbff]/.test(text[end - 1])) end--;
    }
    const body = text.slice(next, end);
    cursor = end < text.length ? randomUUID() : null;
    const suffix = cursor ? ' offset=' + end + ' cursor=' + cursor : ' end';
    const header = '[Review patch ' + base + '..' + head + ' from=' + next + suffix + ']\n';
    next = end;
    if (!cursor) text = undefined;
    return header + body;
  }
  return { page, stats };
}
