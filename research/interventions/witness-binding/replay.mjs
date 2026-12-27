import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { tmpdir } from 'node:os';
import { replayWitnesses } from '../../../src/adapters/pi/witness.mjs';
import { compare } from './cone.mjs';

export function grade(actual, expected) {
  return actual.length === expected.length && actual.every((point, i) => point === expected[i]) ? 'P' : 'F';
}

function observed(directory, files) {
  const hits = [];
  const reports = readdirSync(directory).filter(name => name.endsWith('.json'));
  assert.equal(reports.length, 1);
  const { result } = JSON.parse(readFileSync(join(directory, reports[0])));
  for (const script of result) {
    const rel = Object.keys(files).sort((a, b) => b.length - a.length).find(name => script.url.endsWith('/' + name));
    if (!rel) continue;
    const source = files[rel];
    for (const { functionName, ranges } of script.functions) {
      if (!functionName || !ranges[0].count) continue;
      const line = source.slice(0, ranges[0].startOffset).split('\n').length;
      if (source.split('\n')[line - 1].startsWith('export function ' + functionName + '(')) hits.push(rel + ':' + line);
    }
  }
  assert(hits.length > 0);
  return [...new Set(hits)].sort();
}

export async function replay({ id, folder, imports, body, barrel, call = 'quote(25)', extras = {} }) {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'witness-binding-')));
  const root = join(scratch, 'repo');
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  const base = folder ? 'packages/' + folder + '/' : '';
  const relDest = base + 'test/assert-fee.mjs';
  const spec = posix.relative(posix.dirname(relDest), base + 'src/index.mjs');
  const files = {
    'src/index.mjs': 'export function quote(x) { return x - 1; }\n',
    [base + 'src/index.mjs']: barrel ?? "export { quote } from './service.mjs';\n",
    [base + 'src/service.mjs']: imports + '\n' + body + '\n',
    [base + 'src/prices.mjs']: 'export function price(x) { return x + 1; }\n',
    [base + 'src/legacy.mjs']: 'export function price(x) { return x - 2; }\n',
    ...Object.fromEntries(Object.entries(extras).map(([name, code]) => [base + 'src/' + name, code])),
  };
  const code = `import assert from 'node:assert/strict';
import { quote } from '${spec}';
assert.equal(${call}, 25);
`;
  assert(/^(?:packages\/[a-z]+\/)?test\/assert-fee\.mjs$/.test(relDest));
  const probe = { code, path: join(scratch, 'frozen', 'saved.mjs'), relDest, runCmd: 'node ' + relDest,
    quote: 'A tax-free item has no surcharge.', summary: id };
  const directory = join(scratch, 'coverage');
  try {
    mkdirSync(dirname(probe.path));
    mkdirSync(directory);
    for (const [name, source] of Object.entries(files)) {
      mkdirSync(dirname(join(root, name)), { recursive: true });
      writeFileSync(join(root, name), source);
    }
    git('init', '-q', '-b', 'main');
    git('add', '.');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'Initial service');
    const found = await replayWitnesses({ witnesses: [probe] }, {
      root, env: { PATH: process.env.PATH, HOME: scratch, NODE_V8_COVERAGE: directory },
    });
    assert(!found.skipped && found.witnesses.length === 1, found.skipped ?? id);
    const failure = found.witnesses[0].run;
    assert.equal(failure.status, 'failed');
    assert.match(failure.output, /ERR_ASSERTION/);
    const observations = compare({ ...found, model: 'offline' }, root);
    const expected = observed(directory, files);
    assert.equal(git('status', '--porcelain').length, 0);
    return { observations, expected };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
