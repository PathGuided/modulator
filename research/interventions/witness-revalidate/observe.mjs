import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';


// A conservative bound on these small, trusted fixture trees only. Never follow links.
export function files(root) {
  const hash = createHash('sha256');
  let bytes = 0, entries = 0;
  function walk(dir) {
    for (const name of readdirSync(dir).sort()) {
      if (dir === root && name === '.git') continue;
      if (++entries > 1000) throw new Error('entry cap');
      const path = join(dir, name);
      const st = lstatSync(path);
      if (st.isDirectory()) walk(path);
      else {
        if (!st.isFile() || (bytes += st.size) > 1024 * 1024) throw new Error('unsupported');
        hash.update(JSON.stringify([path.slice(root.length), st.mode & 0o111, st.size]));
        hash.update(readFileSync(path));
      }
    }
  }
  try {
    walk(root);
    return hash.digest('hex');
  } catch {
    return null;
  }
}

// Observe the private copy immediately before injecting a probe.
let version;
export function capture(root) { version=files(root); }
const target=new URL('../../../src/adapters/pi/witness.mjs',import.meta.url).href;
const hook=registerHooks({load(url,ctx,next) {
  const result=next(url,ctx);
  if(url!==target) return result;
  const source=result.source.toString();
  const needle='if (probe.relDest) {';
  assert.equal(source.split(needle).length,2);
  return {...result,source:'import * as study from '+JSON.stringify(import.meta.url)+';\n'+
    source.replace(needle,'study.capture(copy.path); '+needle)};
}});
let replayWitnesses;

export async function probe(root,p) {
  if(!replayWitnesses) {
    ({replayWitnesses}=await import(target));
    hook.deregister();
  }
  version=null;
  const result=await replayWitnesses({witnesses:[p]},{root});
  assert(version&&!result.skipped&&!result.invalid);
  const [failure]=result.witnesses;
  if(failure) {
    assert.equal(failure.run.status,'failed');
    assert.doesNotMatch(failure.run.output,/auth failed/i);
  }
  return {version,pass:!failure};
}
