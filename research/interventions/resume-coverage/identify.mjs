import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { closeSync,constants,fstatSync,lstatSync,openSync,readFileSync,readSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const digest = value=>createHash('sha256').update(value).digest('hex');
const control = resolve(process.env.READ_LABEL);
assert.equal(digest(readFileSync(control)),'bba72d0c24741f9091be2d1ac182dbb9f9da3fe64b152e08fb40626e04ba65f7');
const {identify,overlay} = await import(pathToFileURL(control));
export const arms = ['original','nested','latest','plain','event','receipt'];
const cap = 8192;
const safe = text=>typeof text==='string' && text.length>0 && !/[\u0000\uFFFD]/u.test(text) && Buffer.byteLength(text)<=cap;
function clean(path) {
  if (typeof path!=='string' || path.length>140) return;
  const name = path.replace(/^\.\//,'');
  if (!/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*(?:\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*){0,3}$/.test(name)) return;
  return name;
}

// Only used on the experiment's private tree. Parent directory replacement
// races require a stronger implementation for use in a shared workspace.
function observe(root,name) {
  if (!name || !constants.O_NOFOLLOW) return;
  let fd;
  try {
    let here = root;
    for (const segment of name.split('/')) {
      here = join(here,segment);
      if (lstatSync(here).isSymbolicLink()) return;
    }
    if (!lstatSync(here).isFile()) return;
    fd = openSync(here,constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const before = fstatSync(fd);
    if (!before.isFile() || before.size>cap || before.nlink!==1) return;
    const buf = Buffer.alloc(cap+1);
    const n = readSync(fd,buf);
    const after = fstatSync(fd);
    if (n!==before.size || n!==after.size || before.ctimeMs!==after.ctimeMs) return;
    const text = buf.subarray(0,n).toString('utf8');
    if (safe(text)) return text;
  } catch { return; }
  finally { if (fd!==undefined) closeSync(fd); }
}
function head(cwd,name) {
  try {
    return execFileSync('git',['cat-file','blob','HEAD:'+name],{cwd,maxBuffer:cap,encoding:'utf8',stdio:'pipe'});
  } catch { return; }
}

export function remember(cwd,id,call,result) {
  const name = clean(call.path);
  const body = result.content?.[0]?.text;
  if (!name || call.offset!=null || call.limit!=null || result.isError || !safe(body)) return;
  if (observe(cwd,name)===body) return {id,name,hash:digest(body)};
}

// One active full view per path. Abstain on a changed payload or missing
// receipt rather than relabeling an older view as the active one.
export function compare(cwd,messages,records,saved) {
  const original = identify(cwd,messages);
  const maps = {original,nested:new Map(),latest:new Map(),plain:new Map(),event:new Map(),receipt:new Map()};
  const results = new Map(messages.filter(m=>m.role==='toolResult').map(m=>[m.toolCallId,m]));
  const calls = messages.flatMap(m=>m.role==='assistant'?m.content.filter(b=>b.type==='toolCall' && b.name==='read'):[]);
  let inspected = 0;
  const seen = new Set();
  for (const call of calls.reverse()) {
    const {path,offset,limit} = call.arguments;
    const result = results.get(call.id);
    if (offset!=null || limit!=null || result?.toolName!=='read' || result.isError) continue;
    if (result.content.length!==1 && !(result.content.length===2 &&
        /^\[harness\] turn \d+ \| context /.test(result.content[1].text))) continue;
    if (++inspected>8) break;
    const name = clean(path);
    const text = result.content[0]?.text;
    if (!name || !safe(text)) continue;
    const latest = !seen.has(name);
    seen.add(name);
    const now = observe(cwd,name);
    if (!now || now===text) continue;
    if (head(cwd,name)===text) {
      maps.nested.set(call.id,text);
      if (latest) maps.latest.set(call.id,text);
    }
    if (!latest) continue;
    maps.plain.set(call.id,text);
    if (saved.observed && saved.events.some(e=>e.type==='tool_result' && e.tool==='read' &&
        e.call_id===call.id && !e.is_error && !e.truncated && clean(e.path)===name &&
        e.output_bytes===Buffer.byteLength(text) && e.output_excerpt===text)) maps.event.set(call.id,text);
    if (records.some(r=>r.id===call.id && r.name===name && r.hash===digest(text))) maps.receipt.set(call.id,text);
  }
  const decisions = {};
  for (const [arm,ids] of Object.entries(maps)) {
    const applied = overlay(messages,ids,'tag');
    const changed = [];
    for (const [i,m] of applied.entries()) {
      const saved = messages[i];
      if (m===saved) continue;
      assert.deepEqual(m,{...saved,content:[{type:'text',text:
        '[harness at resume] This saved read no longer matches the file on disk.\n'+saved.content[0].text},
        ...saved.content.slice(1)]});
      changed.push(m.toolCallId);
    }
    decisions[arm] = changed;
  }
  return decisions;
}
