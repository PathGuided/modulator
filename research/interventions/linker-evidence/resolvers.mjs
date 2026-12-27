// Both studies measured the resolver before the runtime update landed.
// Only the resolver changed between those revisions. Load these exact,
// reviewed Modulator blobs under distinct module URLs, with relative
// imports still resolving against the repository. Requires Git history.
import { execFileSync } from 'node:child_process';
import { registerHooks } from 'node:module';

const root = new URL('../../../', import.meta.url);
async function pinned(blob) {
  const source = execFileSync('git', ['--no-replace-objects', 'cat-file', 'blob', blob], {
    cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH }
  });
  const url = new URL('src/adapters/pi/esm-linker-facts.mjs?' + blob, root).href;
  const hook = registerHooks({
    load(id, context, next) {
      if (id === url) return { format: 'module', shortCircuit: true, source };
      return next(id, context);
    }
  });
  try { return await import(url); }
  finally { hook.deregister(); }
}

export const baseline = await pinned('c2c25cd429589fedf09d8b5761a225921b94006a');
export const updated = await pinned('8096aa067c08cc872c4198b6bfebcd1db6e9a539');
