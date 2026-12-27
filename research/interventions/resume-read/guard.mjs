import { isDeepStrictEqual as equal } from 'node:util';

function earlier(messages, path) {
  const results = new Map(messages.filter(m => m.role === 'toolResult').map(m => [m.toolCallId, m]));
  let seen;
  for (const message of messages) {
    if (message.role !== 'assistant') continue;
    for (const call of message.content) {
      if (call.type !== 'toolCall' || call.arguments?.path !== path) continue;
      const result = results.get(call.id);
      if (!result || result.isError) continue;
      if (['write', 'edit'].includes(call.name)) seen = undefined;
      if (call.name !== 'read') continue;
      const { offset, limit } = call.arguments;
      const text = result.content[0]?.text;
      seen = offset == null && limit == null && result.content.length === 1 &&
        typeof text === 'string' && text.length <= 8192 ? text : undefined;
    }
  }
  return seen;
}
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const value = (obj, k) => Object.hasOwn(obj, k) ? obj[k] : undefined;

function lost(before, now, next, deep) {
  const keys = new Set([...Object.keys(before), ...Object.keys(now)]);
  for (const key of keys) {
    const a = value(before, key), b = value(now, key), c = value(next, key);
    if (equal(a, b) || equal(b, c)) continue;
    if (equal(a, c)) return true;
    if (deep && [a, b, c].every(object) && lost(a, b, c, true)) return true;
  }
  return false;
}

export const guard = arm => (messages, path, current, proposed) => {
  if (arm === 'stock' || !/^[\w.-]+\.json$/.test(path)) return false;
  const old = earlier(messages, path);
  if (!old || current === old || current === proposed || current.length > 8192 || proposed.length > 8192) return false;
  if (arm === 'changed') return true;
  if (arm === 'lines') {
    const prior = new Set(old.split(/\r?\n/).map(s => s.trim()).filter(Boolean));
    for (const line of current.split(/\r?\n/)) prior.delete(line.trim());
    return proposed.split(/\r?\n/).some(line => prior.has(line.trim()));
  }
  let data;
  try { data = [old, current, proposed].map(s => JSON.parse(s)); } catch { return false; }
  return data.every(object) && lost(...data, arm === 'nested');
};
