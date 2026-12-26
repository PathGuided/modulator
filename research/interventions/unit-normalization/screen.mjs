import { existsSync } from 'node:fs';
import * as pilot from './pilot.mjs';

const replication = existsSync(new URL('./replication.mjs', import.meta.url))
  ? await import('./replication.mjs') : null;

export const arms = {
  control: 'Columns are service, baseline p95, candidate p95, baseline RSS, candidate RSS.',
  tool: 'Columns are service, then p95 in ms, then RSS in KiB. Each metric has four columns: baseline, candidate, signed change, percentage change. Percentage changes are rounded down to four decimal places, preserving all whole-percent cutoffs.',
};

function task(id) {
  const source = pilot.taskIds.includes(id) ? pilot : replication;
  if (!source?.taskIds.includes(id)) throw new Error('Unknown task ' + id);
  return source.fixture(id);
}

const time = { ns: 1n, us: 1000n, ms: 1000000n, s: 1000000000n };
const memory = { B: 1n, KiB: 1024n, MiB: 1048576n, GiB: 1073741824n };

function parse(value, units) {
  const parts = value.match(/^(\d+)(?:\.(\d{1,3}))?([A-Za-z]+)$/);
  if (!parts || !Object.hasOwn(units, parts[3])) throw new Error('Unexpected quantity ' + value);
  const [, whole, fraction = '', unit] = parts;
  const scaled = BigInt(whole + fraction) * units[unit];
  const divisor = 10n ** BigInt(fraction.length);
  if (!scaled || scaled % divisor) throw new Error('Expected positive whole ns or bytes');
  return scaled / divisor;
}

function decimal(value, places) {
  const digits = (value < 0n ? -value : value).toString().padStart(places + 1, '0');
  const fraction = digits.slice(-places).replace(/0+$/, '');
  return (value < 0n ? '-' : '') + digits.slice(0, -places) + (fraction ? '.' + fraction : '');
}

function measurements(before, after, units) {
  const base = parse(before, units);
  const next = parse(after, units);
  const delta = next - base;
  // Whole nanoseconds have six decimal places in ms. A byte is exactly 5^10 / 10^10 KiB.
  const format = n => units === time ? decimal(n, 6) : decimal(n * 5n ** 10n, 10);
  const scaled = delta * 1000000n;
  const percent = scaled / base - (scaled % base < 0n ? 1n : 0n);
  return [format(base), format(next), format(delta), decimal(percent, 4) + '%'];
}

// No knowledge of budgets. Preserve all readings and the original service order.
export function normalize(records) {
  return records.map(([id, t0, t1, m0, m1]) =>
    [id, ...measurements(t0, t1, time), ...measurements(m0, m1, memory)]);
}

export function messages(id, arm) {
  if (arm !== arms.control && arm !== arms.tool) throw new Error('Unknown measurement format');
  const { latencyPct, latencyDeltaMs, memoryPct, memoryDeltaKiB, records } = task(id);
  const rows = arm === arms.tool ? normalize(records) : records;
  const content = [
    'Which services block this build? Compare each service to its own baseline. A service blocks if either metric meets BOTH of its increase limits, including equality.',
    'p95 latency must increase by at least ' + latencyDeltaMs + ' ms AND at least ' + latencyPct + '% of baseline p95.',
    'Peak RSS must increase by at least ' + memoryDeltaKiB + ' KiB AND at least ' + memoryPct + '% of baseline RSS.',
    'Use exact comparisons. 1 s = 1000 ms, 1 ms = 1000 us = 1000000 ns. 1 GiB = 1024 MiB, 1 MiB = 1024 KiB, 1 KiB = 1024 B.',
    arm,
    ...rows.map(row => row.join(' ')),
    'Return only a JSON array of all blocking service names, case-sensitive, in any order. Return [] when none block.',
  ].join('\n');
  if (Buffer.byteLength(content) > 16000) throw new Error('Oversized prompt for ' + id);
  return [{ role: 'user', content }];
}

// Independent oracle. Read the original strings into thousandths of ns or bytes,
// then compare by cross multiplication without computing any rounded percentages.
function exceeds(before, after, pct, increase, suffixes, radix, target) {
  function scale(raw) {
    const amount = raw.match(/^[0-9.]+/)[0];
    const exponent = suffixes.indexOf(raw.slice(amount.length));
    if (exponent < 0) throw new Error('Unknown unit in ' + raw);
    const [integer, fraction = ''] = amount.split('.');
    return (1000n * BigInt(integer) + BigInt(fraction.padEnd(3, '0'))) * radix ** BigInt(exponent);
  }
  const base = scale(before);
  const delta = scale(after) - base;
  return delta >= scale(increase + target) && 100n * delta >= BigInt(pct) * base;
}

export function grade(id, rawText) {
  const { latencyPct, latencyDeltaMs, memoryPct, memoryDeltaKiB, records } = task(id);
  if (typeof rawText !== 'string') return 'I';
  const text = rawText.trim();
  const fenced = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  let result;
  try { result = JSON.parse(fenced?.[1] ?? text); } catch { return 'I'; }
  if (!Array.isArray(result) || result.some(v => typeof v !== 'string')) return 'I';
  const actual = new Set(result.map(s => s.trim()));
  const expected = records.filter(([, a, b, c, d]) =>
    exceeds(a, b, latencyPct, latencyDeltaMs, ['ns', 'us', 'ms', 's'], 1000n, 'ms') ||
    exceeds(c, d, memoryPct, memoryDeltaKiB, ['B', 'KiB', 'MiB', 'GiB'], 1024n, 'KiB'));
  return expected.length === actual.size && expected.every(([name]) => actual.has(name)) ? 'P' : 'F';
}
