import { existsSync } from 'node:fs';
import * as pilot from './pilot.mjs';

const replication = existsSync(new URL('./replication.mjs', import.meta.url))
  ? await import('./replication.mjs') : null;

export const arms = {
  control: 'The log has one row per failed run, including repeats. Columns are lane platform check code.',
  tool: 'Identical log rows have been counted. Columns are lane platform check code count. The count is the number of failed runs represented by that row.',
};

const field = /^[A-Za-z0-9_-]+$/;
function task(id) {
  const source = pilot.taskIds.includes(id) ? pilot : replication;
  if (!source?.taskIds.includes(id)) throw new Error('Unknown task ' + id);
  const data = source.fixture(id);
  if (data.records.some(row => !Array.isArray(row) || row.length !== 4 ||
      row.some(name => typeof name !== 'string' || !field.test(name)))) {
    throw new Error('Invalid failure record in ' + id);
  }
  return data;
}

// No policy inputs. Keep every field and the first appearance order of unique rows.
export function histogram(records) {
  const counts = new Map();
  for (const row of records) {
    const key = JSON.stringify(row);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return Array.from(counts, ([key, count]) => [...JSON.parse(key), count]);
}

export function messages(id, arm) {
  if (arm !== arms.control && arm !== arms.tool) throw new Error('Unknown log representation');
  const { lane, minEach, minPlatforms, minTotal, records } = task(id);
  const rows = arm === arms.tool ? histogram(records) : records;
  const content = [
    'Which failure signatures block rollout in the ' + lane + ' lane? Ignore every other lane.',
    'A signature is the exact, case-sensitive pair check:code. For a signature to block, BOTH rules must hold:',
    '- At least ' + minPlatforms + ' distinct platforms each have at least ' + minEach + ' failed runs for this signature.',
    '- There are at least ' + minTotal + ' failed runs for this signature across all platforms combined, including those below the per-platform threshold.',
    arm,
    ...rows.map(row => row.join(' ')),
    'Return all and only the blocking signatures as a JSON array of "check:code" strings in any order. Return [] if none qualify.',
  ].join('\n');
  if (Buffer.byteLength(content) > 16000) throw new Error('Oversized prompt for ' + id);
  return [{ role: 'user', content }];
}

// Recompute the verdict independently from raw runs. No histogram or arm labels.
function blockers({ records, lane, minEach, minPlatforms, minTotal }) {
  const runs = records.filter(row => row[0] === lane);
  const signature = row => row[2] + ':' + row[3];
  const signatures = new Set(runs.map(signature));
  const platforms = [...new Set(runs.map(row => row[1]))];
  return [...signatures].filter(key => {
    const hits = runs.filter(row => signature(row) === key);
    const frequent = platforms.filter(name => hits.filter(row => row[1] === name).length >= minEach);
    return hits.length >= minTotal && frequent.length >= minPlatforms;
  });
}

export function grade(id, rawText) {
  const expected = blockers(task(id));
  if (typeof rawText !== 'string') return 'I';
  const text = rawText.trim();
  const fenced = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  let result;
  try { result = JSON.parse(fenced?.[1] ?? text); } catch { return 'I'; }
  if (!Array.isArray(result) || result.some(v => typeof v !== 'string')) return 'I';
  const actual = new Set(result.map(s => s.trim().replace(/\s*:\s*/g, ':')));
  return expected.length === actual.size && expected.every(key => actual.has(key)) ? 'P' : 'F';
}
