import assert from 'node:assert/strict';
import {study} from '../test-recognition/screen.mjs';
import {cases as queue} from './queue.mjs';
import {cases as ranges} from './ranges.mjs';
import {cases as strings} from './strings.mjs';

const cases = [...queue, ...ranges, ...strings];
for (const c of cases) {
  for (const flags of [c.correct, c.buggy]) assert.equal(flags.filter(Boolean).length, 3);
  assert.equal(c.valid.filter((v, i) => v && !c.buggy[i]).length, 1);
}

export const {tasks, prompt, grade} = study(cases);

export function request(plan, {model, arm, task}) {
  const {routes, maxTokens, temperature} = plan.effort;
  const {pin, levels} = routes[model];
  const text = prompt(task, arm.startsWith('all') ? 'all' : 'residual');
  return {
    model, provider: {only: [pin], allow_fallbacks: false},
    temperature, max_tokens: maxTokens, reasoning: {effort: levels[arm]},
    messages: [{role: 'user', content: text}],
  };
}
