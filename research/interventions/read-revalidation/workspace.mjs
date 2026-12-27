import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { identify, overlay } from './revalidate.mjs';

const source = process.env.RESUME_READ ?? fileURLToPath(new URL('../resume-read', import.meta.url));
const load = file => import(pathToFileURL(join(source, file)));
for (const [file, expected] of Object.entries({
  'build.mjs': 'febb47489efe7b80e24a0376c8decbd6fa18f49e297974ced421783dfe8fbaf5',
  'releases.mjs': '96fe5bedd9df57994ad6487f444433837b45d8f21ab6d36668f93b02976f1231',
  'corrected.mjs': 'b17e15796dc0abd3edf39975645892b8f93c299c9c0c5189ee88335784039043',
  'panel.mjs': '7e068da490707e27bfd8d0a43ed47aaa00e8ce5504435caf93752ab9c4dd8a6b',
  'guard.mjs': 'bd419c7c70eacd1fa05b3f164b53424c838b78ae4488b72220db0de3814549dc',
})) assert.equal(createHash('sha256').update(readFileSync(join(source, file))).digest('hex'), expected);
const { build } = await load('build.mjs');
export const { expose } = await load('corrected.mjs');
export const { grade } = await load('releases.mjs');
export const { classify } = await load('panel.mjs');

export async function session(spec, arm, model, ask, budget) {
  let obsolete, length, marker = '', turn = 0, fresh = 0;
  const input = spec.client ? (await import('./dual.mjs')).build : build;
  let boundary;
  if (arm === 'names') {
    const dir = process.env.BOUNDARY ?? fileURLToPath(new URL('../resume-boundary', import.meta.url));
    const file = join(dir, 'boundary.mjs');
    assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'),
      '4144a2a204c0fa9e521b3c222f277180800c94765e1475b4b0aeabd75736fa86');
    boundary = await import(pathToFileURL(file));
  }
  const result = await input(spec, 'stock', model, async (context, root) => {
    turn++;
    const { messages } = context;
    if (!obsolete) {
      length = messages.length;
      obsolete = identify(join(root, 'project'), messages);
      if (boundary) marker = boundary.notice(boundary.snapshot(join(root, 'project'), messages), arm);
    }
    const tail = messages.slice(length);
    const reads = new Set(tail.flatMap(m => m.role !== 'assistant' ? [] :
      m.content.filter(b => b.type === 'toolCall' && b.name === 'read' &&
        /^(?:\.\/|\/workspace\/)?service\.json$/.test(b.arguments.path)).map(b => b.id)));
    if (!fresh && tail.some(m => m.role === 'toolResult' && !m.isError && reads.has(m.toolCallId))) fresh = turn;
    const prefix = overlay(messages.slice(0, length), obsolete, boundary ? 'stock' : arm);
    if (marker) prefix.push({ role: 'user', content: marker, timestamp: 1 });
    return ask({ ...context, messages: [...prefix, ...tail] }, root, obsolete, { marker, length });
  }, budget);
  return { ...result, matches: obsolete.size, fresh, ...(spec.client && { marker: Boolean(marker) }) };
}
