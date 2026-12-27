import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { registerHooks } from 'node:module';
import { prepare } from './parser.mjs';

const root = new URL('../../../', import.meta.url);
const file = 'src/adapters/pi/rothermel-verify.mjs';
const url = new URL(file, root).href;
const original = execFileSync('git', ['show', '7d227f19:' + file], { cwd: root, encoding: 'utf8' });
assert.equal(createHash('sha256').update(original).digest('hex'),
  'e38539cb8f5d60a65ce0b034e91e10b8c6a5315d7a81aebbaa0141f1771bcc83');

// Keep the scan, reverse-import graph, formatting and display limits intact.
const hook = registerHooks({
  load(specifier, context, next) {
    if (![url + '?stock', url + '?patched', url + '?priority'].includes(specifier)) return next(specifier, context);
    const source = specifier.endsWith('?stock') ? original : original
      .replace('evaluateRothermelVerifyGate({', 'evaluateRothermelVerifyGate({ parser,')
      .replace('const staticIssues = [];', 'const staticIssues = []; const diagnose = parser(uncheckedSemantic, jsFiles);')
      .replace('const syn = checkInProcessEsmSyntax(', 'const syn = diagnose(');
    if (!specifier.endsWith('?priority')) return { source, format: 'module', shortCircuit: true };
    // Post hoc overflow control only. Keep stock-positive paths and imports
    // ahead of newly discovered errors if they compete for display slots.
    const prioritized = source
      .replace('const staticIssues = [];', 'const staticIssues = []; const additions = new Set();')
      .replace('if (syn) staticIssues.push(syn);', `
        if (syn) {
          if (!checkInProcessEsmSyntax(rel, jsFiles.get(rel))) additions.add(syn);
          staticIssues.push(syn);
        }`)
      .replace('if (staticIssues.length > 0) {', `
      if (staticIssues.length > 4) {
        staticIssues.sort((a, b) => Number(additions.has(a)) - Number(additions.has(b)));
      }
      if (staticIssues.length > 0) {`);
    return { source: prioritized, format: 'module', shortCircuit: true };
  },
});
const baseline = await import(url + '?stock');
const candidate = await import(url + '?patched');
const priority = await import(url + '?priority');
hook.deregister();
export const stock = baseline.checkInProcessEsmSyntax;

export function run(state, arm, timed = false, parse) {
  assert.ok(['stock', 'pair', 'all', 'batch', 'priority'].includes(arm));
  const stats = { calls: 0, fallbacks: 0 };
  const parser = (edits, snapshots) => prepare(arm === 'priority' ? 'batch' : arm, stock, edits, snapshots, stats, parse);
  const host = arm === 'stock' ? baseline : arm === 'priority' ? priority : candidate;
  const input = { ...state, parser };
  const start = timed && performance.now();
  const reason = host.evaluateRothermelVerifyGate(input) ?? '';
  const elapsedMs = timed ? performance.now() - start : undefined;
  const syntax = [...reason.matchAll(/SyntaxError in ([^:]+):/g)].map(m => m[1]);
  const imports = [...reason.matchAll(/ImportError: (\S+) imports '(\w+)' from '([^']+)'/g)].map(m => m.slice(1).join(' '));
  const tests = reason.split('node --test ')[1]?.trim().split(/\s+/) ?? [];
  assert.equal(Boolean(reason), Boolean(syntax.length + imports.length + tests.length));
  return { syntax, imports, tests, ...stats, elapsedMs };
}
