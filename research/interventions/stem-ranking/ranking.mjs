import { readFileSync } from 'node:fs';
import { UNIVERSAL_BUILD_DETECTORS } from '../../../src/detectors/universal-build.mjs';
import { interpolateFacts } from '../../../src/contracts/patterns.mjs';

const pack = JSON.parse(readFileSync(new URL('../../../packs/universal/pack.json', import.meta.url)));
const rule = pack.rules.find(r => r.id === 'missing-path');
const detector = UNIVERSAL_BUILD_DETECTORS.find(d => d.name === rule.when.detector);

function distance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 0; i < a.length; i++) {
    const next = [i + 1];
    for (let j = 0; j < b.length; j++) {
      next.push(Math.min(next[j] + 1, prev[j + 1] + 1, prev[j] + Number(a[i] !== b[j])));
    }
    prev = next;
  }
  return prev[b.length];
}

function words(name) {
  const stem = name.replace(/\.[^.]+$/, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2');
  return new Set(stem.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
}

export function order(entries, requested, arm) {
  if (arm === 'signal') return entries.slice(0, 40);
  if (arm === 'window') {
    const index = entries.findIndex(s => s >= requested);
    const start = Math.max(0, Math.min(entries.length - 6, (index < 0 ? entries.length : index) - 3));
    return entries.slice(start, start + 6);
  }
  const query = requested.slice(0, 128);
  const terms = words(query);
  function rank(entry) {
    const name = entry.replace(/\/$/, '').slice(0, 128);
    const edits = distance(query, name);
    if (arm !== 'hybrid' && arm !== 'exact') return edits;
    // Combine the edit cost with the Dice dissimilarity of the two word sets.
    const tokens = words(name);
    const matches = [...tokens].filter(t => terms.has(t)).length;
    if (arm === 'exact') return terms.size === tokens.size && matches === terms.size ? edits - 129 : edits;
    const overlap = 2 * matches / Math.max(1, terms.size + tokens.size);
    return edits + query.length * (1 - overlap);
  }
  const count = arm !== 'six' && entries.length <= 20 ? entries.length : 6;
  return entries.map(name => ({ name, cost: rank(name) }))
    .sort((a, b) => a.cost - b.cost).slice(0, count).map(item => item.name);
}

// Preserve the original observation. Only the fact passed to the rule changes.
export function message(event, requested, arm) {
  const { observations } = event;
  const nearby = order(observations.directory_listings[0].entries, requested, arm);
  const facts = { ...observations.facts, nearby };
  const result = detector.run({ ...event, observations: { ...observations, facts } });
  if (!result.matched) throw new Error('Expected a recognized missing read');
  return interpolateFacts(rule.do.tell, { ...facts, ...result.facts }).text;
}
