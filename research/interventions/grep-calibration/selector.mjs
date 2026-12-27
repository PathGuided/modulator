import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const source = process.env.GREP_PREVIEW ? pathToFileURL(process.env.GREP_PREVIEW) :
  new URL('../grep-hits/preview.mjs', import.meta.url);
assert.equal(createHash('sha256').update(readFileSync(source)).digest('hex'),
  '51c5d40d0acb2be3c9af2a0c9c338fdcfbb482c0554083848a3850053a99c168');
export const { arms, present } = await import(source);
