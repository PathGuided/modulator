// A proposal can point to a related rule without measuring it. Keep this
// cross-reference outside the study index and the set of measured rules.
import { readFileSync, readdirSync } from 'node:fs';

export { fixedInstructions } from './agent-instructions.mjs';

export const layers = ['universal', 'stack', 'team', 'preference', 'project'];

const packs = new URL('../../packs/', import.meta.url);
const ids = path => JSON.parse(readFileSync(new URL(path, packs))).rules.map(r => r.id);
const preferences = readdirSync(new URL('opinion/', packs), { withFileTypes: true })
  .filter(d => d.isDirectory()).flatMap(d => ids('opinion/' + d.name + '/pack.json'));
const nonStack = [...preferences, ...ids('universal/pack.json')];

export function placements(topics, rules, rows) {
  const known = new Set([...rules.map(r => r.id), ...nonStack]);
  const remaining = new Set(topics.map(t => t.id));
  const lookup = new Map();
  for (const { id, layer, local, contribution, rules: links } of rows) {
    if (!remaining.delete(id) || !layers.includes(layer) || !local?.trim() || !contribution?.trim()) {
      throw Error('Invalid or repeated placement for ' + id);
    }
    const derived = links === '@catalog';
    const linked = derived
      ? rules.filter(r => r.topic?.source === 'catalog' && r.topic.cue === id).map(r => r.id)
      : links === '-' ? [] : links.split(' ');
    if (new Set(linked).size !== linked.length || !linked.every(rule => known.has(rule)) ||
        (derived && !linked.length) || (layer === 'preference' && (!linked.length || !linked.every(k => preferences.includes(k))))) {
      throw Error('Invalid rule links for ' + id);
    }
    lookup.set(id, { layer, local, contribution, rules: linked });
  }
  if (remaining.size) throw Error('Missing placement for ' + [...remaining].join(', '));
  return topics.map(t => ({ ...t, placement: lookup.get(t.id) }));
}
