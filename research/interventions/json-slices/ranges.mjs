// Restrict this prototype to complete, two-space-indented JSON. Locate
// members one level below the top-level sections, without reading a query.
const identifier = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
function records(text) {
  let parsed;
  try { parsed = JSON.parse(text); } catch { return []; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
  const lines = text.split(/\r?\n/);
  const labels = [];
  for (let i = 0; i < lines.length; i++) {
    const key = lines[i].match(/^    "([^"]+)": \{$/)?.[1] ??
      (lines[i] === '    {' ? lines[i + 1]?.match(/^      "(?:id|name)": "([^"]+)",?$/)?.[1] : null);
    if (!key || !identifier.test(key)) continue;
    labels.push({ key, offset: i + 1 });
  }
  const seen = new Set();
  const duplicates = new Set();
  for (const { key } of labels) {
    if (seen.has(key)) duplicates.add(key);
    seen.add(key);
  }
  return labels.filter(row => !duplicates.has(row.key));
}

export function appendIndex(text, body, arm) {
  if (arm === 'whole') return body;
  const rows = records(text);
  if (!rows.length) return body;
  const lines = text.split(/\r?\n/);
  let index = '\n[JSON records | offset limit key]';
  for (const [n, { key, offset }] of rows.entries()) {
    let limit;
    if (arm === 'fixed' || arm === 'wide') limit = arm === 'fixed' ? 32 : 64;
    else if (arm === 'next') limit = (rows[n + 1]?.offset ?? lines.length + 1) - offset;
    else {
      let end = offset;
      while (end < lines.length && !/^    \},?$/.test(lines[end])) {
        if (/^ {0,4}\S/.test(lines[end])) return body;
        end++;
      }
      if (end >= lines.length) return body;
      limit = end + 2 - offset;
    }
    index += '\n' + offset + ' ' + limit + ' ' + key;
  }
  // No trimming of names or eviction of a prior flag. Skip a crowded table.
  return Buffer.byteLength(body + index) <= 4096 ? body + index : body;
}

// The reader sees only the proposed pointer. Missing or ambiguous labels
// leave the default request for the full stored artifact unchanged.
export function lookup(pointer, key) {
  const block = pointer.split('\n[JSON records | offset limit key]\n');
  if (block.length !== 2) return {};
  const hits = block[1].split('\n').map(line => line.split(' ')).filter(parts => parts[2] === key);
  if (hits.length !== 1) return {};
  const [offset, limit] = hits[0].map(Number);
  return { offset, limit };
}
