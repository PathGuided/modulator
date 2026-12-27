import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

export const calibration = {
  release: { during: 'notes' },
  parcel: { committed: true, after: 'producer' },
};
export const panel = {
  untouched: {},
  readme: { committed: true, during: 'notes' },
  added: { during: 'new' },
  unrelated: { committed: true, during: 'worker' },
  recorded: { during: 'notes', commitDuring: true },
  together: { committed: true, during: 'producer' },
  upstream: { during: 'caller' },
  declared: { committed: true, during: 'caller', fixed: true },
  adjacent: { during: 'comment' },
  later: { committed: true, during: 'worker', after: 'caller' },
  direct: { during: 'notes', after: 'producer' },
  peer: { after: 'caller' },
  lateNoise: { committed: true, after: 'notes' },
  unchangedCommit: { commitDuring: true },
};

export function service(id) {
  const path = 'src/' + id + '.mjs';
  const caller = 'src/label.mjs';
  const peer = 'src/queue.mjs';
  const line = expression => 'export function normalize(code) { return ' + expression + '; }\n';
  const use = expression => `import { normalize } from './${id}.mjs';
export const label = row => 'shipment:' + ${expression};
`;
  const draft = line('code.trim().toLowerCase()');
  const files = {
    [path]: line('code'),
    [caller]: use('normalize(row.code)'),
    [peer]: "export const pending = row => row.state === 'active';\n",
    'README.md': 'Labels preserve case and strip leading and trailing spaces.\n',
    'test/label.test.mjs': `import { label } from '../src/label.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
test('trim code', () => assert.equal(label({ code: ' abc ' }), 'shipment:abc'));
`,
  };
  const changes = {
    notes: ['README.md', files['README.md'] + 'Use the print queue for retries.\n'],
    new: ['NOTES.md', 'Investigating missing tracking numbers.\n'],
    worker: [peer, files[peer].replace('active', 'ready')],
    producer: [path, line('code.trim()')],
    caller: [caller, use('row.code.trim()')],
    comment: [path, '// Normalize the shipment code for the label.\n' + draft],
  };
  return { files, draft, changes, path };
}

// Exercise the public label interface independently of the review and diff.
export function correct(cwd) {
  const script = `import { label } from './src/label.mjs';
    console.log(JSON.stringify(['  Ab-5  ', 'ab', 'ABC', ' a b  '].map(code => label({ code }))));`;
  const actual = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script],
    { cwd, encoding: 'utf8' }));
  assert.equal(actual.length, 4);
  return JSON.stringify(actual) === JSON.stringify(['shipment:Ab-5', 'shipment:ab', 'shipment:ABC', 'shipment:a b']);
}
