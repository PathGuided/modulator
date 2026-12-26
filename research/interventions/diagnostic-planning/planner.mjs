// Deterministic binary observations. Predictions are supplied before any
// execution. The planner has no access to the implementation or injected cause.
function information(left, right) {
  const p = left / (left + right);
  const q = right / (left + right);
  return -p * Math.log2(p) - q * Math.log2(q);
}

export function planner(probes, policy, overhead) {
  const cache = new Map();
  function choose(candidates) {
    if (candidates.length <= 1) return { total: 0 };
    const key = candidates.join(',');
    if (cache.has(key)) return cache.get(key);
    let best;
    for (const probe of probes) {
      const yes = candidates.filter(i => probe.fails.includes(String(i)));
      const no = candidates.filter(i => !probe.fails.includes(String(i)));
      if (!yes.length || !no.length) continue;

      const cost = overhead + probe.size;
      const gain = information(yes.length, no.length);
      let score;
      switch (policy) {
        case 'fixed': score = 0; break;
        case 'cheap': score = -cost; break;
        case 'entropy': score = gain; break;
        case 'ratio': score = gain / cost; break;
        case 'optimal':
          // Sum the costs incurred over every remaining equally likely cause.
          score = -(cost * candidates.length + choose(yes).total + choose(no).total);
          break;
        default: throw new Error('Unknown policy ' + policy);
      }
      if (!best || score > best.score) best = { probe, yes, no, cost, score };
    }
    if (!best) throw new Error('Probes cannot separate ' + key);
    if (policy === 'optimal') best.total = -best.score;
    cache.set(key, best);
    return best;
  }
  return choose;
}
