// The shipped checker began confirming syntax warnings after this trial.
// Restore just the observed gate before importing the frozen host.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';

const root = new URL('../../../', import.meta.url);
const file = 'src/adapters/pi/rothermel-verify.mjs';
const url = new URL(file, root).href;
const source = execFileSync('git', ['show', '7d227f19627094030b3fa497768a249b8d9ee5ef:' + file],
  { cwd: root, encoding: 'utf8' });
assert.equal(createHash('sha256').update(source).digest('hex'),
  'e38539cb8f5d60a65ce0b034e91e10b8c6a5315d7a81aebbaa0141f1771bcc83');
const hook = registerHooks({
  load(specifier, context, next) {
    if (specifier !== url) return next(specifier, context);
    return { source, format: 'module', shortCircuit: true };
  },
});
try {
  await import(url);
} finally {
  hook.deregister();
}
