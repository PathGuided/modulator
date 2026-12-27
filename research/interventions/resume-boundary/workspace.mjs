import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { notice, snapshot } from './boundary.mjs';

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
export const { panel, classify } = await load('panel.mjs');

export async function session(spec, arm, model, ask, budget) {
  let at, marker, diff = 0, turn = 0;
  const result = await build(spec, 'stock', model, async (context, root) => {
    turn++;
    const { messages } = context;
    if (at === undefined) {
      at = messages.length;
      marker = notice(snapshot(join(root, 'project'), messages), arm);
    }
    const calls = new Set(messages.slice(at).flatMap(m => m.role !== 'assistant' ? [] :
      m.content.filter(b => b.type === 'toolCall' && b.name === 'bash' && b.arguments.command === 'git diff HEAD').map(b => b.id)));
    if (!diff && messages.slice(at).some(m => m.role === 'toolResult' && calls.has(m.toolCallId) && !m.isError)) diff = turn;
    if (marker) context = { ...context, messages: [...messages.slice(0, at),
      { role: 'user', content: marker, timestamp: 1 }, ...messages.slice(at)] };
    return ask(context, root, { at, marker });
  }, budget);
  return { ...result, delivered: Boolean(marker), diff };
}
