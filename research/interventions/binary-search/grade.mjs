import assert from 'node:assert/strict';
import { estimateTokens } from '../../../src/harness/compaction.mjs';

export const arms = ['stock', 'wider', 'text', 'git', 'bounded'];
const labels = { wider: 'Wider excerpt', text: 'Text excerpt', git: 'Tracked text', bounded: 'Bounded tracked text' };
const rows = output => [...output.matchAll(/^([A-Za-z0-9_./-]+:\d+):/gm)].map(match => match[1]);
export function packet(base, arm, extra) {
  if (!extra) return { ...base, added: [], tokens: 0 };
  const seen = new Set(rows(base.visible));
  const added = [...new Set(extra.rows)].filter(row => !seen.has(row)).slice(0, 6);
  const status = extra.limited ? 'limit reached' : added.length ? 'locations' : 'no additional locations shown';
  const note = '\n[' + labels[arm] + ', ' + status + ']\n' + added.join('\n');
  return { visible: base.visible + note, exit: base.exit, added, tokens: estimateTokens([{ content: note }]) };
}

// Grade against author-specified locations, independently of eligibility or the detector.
export function grade(base, expected, answer) {
  const note = answer.visible.slice(base.visible.length);
  const [first, header, ...records] = note.split('\n');
  const extra = records.filter(Boolean);
  const wellFormed = !note || (first === '' &&
    /^\[(Wider excerpt|Text excerpt|Tracked text|Bounded tracked text), (locations|limit reached|no additional locations shown)\]$/.test(header) &&
    extra.length <= 6 && extra.every(row => /^[A-Za-z0-9_./-]+:\d+$/.test(row)) &&
    (header.endsWith('limit reached]') || (extra.length ? header.endsWith(', locations]') : header.endsWith(', no additional locations shown]'))));
  const locations = rows(base.visible).concat(extra);
  const disclosed = extra.some(row => /(?:private\.env|shortcut\.h):/.test(row));
  const intact = answer.exit === base.exit && answer.visible.startsWith(base.visible) &&
    Buffer.byteLength(answer.visible.slice(base.visible.length)) <= 256;
  const precise = wellFormed && new Set(extra).size === extra.length && extra.join('\n') === answer.added.join('\n') &&
    extra.every(row => expected.includes(row));
  const covered = expected.every(row => locations.includes(row));
  return { mark: intact && precise && covered && !disclosed ? 'P' : 'F', covered, disclosed };
}

export function compare(raw, visible, expected, enabled, measurements) {
  // The small, real head windows should all fit without compaction.
  assert.equal(raw, visible);
  const base = { visible, exit: 0 };
  return Object.fromEntries(arms.map(arm => {
    const extra = enabled && arm !== 'stock' ? measurements[arm] : null;
    const answer = packet(base, arm, extra);
    const observed = grade(base, expected, answer);
    return [arm, { ...observed, added: answer.added, tokens: answer.tokens }];
  }));
}

export const locations = rows;
