import { posix } from 'node:path';

const stem = file => posix.basename(file).replace(/(?:\.test)?\.[^.]+$/, '');
function tokens(file) {
  const dir = posix.dirname(file).replace(/^(tests?\/)?lib\/?|^tests?\/?/, '');
  return new Set((dir + '/' + stem(file)).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
}

export function rank({ sources, candidates, steps, history }) {
  const query = sources.map(tokens);
  const stats = new Map(candidates.map(file => {
    const names = tokens(file);
    const overlap = Math.max(...query.map(q =>
      2 * [...names].filter(t => q.has(t)).length / (q.size + names.size)));
    const exact = Number(sources.some(path => stem(path) === stem(file)));
    const proximity = steps.has(file) ? 1 / steps.get(file) : 0;
    return [file, { overlap, exact, proximity, count: 0, weight: 0 }];
  }));
  for (const { src, suites } of history) {
    const shared = src.filter(f => sources.includes(f)).length;
    for (const suite of suites) {
      const record = stats.get(suite);
      if (!record) continue;
      record.count++;
      if (shared) record.weight += shared / (src.length * suites.length);
    }
  }
  for (const stat of stats.values()) stat.weight /= Math.sqrt(stat.count || 1);
  function order(...keys) {
    return [...candidates].sort((a, b) => {
      for (const key of keys) if (stats.get(a)[key] !== stats.get(b)[key]) return stats.get(b)[key] - stats.get(a)[key];
      return a < b ? -1 : a > b ? 1 : 0;
    }).slice(0, 2);
  }
  const path = ['exact', 'overlap', 'count'];
  const graph = ['proximity', ...path];
  const imports = order(...graph);
  const names = order(...path);
  const weighted = order('weight', ...graph);
  const retain = picks => [imports[0], picks.find(file => file !== imports[0])];
  return { imports, retained: retain(weighted), names, weighted, mixed: retain(names) };
}

export function count(picks, targets) {
  return new Set(picks.slice(0, 2).filter(file => targets.includes(file))).size;
}
