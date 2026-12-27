// Standalone check over a client tree and a service tree of JSONL schema
// snapshots. No fixture labels or mutation locations enter this process.
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';

const [format, context] = process.argv.slice(2);
const lines = path => readFileSync(path, 'utf8').trimEnd().split('\n');
for (const file of readdirSync('client').sort()) {
  const client = 'client/' + file, service = 'service/' + file;
  const expected = lines(client), actual = lines(service);
  console.log('## Checking', file);
  if (expected.length !== actual.length) throw Error('Mismatched route count');
  if (format === 'diff' && expected.some((s, i) => s !== actual[i])) {
    const diff = spawnSync('git', ['diff', '--no-index', '--no-color', '--no-ext-diff',
      '--abbrev=7', '-U' + context, client, service], { encoding: 'utf8' });
    if (diff.status !== 1 || diff.stderr) throw Error('Unexpected diff result');
    process.stdout.write(diff.stdout);
    process.exitCode = 1;
    continue;
  }
  for (let i = 0; i < expected.length; i++) {
    const mismatch = expected[i] !== actual[i];
    if (mismatch) {
      console.log('CONTRACT_MISMATCH', file, 'line', i + 1);
      process.exitCode = 1;
    }
    if (format === 'pairs' || mismatch) {
      console.log('Expected:', expected[i]);
      console.log('Actual:', actual[i]);
    } else console.log('OK', expected[i]);
  }
}
