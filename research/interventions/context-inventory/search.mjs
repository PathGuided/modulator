import { estimateTokens } from '../../../src/harness/compaction.mjs';

const numbered = /^(?:[\w./-]+[:-])?\d+[:-]/;
const gap = '[Earlier search rows removed]';
function shorten(text) {
  const lines = text.split('\n'), keep = [];
  let first = 0;
  for (let i = 0; i <= lines.length; i++) {
    if (i < lines.length && numbered.test(lines[i])) continue;
    if (i - first >= 8) keep.push(lines[first], gap, lines[i - 1]);
    else keep.push(...lines.slice(first, i));
    if (i < lines.length) keep.push(lines[i]);
    first = i + 1;
  }
  return keep.join('\n');
}

export function trimSearch(messages, arm) {
  const searches = new Set();
  const boundary = messages.map((m, i) => m.role === 'assistant' ? i : null).filter(i => i !== null).at(-6);
  if (boundary === undefined) return null;
  let removed = 0;
  const changed = messages.map((m, i) => {
    if (i >= boundary || !Array.isArray(m.content)) return m;
    if (m.role === 'assistant') {
      for (const b of m.content) if (b.type === 'toolCall' && b.name === 'bash' &&
          /^\s*(?:grep|rg)\s/.test(b.arguments?.command)) searches.add(b.id);
    }
    if (m.role !== 'toolResult' || m.isError || !searches.has(m.toolCallId) ||
        m.content.length !== 1 || m.content[0].type !== 'text') return m;
    const original = m.content[0].text;
    if (original.length <= 1500 || original.includes(gap)) return m;
    const text = arm === 'whole' ? gap : shorten(original);
    if (text.length >= original.length) return m;
    const result = { ...m, content: [{ ...m.content[0], text }] };
    removed += estimateTokens([m]) - estimateTokens([result]);
    return result;
  });
  return removed >= 32000 ? { messages: changed, removed } : null;
}
