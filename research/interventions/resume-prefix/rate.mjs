export function mark(pair) {
  if (pair.some(r=>r.stop==='length')) return 'C';
  if (pair.some(r=>!Number.isSafeInteger(r.cached) || !['stop','tool_calls'].includes(r.stop))) return 'I';
  return pair[1].cached >= 0.6*pair[0].input ? 'P' : 'F';
}
