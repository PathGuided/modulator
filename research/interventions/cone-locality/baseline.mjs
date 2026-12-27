// Pin the trusted harness module from the tree study. The production
// collector now includes the fallback that the study compares to stock.
import { execFileSync } from 'node:child_process';
import { registerHooks } from 'node:module';

const revision = '75f4e6993913d646b95b7c9f59b4268ddbfafc63';
export const original = execFileSync('git', ['cat-file', 'blob', revision + ':src/harness/second-look.mjs'],
  { cwd: import.meta.dirname, encoding: 'utf8' });
const target = new URL('../../../src/harness/second-look.mjs', import.meta.url);
export async function loadVariant(tag, source) {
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
  formatSecondLookMessage, parseSecondLookPicks } = await loadVariant('before-locality', original);
