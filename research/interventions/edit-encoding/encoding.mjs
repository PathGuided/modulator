import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const url = process.env.EDIT_SCHEMA ? pathToFileURL(process.env.EDIT_SCHEMA) : new URL('../edit-factors/schema.mjs', import.meta.url);
assert.equal(createHash('sha256').update(readFileSync(url)).digest('hex'),
  'c4f8d3beed7126a50f80bc0a74c33463949cc39fe9dad7beebe4f97b4e29cc68');
export const { arms, wrap, factor, expand } = await import(url);
