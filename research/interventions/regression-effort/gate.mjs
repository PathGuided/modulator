// Only accept flat, complete, numbered TAP and normal test exits.
export function parse(body,status) {
  if(![0,1].includes(status)) return null;
  const lines=body.trim().replace(/\n+Exit code 1$/,'').trim().split(/\r?\n/);
  if(lines.shift()!=='TAP version 13') return null;
  const plan=lines.pop();
  if(!lines.length||plan!=='1..'+lines.length) return null;
  const tests=new Map();
  for(const [i,line] of lines.entries()) {
    const m=/^(not )?ok (\d+) - ([^#]+)$/.exec(line);
    if(!m||Number(m[2])!==i+1||!m[3].trim()||tests.has(m[3].trim())) return null;
    tests.set(m[3].trim(),!m[1]);
  }
  return Number([...tests.values()].includes(false))===status?tests:null;
}
export function change(a,b,edited) {
  if(!edited||!a||!b||a.command!==b.command) return null;
  const left=parse(a.body,a.status),right=parse(b.body,b.status);
  if(!left||!right||left.size!==right.size||[...left.keys()].some(k=>!right.has(k))) return null;
  const lost=[...left].filter(([k,v])=>v&&!right.get(k)).length;
  const fixed=[...left].filter(([k,v])=>!v&&right.get(k)).length;
  return {lost,fixed,failing:b.status===1};
}
export function effort(arm,delta,index) {
  if(index!==0||!delta?.failing) return 'low';
  return arm==='failure'||(arm==='reversal'&&delta.lost&&delta.fixed)?'high':'low';
}
