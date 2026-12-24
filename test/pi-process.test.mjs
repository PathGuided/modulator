import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { spawnPi } from '../src/adapters/pi/pi-process.mjs';

// node --test test/pi-process.test.mjs
test('Windows Pi launch preserves multiline arguments through an npm installation with spaces', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'pi prefix '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const options = { cwd: dir, env: { Path: '"' + dir + '"' }, stdio: ['ignore', 'pipe', 'inherit'] };
  const args = ['--model', 'provider/model', '-p', 'Read "my file" & report\n\nCheck a | b and 100%'];
  const shim = join(dir, 'pi.cmd');
  writeFileSync(shim, '@exit /b 1');
  assert.throws(() => spawnPi(shim, args, options, 'win32'), /Unsupported Pi batch wrapper/);

  const root = join(dir, 'node_modules', '@earendil-works', 'pi-coding-agent');
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'package.json'), JSON.stringify({
    name: '@earendil-works/pi-coding-agent', bin: { pi: 'cli.mjs' },
  }));
  writeFileSync(join(root, 'cli.mjs'), 'console.log(JSON.stringify(process.argv.slice(2)))');
  for (const bin of ['pi', shim]) {
    const child = spawnPi(bin, args, options, 'win32');
    let stdout = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    const [code] = await once(child, 'close');
    assert.equal(code, 0);
    assert.deepEqual(JSON.parse(stdout), args);
  }
});
