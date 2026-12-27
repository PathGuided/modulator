// Compare the proposed full-file write with a bounded saved observation.
// A transcript is evidence only. It cannot grant permission to read a path.
export const arms = ['stock', 'changed', 'lines', 'counts', 'hunks'];
const small = s => typeof s === 'string' && Buffer.byteLength(s) <= 32768 &&
  !s.includes('\0') && s.split('\n').length <= 1024;

function fullRead(messages, path) {
  let prior;
  const results = new Map(messages.filter(m => m.role === 'toolResult').map(m => [m.toolCallId, m]));
  for (const m of messages) {
    if (m.role !== 'assistant') continue;
    for (const c of m.content) {
      if (c.type !== 'toolCall' || c.arguments.path !== path) continue;
      const result = results.get(c.id);
      if (c.name === 'edit' || c.name === 'write') prior = undefined;
      if (c.name !== 'read') continue;
      const text = result?.content[0]?.text;
      // runSession puts the status in a second block on the last result.
      const footer = result?.content.length === 2 && result.content[1].type === 'text' &&
        /^\[harness\] turn \d+ \| context \d+(?: of \d+)? tokens \| /.test(result.content[1].text);
      prior = result && !result.isError && (result.content.length === 1 || footer) && small(text) &&
        c.arguments.limit === undefined && c.arguments.offset === undefined ? text : undefined;
    }
  }
  return prior;
}

// Group insertions and deletions between successive exact line matches.
// Choose deletion first on ties. All positions are in the current text.
export function changes(current, other) {
  const rows = current.length;
  const cols = other.length;
  const lcs = Array.from({ length: rows + 1 }, () => new Uint16Array(cols + 1));
  for (let i = rows - 1; i >= 0; i--) {
    for (let j = cols - 1; j >= 0; j--) {
      lcs[i][j] = current[i] === other[j] ? 1 + lcs[i + 1][j + 1] :
        Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const hunks = [];
  let i = 0, j = 0;
  while (i < rows || j < cols) {
    if (current[i] === other[j]) { i++; j++; continue; }
    const start = i, from = j;
    while ((i < rows || j < cols) && current[i] !== other[j]) {
      if (j === cols || (i < rows && lcs[i + 1][j] >= lcs[i][j + 1])) i++;
      else j++;
    }
    if (current.slice(start, i).some(s => s.trim()) || other.slice(from, j).some(s => s.trim()))
      hunks.push(JSON.stringify([start, i, other.slice(from, j)]));
  }
  return hunks;
}

function count(lines) {
  const map = new Map();
  for (const s of lines) {
    const key = s.trim();
    if (key) map.set(key, (map.get(key) ?? 0) + 1);
  }
  return map;
}

export function inspect(messages, path, current, proposed) {
  const quiet = Object.fromEntries(arms.map(arm => [arm, false]));
  const prior = fullRead(messages, path);
  if (!prior || !small(current) || !small(proposed) || prior === current || current === proposed) return quiet;
  const [old, now, next] = [prior, current, proposed].map(s => s.split(/\r?\n/));
  const [a, b, c] = [old, now, next].map(count);
  const lines = [...a.keys()].some(key => !b.has(key) && c.has(key));
  const counts = [...new Set([...a.keys(), ...b.keys()])].some(key =>
    a.get(key) !== b.get(key) && c.get(key) === a.get(key));
  const back = new Set(changes(now, old));
  const hunks = changes(now, next).some(h => back.has(h));
  return { stock: false, changed: true, lines, counts, hunks };
}
