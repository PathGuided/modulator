import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { place } from './attach.mjs';

const dir = process.env.BASE_REVIEW ?? fileURLToPath(new URL('../review-baseline', import.meta.url));
for (const [file, expected] of Object.entries({
  'review.mjs': '353f93611f8c9d5a38f9a1f2f8fe998c1cfa965b8f06b9d994f07607cd96d808',
  'entry.mjs': '630f5b12de972bafeacb0e5e61208d146af949a8a6e2359fe9f02b7162e0e97d',
})) assert.equal(createHash('sha256').update(readFileSync(join(dir, file))).digest('hex'), expected);
const host = await import(pathToFileURL(join(dir, 'review.mjs')));
export const { grade, prepare } = host;

export async function review(spec, arm, model, ask, budget) {
  let first = 0, turn = 0;
  const result = await host.review(spec, arm === 'stock' ? 'stock' : 'record', model, async (ctx, root, record) => {
    turn++;
    const { messages, sent } = place(ctx.messages, record, arm);
    const delivered = sent || (arm === 'record' && Boolean(record));
    if (delivered && !first) first = turn;
    return ask({ ...ctx, messages }, root, arm === 'record' ? record : '');
  }, budget);
  return { ...result, first, delivered: first > 0 };
}
export const { receipt } = await import(pathToFileURL(join(dir, 'entry.mjs')));
