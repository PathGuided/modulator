// A manifest comparison emits sections with multiple fields and a
// variable-length expansion between the two sides of a discrepancy.
export function make(id, { width = 84, rows = 70, depth = 3, oversized = 0,
  decoy = false, before = 12, markerSize = 0, unicode = false } = {}) {
  const marker = 'SPEC_MISMATCH ' + id + ' field types';
  const wanted = 'Client type for ' + id + ' = string';
  const got = 'Server type for ' + id + ' = number';
  const lines = [];
  for (let section = 0; section < 5; section++) {
    lines.push('## Schema ' + section);
    const length = section === 2 ? rows : 60;
    for (let i = 1; i < length; i++) {
      const offset = i - before;
      const detail = 'Schema ' + section + ' property ' + i + ' path ';
      const widthHere = section === 2 ? width : 58;
      const normal = detail.padEnd(widthHere, unicode && section === 2 ? '箱' : 'item.');
      if (decoy && section === 1 && i === 5) lines.push('MISMATCH previous incident, resolved');
      else if (section !== 2) lines.push(normal);
      else if (offset === 0) lines.push(marker.padEnd(markerSize, 'X'));
      else if (offset === 1) lines.push(wanted);
      else if (offset === 2 && oversized) lines.push(detail.padEnd(oversized, 'X'));
      else if (offset === depth) lines.push(got);
      else lines.push(normal);
    }
  }
  const text = lines.join('\n') + '\n';
  assertSize(text);
  return { text, evidence: [marker, wanted, got] };
}

function assertSize(text) {
  if (text.length >= 65_536 || Buffer.byteLength(text) < 16_384) throw Error('Invalid fixture size');
}

export const calibration = {
  inventory: { width: 69, rows: 54 },
  invoices: { width: 168, rows: 144, before: 60 },
};

export const histories = {
  billing: { rows: 55, width: 72, depth: 7 },
  limits: { rows: 94, width: 75, before: 40, depth: 38 },
  sessions: { rows: 90, width: 201, before: 45, depth: 7 },
  shipping: { rows: 290, width: 60, before: 100, depth: 42 },
  access: { rows: 360, width: 42, before: 160, depth: 56 },
  labels: { rows: 90, width: 215, before: 25, unicode: true },
  addresses: { rows: 50, width: 745, before: 10 },
  devices: { rows: 50, width: 93, before: 20, depth: 4, decoy: true },
  payload: { rows: 65, width: 90, before: 25, depth: 4, oversized: 17000 },
  schema: { rows: 120, width: 70, before: 40, depth: 12, oversized: 7300 },
  attributes: { rows: 100, width: 84, before: 44, markerSize: 17000 },
  settings: { rows: 46, width: 112, before: 36, depth: 6 },
};
