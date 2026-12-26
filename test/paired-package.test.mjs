import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PAIRED_VERDICTS } from '../src/eval/index.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

// node --test --test-name-pattern='without the comparison package' test/paired-package.test.mjs
test('without the comparison package, the CLI works and a comparison says how to install it', t => {
  const checkout = mkdtempSync(join(tmpdir(), 'modulator-plain-clone-'));
  t.after(() => rmSync(checkout, { recursive: true, force: true }));
  for (const name of ['src', 'packs', 'schema', 'profiles', 'package.json']) {
    cpSync(join(ROOT, name), join(checkout, name), { recursive: true });
  }
  const run = (...args) => spawnSync(process.execPath, args, { cwd: checkout, encoding: 'utf8' });

  const cli = run('src/cli/modulator.mjs', 'detectors');
  assert.equal(cli.status, 0, cli.stderr);

  const compare = run('--input-type=module', '-e', "import { analyzePairedRuns } from './src/eval/index.mjs'; analyzePairedRuns({ runs: [] });");
  assert.equal(compare.status, 1);
  assert.match(compare.stderr, /npm install --omit=peer --prefix/);
});

// node --test --test-name-pattern='verdict names' test/paired-package.test.mjs
test('the verdict names match the comparison package', async () => {
  const agentEval = await import('@pathguided/agent-eval/eval');
  assert.deepEqual(PAIRED_VERDICTS, agentEval.PAIRED_VERDICTS);
});
