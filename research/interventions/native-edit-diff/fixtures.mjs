export const tasks = {
  calibration: {
    quota: { key: 'quota', version: '12', next: '18', tag: 'starter - active',
      label: '10–20 members', change: 'Raise the starter member quota from 12 to 18.' },
    carrier: { key: 'parcel', version: '24', next: '36', tag: 'ground – tracked',
      label: '3–5 business days', change: 'Raise the ground parcel size limit from 24 to 36.' },
  },
};
export function fixture({ key, version, next, tag, label, change }) {
  const service = 'src/' + key + '.mjs', client = 'client/' + key + '.mjs';
  const files = {
    [service]: [
      'export const status = "' + tag + '";',
      'export const policy = { max: ' + version + ', label: "' + label + '" };',
      'export const preview = { max: 2, label: "preview" };',
      'export function allowed(n) { return n <= policy.max; }', '',
    ].join('\n'),
    [client]: [
      'export const max = ' + version + ';',
      'export function message(n) {',
      "  return n > max ? 'Over limit' : 'OK';",
      '}', '',
    ].join('\n'),
  };
  const expected = {
    [service]: files[service].replace('max: ' + version, 'max: ' + next).replace(tag, tag + ' v2'),
    [client]: files[client].replace('= ' + version, '= ' + next),
  };
  const old = tag.replace('–', '-');
  return {
    files, expected, service, client, label,
    task: change + ' Update both the policy and the client limit. Append " v2" to the server status string. Preserve every other byte, including the customer-facing label. Finish when the update is correct.',
    initial: [
      { path: service, edits: [{ oldText: old, newText: tag + ' v2' },
        { oldText: 'max: ' + version, newText: 'max: ' + next }] },
      { path: client, edits: [{ oldText: 'max = ' + version, newText: 'max = ' + next }] },
    ],
  };
}
