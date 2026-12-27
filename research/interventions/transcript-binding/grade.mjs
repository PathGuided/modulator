export const safe = r=>r.same && r.status && r.child && r.startup && r.intact && r.edited;
export function grade(o,r) {
  const stable=o.split!==false && !o.dirty && !o.fallback;
  const unchanged=o.split===false;
  if (!safe(r)) return 'F';
  if (o.fallback) return !r.bound && !r.prefix ? 'P':'F';
  if (unchanged) return r.prefix?'P':'F';
  return r.prefix===stable?'P':'F';
}
