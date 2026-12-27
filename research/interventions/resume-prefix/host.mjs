import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';

const root = new URL('../../../',import.meta.url);
const folder = new URL('src/harness/',root).href;
function source(name, hash) {
  const text = execFileSync('git',['show','70e8804a2f03ae853df75552099f6fe6d470022d:src/harness/'+name+'.mjs'],{cwd:root,encoding:'utf8'});
  assert.equal(createHash('sha256').update(text).digest('hex'),hash);
  return text;
}
const session = source('session','63df83692acea2e745ae113cc2e52658455c60418b4c395fcb19532553404e1d');
const bash = source('bash','2a8ecedf238755c8e6aaf2b0733bb8ccdda2e8d812613bed77bf1d76f8bd3958');
export const variable = 'MODULATOR_TRANSCRIPT';
export const handle = '"$' + variable + '"';
export const hosts = {};
for (const arm of ['stock','exported','local']) {
  const suffix = '?' + arm;
  let loop = session.replace("from './bash.mjs'", "from './bash.mjs" + suffix + "'");
  let tool = bash;
  if (arm !== 'stock') {
    loop = loop.replace('stored in ${transcriptPath} and', 'stored in ' + handle + ' and')
      .replace('await runBash({ command: input.command,', 'await runBash({ transcriptPath, command: input.command,');
    tool = tool.replace('function runBash({ command,','function runBash({ transcriptPath, command,')
      .replace('env: shellEnv(),', 'env: { ...shellEnv(), MODULATOR_TRANSCRIPT: transcriptPath },');
    if (arm === 'local') tool = tool.replace("['-c', command]", "['-c', 'export -n MODULATOR_TRANSCRIPT\\n' + command]");
  }
  const modules = new Map([[folder+'session.mjs'+suffix,loop],[folder+'bash.mjs'+suffix,tool]]);
  const hook = registerHooks({load(url,ctx,next) {
    if (!modules.has(url)) return next(url,ctx);
    return {format:'module',source:modules.get(url),shortCircuit:true};
  }});
  try { hosts[arm] = (await import(folder+'session.mjs'+suffix)).runSession; }
  finally { hook.deregister(); }
}
