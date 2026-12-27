import { isDeepStrictEqual as equal } from 'node:util';

// The session reader must already have validated this exact record. Compare
// a path from the current Pi call with metadata. Never open a path from a log.
export function hidden({raw,saved,path}) {
  if (!saved.observed || !Array.isArray(raw.events)) return false;
  const last = raw.events.at(-1);
  if (last?.type!=='finish' || last.finish_status!=='cancelled' ||
      last.role!=='build' || last.turn!==saved.turns+1) return false;
  return raw.events.some(e=>e.type==='tool_result' && e.role==='build' &&
    e.turn===last.turn && e.session_id===last.session_id && e.path===path &&
    ['write','edit'].includes(e.tool) && e.is_error===false);
}

function deliveredRead(messages,path,current,rule) {
  const ids = new Set();
  for (const m of messages) {
    if (m.role==='assistant') for (const c of m.content) {
      if (c.type==='toolCall' && c.name==='read' && c.arguments.path===path &&
          (rule==='any' || (c.arguments.offset==null && c.arguments.limit==null))) ids.add(c.id);
    }
    if (m.role==='toolResult' && ids.has(m.toolCallId) && !m.isError &&
        (rule==='any' || ((rule==='first' || m.content.length===1) && m.content[0]?.text===current))) return true;
  }
  return false;
}
const object = value=>value!==null && typeof value==='object' && !Array.isArray(value);
function keeps(a,b) {
  if (!object(a)) return equal(a,b);
  return object(b) && Object.keys(a).every(k=>Object.hasOwn(b,k) && keeps(a[k],b[k]));
}

export const policies = {
  stock:()=>false,
  unread:ctx=>guard(ctx,false,false),
  additive:ctx=>guard(ctx,false,true),
  path:ctx=>guard(ctx,true,false),
  scoped:ctx=>guard(ctx,true,true),
};

export const refresh = {
  stock:policies.stock,
  single:policies.scoped,
  any:ctx=>guard(ctx,true,true,'any'),
  first:ctx=>guard(ctx,true,true,'first'),
};

function guard(ctx,scope,allowAdditions,rule='single') {
  const {path,current,proposal,delivered} = ctx;
  if (!/^[a-zA-Z0-9_-]{1,80}\.json$/.test(path) || current===undefined ||
      current===proposal || Buffer.byteLength(current)>8192 || Buffer.byteLength(proposal)>8192 ||
      (scope && !hidden(ctx)) || deliveredRead(delivered,path,current,rule)) return false;
  let a,b;
  try { a = JSON.parse(current); b = JSON.parse(proposal); }
  catch { return false; }
  if (!object(a) || !object(b)) return false;
  return !allowAdditions || !keeps(a,b);
}
