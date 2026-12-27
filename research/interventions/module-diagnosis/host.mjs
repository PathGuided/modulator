import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import { execFileSync, spawnSync } from 'node:child_process';

const root = new URL('../../../', import.meta.url);
const file = 'src/adapters/pi/rothermel-verify.mjs';
const url = new URL(file, root).href;
const original = execFileSync('git', ['show', 'c6fb1bae4964b5ffddaf6f17ef9b70dbe7722b8e:' + file], {
  cwd: root, encoding: 'utf8',
});
assert.equal(createHash('sha256').update(original).digest('hex'),
  'e38539cb8f5d60a65ce0b034e91e10b8c6a5315d7a81aebbaa0141f1771bcc83');

// Inject only at the existing syntax call. Keep the host's observation,
// named-import check, test graph and reason formatting for every arm.
const hook = registerHooks({
  load(specifier, context, next) {
    if (specifier !== url + '?probe') return next(specifier, context);
    const source = original.replace('evaluateRothermelVerifyGate({', 'evaluateRothermelVerifyGate({ diagnose,')
      .replace('const syn = checkInProcessEsmSyntax(', 'const syn = diagnose(');
    assert(source.includes('diagnose(rel, jsFiles.get(rel))'));
    return { source, format: 'module', shortCircuit: true };
  },
});
const { checkInProcessEsmSyntax: stock, evaluateRothermelVerifyGate: gate } = await import(url + '?probe');
hook.deregister();

function parse(source) {
  return spawnSync(process.execPath, ['--input-type=module', '--check'], {
    input: source, encoding: 'utf8', env: {}, maxBuffer: 256 * 1024,
  });
}

export function detector(arm, check = parse) {
  let calls = 0;
  let failures = 0;
  function retain(issue) { failures++; return issue; }
  function diagnose(file, text) {
    const original = stock(file, text);
    if (!file.endsWith('.mjs') || arm === 'stock') return original;
    if (arm === 'mute') return null;
    if ((arm === 'confirm' && !original) || calls >= 2) return original;
    calls++;
    const result = check(text);
    if (result.error || result.signal) return retain(original);
    if (result.status === 0) return null;
    if (result.status !== 1 || !/^SyntaxError:/m.test(result.stderr)) return retain(original);
    // Don't echo source or identifiers from stderr.
    return 'SyntaxError in ' + file + ': Node rejected module syntax';
  }
  return { diagnose, count: () => calls, failures: () => failures };
}

export function measure(state, arm) {
  const { diagnose, count, failures } = detector(arm);
  const start = performance.now();
  const message = gate({ ...state, diagnose }) ?? '';
  const elapsedMs = performance.now() - start;
  assert.equal(failures(), 0);
  const syntax = [...message.matchAll(/SyntaxError in ([^:]+):/g)].map(m => m[1]);
  const imports = [...message.matchAll(/ImportError: (\S+) imports '(\w+)' from '([^']+)'/g)]
    .map(m => m.slice(1).join(' '));
  const tests = message.split('node --test ')[1]?.trim().split(/\s+/) ?? [];
  assert.equal(Boolean(message), Boolean(syntax.length + imports.length + tests.length));
  return { syntax, imports, tests, calls: count(), elapsedMs };
}
