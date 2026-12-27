import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';

const root = new URL('../../../',import.meta.url);
const dir = new URL('src/harness/',root);
const helper = new URL('./binding.mjs',import.meta.url).href;
function source(name,hash) {
  const text=execFileSync('git',['show','319e1c0d73b565c9eee6f762a35b18bf7060c58c:src/harness/'+name+'.mjs'],
    {cwd:root,encoding:'utf8'});
  assert.equal(createHash('sha256').update(text).digest('hex'),hash);
  return text;
}
function edit(text,from,to) {
  assert.equal(text.split(from).length,2);
  return text.replace(from,to);
}
// Pass a synthetic environment to this Bash call only. All arms, including
// stock, keep the original command on the observation and reminder path.
let loop=source('session','63df83692acea2e745ae113cc2e52658455c60418b4c395fcb19532553404e1d');
let shell=source('bash','2a8ecedf238755c8e6aaf2b0733bb8ccdda2e8d812613bed77bf1d76f8bd3958');
loop=edit(loop,"from './bash.mjs'","from './bash.mjs?binding'");
loop=edit(loop,'function runSession({',"function runSession({ arm='stock', fixture=process.env,");
loop=edit(loop,'systemPrompt({ role, cwd, transcriptPath, startText, fileTools, protocol });',
  'systemPrompt({ role, cwd, transcriptPath: advertised(arm,fixture,transcriptPath), startText, fileTools, protocol });');
loop=edit(loop,'await runBash({ command: input.command,','await runBash({ arm, fixture, transcriptPath, command: input.command,');
loop=edit(loop,"return reject('Not run. Call bash with a non-empty \"command\" string.');",
  "return reject('Outside the fixture command list. Use only node shorten.cjs with the transcript argument as described, node test.mjs, git diff HEAD, git diff --check, git status --short or ls. Use file tools for project files.');");
shell=edit(shell,'function runBash({ command,','function runBash({ arm, fixture, transcriptPath, command,');
shell=edit(shell,"const child = spawn('bash', ['-c', command],",
  "const x=bind(arm,shellEnv(fixture),transcriptPath,command); const child = spawn('bash', ['-c', x.command],");
shell=edit(shell,'env: shellEnv(),','env: x.env,');
const modules=new Map([
  [dir.href+'session.mjs?binding',"import {advertised} from '"+helper+"';\n"+loop],
  [dir.href+'bash.mjs?binding',"import {bind} from '"+helper+"';\n"+shell],
]);
const hook=registerHooks({load(url,ctx,next) {
  if (!modules.has(url)) return next(url,ctx);
  return {format:'module',source:modules.get(url),shortCircuit:true};
}});
let run;
try { run=(await import(dir.href+'session.mjs?binding')).runSession; }
finally { hook.deregister(); }
export {run};
