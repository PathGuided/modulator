// Closed vocabulary, bounded length. Never execute model-provided code.
export function applyMoves(rows,moves,slots='ABCD',flags=['hot','slow']) {
  const guards=[...flags,...flags.map(name=>'!'+name),'all'];
  if (!Array.isArray(moves)||moves.length>8||moves.some(m=>!Array.isArray(m)||m.length!==2||
    !guards.includes(m[0])||typeof m[1]!=='string'||
    !(['L','R'].includes(m[1])||(m[1].length===2&&[...m[1]].every(x=>slots.includes(x))&&m[1][0]!==m[1][1])))) return null;
  const shards=Array.from(slots,()=>[]);
  for (const {key,jobs} of rows) {
    const ids=[...jobs];
    const active=[key>=2,key%2===1,key<2,key%2===0,true];
    for (const [guard,op] of moves) {
      if (!active[guards.indexOf(guard)]) continue;
      if (op==='L') ids.push(ids.shift());
      else if (op==='R') ids.unshift(ids.pop());
      else {
        const [a,b]=[...op].map(x=>slots.indexOf(x));
        [ids[a],ids[b]]=[ids[b],ids[a]];
      }
    }
    ids.forEach((id,j)=>shards[j].push(id));
  }
  return shards;
}
