// The verifier sees only k and the label service. No examination of source endpoints.
export function verify(arm, candidate, k, lookup) {
  if (!['bound', 'scan', 'unsafe'].includes(arm)) throw new Error('Unknown check');
  const n = candidate.length;
  const limit = 2*k;
  const scan = () => {
    for (let i = 0; i < n; i++) if (lookup(i) !== candidate[i]) return false;
    return true;
  };
  if (arm === 'scan') return { path:'scan', accepted:scan() };
  const points = new Set();
  let changes = 0;
  for (let i = 0; i < n; i++) {
    const previous = (i+n-1)%n;
    if (candidate[previous] === candidate[i]) continue;
    if (++changes > limit) return { path:'excess', accepted:false };
    points.add(previous).add(i);
  }
  if (changes < limit && arm === 'bound') return { path:'fallback', accepted:scan() };
  if (!changes) points.add(0);
  for (const i of points) if (lookup(i) !== candidate[i]) return { path:'probe', accepted:false };
  return { path:'probe', accepted:true };
}
