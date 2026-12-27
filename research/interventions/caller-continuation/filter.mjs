import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const url = process.env.CALLER_POLICY ? pathToFileURL(process.env.CALLER_POLICY) : new URL('../handled-caller/policy.mjs', import.meta.url);
assert.equal(createHash('sha256').update(readFileSync(url)).digest('hex'),
  '926c83ec87048c2954a951195e9ce62097a372a54ad9797edcc026ee8770fd37');
const { positive, extract } = await import(url);
export const arms = ['stock', 'selective'];
export const marker = '[Modulator: Uncaught Nullable->Throw Transition]';

// A structural match on this small class of synchronous producers. Exclude
// other exports, async functions, thenables constructed in the body and edits
// beyond the missing-input branch. The experiment uses trusted local callers.
export function unchangedProducer({ fn, error, producer }, before, after) {
  const source = before[producer];
  if (typeof source !== 'string' || !/^\w+$/.test(fn) || !/^\w+$/.test(error)) return false;
  const shape = /^export class (\w+) extends Error \{\}\s+export function (\w+)\((\w+)\) \{\s+if \(\3 === (?:null|undefined)\) return null;\s+(?:if \(\3 instanceof Error\) throw \3;\s+)?return \3(?:\.\w+)*;\s+\}\s*$/;
  const match = shape.exec(source);
  return match?.[1] === error && match[2] === fn && match[3] !== error &&
    after[producer] === source.replace('return null;', 'throw new ' + error + '();');
}

export function filter(text, before, after) {
  const note = extract(text);
  const paths = note?.sites.map(s => s.path) ?? [];
  if (!note || !unchangedProducer(note, before, after)) return { text, paths };
  // Reuse the earlier direct import check for files at project root.
  const retained = note.sites.filter(site => !positive(note, site, before, after));
  const keep = retained.map(s => s.path);
  const [header, ...lines] = text.split('\n');
  assert(header.startsWith(marker) && lines.length === paths.length);
  const next = [header.replace('leaving ' + paths.length + ' ', 'leaving ' + keep.length + ' '),
    ...lines.filter((_, i) => keep.includes(paths[i]))];
  return { text: keep.length ? next.join('\n') : '', paths: keep };
}
