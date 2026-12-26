import { existsSync } from 'node:fs';
import * as pilot from './pilot.mjs';

const replicationURL = new URL('./replication.mjs', import.meta.url);
const replication = existsSync(replicationURL) ? await import(replicationURL.href) : null;

function fixture(id) {
  if (pilot.taskIds.includes(id)) return pilot.fixture(id);
  if (replication?.taskIds.includes(id)) return replication.fixture(id);
  throw new Error('Unknown build task: ' + id);
}

export const arms = {
  control: 'Submit the exact set of targets to build, including every required prerequisite. The scheduler runs exactly what you list.',
  tool: 'Submit only the products requested by the user. The scheduler expands your choices into all required build targets, skipping cached branches.',
};

export function messages(taskId, armString) {
  const { request, graph, cached } = fixture(taskId);
  if (!Object.values(arms).includes(armString)) throw new Error('Unknown scheduling instruction');
  const names = Object.keys(graph).sort();
  const inventory = armString === arms.tool
    ? 'Target catalog: ' + JSON.stringify(names)
    : 'Each target maps to its direct prerequisites. Build only requested products and their required dependencies. A cached target is ready to use. Skip that build and its entire branch unless another path independently needs a dependency.\nBuild graph: ' +
      JSON.stringify(Object.fromEntries(names.map(name => [name, graph[name]])));
  return [{
    role: 'user',
    content: [
      request,
      inventory,
      'Cached targets: ' + JSON.stringify(cached),
      armString,
      'Return only a JSON array of unique target names. Order does not matter.',
    ].join('\n\n'),
  }];
}

// Only the tool arm traverses prerequisites. Unknown names remain in the
// action set so a fabricated target fails even alongside a complete plan.
export function compile(taskId, rawText, armName) {
  const { graph, cached } = fixture(taskId);
  if (!Object.hasOwn(arms, armName)) throw new Error('Unknown scheduling arm');
  let selected;
  try {
    selected = JSON.parse(rawText);
  } catch {
    return null;
  }
  if (!Array.isArray(selected) || !selected.every(name => typeof name === 'string' && name.length) ||
      new Set(selected).size !== selected.length) return null;
  if (armName === 'control') return selected.sort();

  const ready = new Set(cached);
  const actions = new Set();
  while (selected.length) {
    const target = selected.pop();
    if (ready.has(target) || actions.has(target)) continue;
    actions.add(target);
    if (Object.hasOwn(graph, target)) selected.push(...graph[target]);
  }
  return [...actions].sort();
}

export function grade(taskId, compiled) {
  const { expected } = fixture(taskId);
  if (compiled === null) return 'I';
  return compiled.length === expected.length && expected.every(name => compiled.includes(name)) ? 'P' : 'F';
}
