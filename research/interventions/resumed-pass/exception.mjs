import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';

export const arms = ['stock','always','drift'];
let selected;
let attached = false;
export function checkHook() {
  assert.ok(attached,'The real detector must load through the experimental hook');
}
export function allow(command) {
  return selected?.command!==command || !selected.suppress;
}

// Route just the two same-revision exceptions through the experiment.
// No source changes on disk. Stock uses the unmodified comparison result.
export function install() {
  const file = new URL('../../../src/detectors/universal-build.mjs',import.meta.url);
  let source = readFileSync(file,'utf8');
  function replace(before,after) {
    assert.equal(source.split(before).length,2);
    source = source.replace(before,after);
  }
  replace('current.includes(passedRevision)','(current.includes(passedRevision) && allow(command))');
  replace('currentTestRevisions(event).includes(entry.passedRevision)',
    'currentTestRevisions(event).includes(entry.passedRevision) && allow(entry.command)');
  source = 'import {allow} from "'+import.meta.url+'";\n'+source;
  registerHooks({load(url,context,next) {
    if (url!==file.href) return next(url,context);
    attached = true;
    return {format:'module',shortCircuit:true,source};
  }});
}

function latest(messages) {
  const calls = new Map(), reads = new Map();
  let test;
  for (const message of messages) {
    if (message.role==='assistant') {
      for (const block of message.content) if (block.type==='toolCall') calls.set(block.id,block);
    }
    if (message.role!=='toolResult') continue;
    const call = calls.get(message.toolCallId);
    const args = call?.arguments;
    const content = message.content[0]?.text;
    if (call?.name==='read' && !message.isError && args.offset==null && args.limit==null &&
        /^[a-zA-Z0-9_-]+\.json$/.test(args.path) && typeof content==='string' &&
        Buffer.byteLength(content)<=4096) reads.set(args.path,content);
    if (call?.name==='bash' && /^node --test [a-zA-Z0-9_-]+\.test\.mjs$/.test(args.command)) {
      test = {command:args.command,passed:!message.isError,reads:new Map(reads)};
    }
  }
  return test;
}

// Serial, scripted trials only. Production would scope this to one session
// and check identity, and retain the verified read digest rather than text.
export function select(arm,prior=[],messages=[]) {
  selected = undefined;
  const first = latest(prior);
  const last = latest(messages.slice(prior.length));
  if (!first?.passed || last?.passed!==false || first.command!==last.command) return false;
  const differs = [...first.reads].some(([k,v])=>last.reads.has(k) && last.reads.get(k)!==v);
  selected = {command:first.command,suppress:arm==='always' || (arm==='drift' && differs)};
  return differs;
}
