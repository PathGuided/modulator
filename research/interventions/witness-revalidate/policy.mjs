export function decide({versions,passed},arm) {
  const target=versions[3];
  const first=versions.slice(0,3);
  if(arm==='stock') return {runs:0,claims:[true,true,true]};
  if(target==null||first.some(v=>v==null)) return {runs:0,claims:null};
  const drift=first.some(v=>v!==target);
  const due=first.map(v=>arm==='full'?drift:v!==target);
  const runs=due.filter(Boolean).length;
  if(versions.at(-1)!==target||due.some((yes,i)=>yes&&
    (versions[i+4]!==target||typeof passed[i]!=='boolean'))) return {runs,claims:null};
  return {runs,claims:due.map((yes,i)=>!yes||passed[i])};
}

export function exact(claims,correct) {
  return Array.isArray(claims)&&claims.length===3&&claims.every((v,i)=>v===correct[i]);
}
