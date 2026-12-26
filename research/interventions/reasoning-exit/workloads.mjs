import {createHash} from 'node:crypto';
import {cases} from '../reusable-expectations/history/index.mjs';
import {study} from '../test-recognition/screen.mjs';
import * as types from '../constraint-loss/screen.mjs';

const review = study(cases);

export const workloads = {
  declarations: {
    tasks: types.tasks,
    prompt: types.prompt,
    clean: task => types.project(task).healthy,
    grade(task, text, cutoff) {
      const {delta, ...result} = types.grade(task, 'full', text, cutoff);
      return result;
    },
  },
  contracts: {
    tasks: review.tasks,
    prompt: task => review.prompt(task, 'residual'),
    clean: task => task.endsWith('-correct'),
    grade: (task, text, cutoff) => review.grade(task, 'residual', text, cutoff),
  },
};

workloads.headroom = workloads.declarations;

export function request(plan, {model, task, arm}) {
  const {routes, maxTokens, temperature} = plan.effort;
  const {pin, levels} = routes[model];
  return {
    model, provider: {only: [pin], allow_fallbacks: false},
    temperature, max_tokens: maxTokens, reasoning: {effort: levels[arm]},
    messages: [{role: 'user', content: workloads[plan.id].prompt(task)}],
  };
}

export const fingerprint = body => createHash('sha256').update(JSON.stringify(body)).digest('hex');
