// Keep the baseline fixed even when new selection rules ship.
import { execFileSync } from 'node:child_process';
import { registerHooks } from 'node:module';

const revision = 'a86d10b120d7dae9413eae64182424969015dead';
export const original = execFileSync('git', ['cat-file', 'blob', revision + ':src/harness/second-look.mjs'],
  { cwd: import.meta.dirname, encoding: 'utf8' });
const target = new URL('../../../src/harness/second-look.mjs', import.meta.url);
export async function load(tag, source) {
  const url = target.href + '?' + tag;
  const hook = registerHooks({
    load(id, context, next) {
      if (id !== url) return next(id, context);
      return { format: 'module', shortCircuit: true, source };
    },
  });
  try { return await import(url); }
  finally { hook.deregister(); }
}
export const { extractInterfaceCone, buildSecondLookPrompt, changeSnapshot,
  formatSecondLookMessage, parseSecondLookPicks } = await load('call-first-base', original);
