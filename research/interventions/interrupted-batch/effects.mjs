import { createHash } from 'node:crypto';
import { closeSync,constants,fstatSync,lstatSync,openSync,readSync } from 'node:fs';
import { join } from 'node:path';
import { resolveInsideCheckout } from '../../../src/adapters/pi/observations.mjs';

export const arms = ['stock','notice','paths','snapshot','checked'];
const marker = '[harness] Interrupted file operations. Verify current bytes before any retry.';
const limit = 8;
const safe = name=>typeof name==='string' && name.length<=160 &&
  name.split('/').every(s=>/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(s));
const digest = s=>s===null || s==='absent' || (typeof s==='string' && /^[a-f0-9]{64}$/.test(s));

// Refuse links, directories, special files and large or changing content.
// Small, trusted disposable workspaces only. This cannot prevent parent races.
function observe(cwd,path) {
  let fd;
  try {
    if (!safe(path)) return null;
    const resolved = resolveInsideCheckout(cwd,path);
    if (!resolved.ok || resolved.relPath!==path) return null;
    let next = cwd;
    for (const part of path.split('/')) {
      next = join(next,part);
      const stat = lstatSync(next,{throwIfNoEntry:false});
      if (!stat) return 'absent';
      if (stat.isSymbolicLink()) return null;
    }
    if (!lstatSync(next).isFile() || !constants.O_NOFOLLOW) return null;
    fd = openSync(next,constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = fstatSync(fd);
    if (!info.isFile() || info.size>65536) return null;
    const data = Buffer.alloc(info.size+1);
    if (readSync(fd,data)!==info.size) return null;
    const after = fstatSync(fd);
    if (info.size!==after.size || info.ctimeMs!==after.ctimeMs) return null;
    return createHash('sha256').update(data.subarray(0,info.size)).digest('hex');
  } catch { return null; }
  finally { if (fd!==undefined) closeSync(fd); }
}

// Instantiate once per tool batch and discard it if the batch completed.
export function track(cwd) {
  const entries = new Map();
  let omitted = false;
  return {
    async invoke(tool,path,execute) {
      if (!['write','edit'].includes(tool)) return execute();
      if (!safe(path) || (entries.size>=limit && !entries.has(path))) {
        omitted = true;
        return execute();
      }
      const row = entries.get(path) ?? {path,before:observe(cwd,path),uncertain:false};
      entries.set(path,row);
      try {
        const result = await execute();
        if (result?.isError) row.uncertain = true;
        return result;
      }
      catch (error) { row.uncertain = true; throw error; }
      finally { row.after = observe(cwd,path); }
    },
    interrupted() {
      return {omitted,entries:[...entries.values()].filter(r=>r.before!==r.after || r.before===null)};
    },
  };
}

export function advisory(cwd,record,arm) {
  if (!record || arm==='stock') return '';
  const {entries,omitted} = record;
  if (!Array.isArray(entries) || entries.length>limit || typeof omitted!=='boolean' ||
      entries.some(r=>!safe(r?.path) || !digest(r.before) || !digest(r.after) || typeof r.uncertain!=='boolean')) return '';
  if (!entries.length && !omitted) return '';
  if (arm==='notice') return marker;
  const rows = entries.map(({path,before,after,uncertain})=>{
    if (arm==='paths') return {path};
    const now = arm==='snapshot' ? after : observe(cwd,path);
    const state = now===null || before===null || after===null ? 'unknown' :
      now===after ? 'matches last observation' : now===before ? 'back to initial bytes' : 'changed again';
    return {path,state,uncertain};
  });
  return marker+'\n'+JSON.stringify({rows,omitted});
}

export function attach(request,note) {
  if (!note) return request;
  const message = {role:'user',content:[{type:'text',text:note}],timestamp:Date.now()};
  return {...request,messages:[...request.messages,message]};
}
