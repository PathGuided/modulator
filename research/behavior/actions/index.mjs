import { createHash } from 'node:crypto';
import { createSeededRng } from '../../../src/eval/stats.mjs';
import { ACTION_TASKS, getTask, renderTask } from './fixtures.mjs';
import { gradeAction } from './grade.mjs';

export { ACTION_TASKS, gradeAction };

const arms = ['baseline', 'upfront', 'runtime'];
const hash = value => createHash('sha256').update(value).digest('hex');

function validateCount(n) {
  if (!Number.isSafeInteger(n) || n < 1 || n > 1000) throw new Error('Invalid repetition count');
}

export function actionTrials({ seed = 42, repetitions = 1 } = {}) {
  if (!Number.isSafeInteger(seed) || seed < 1 || seed > 0xffffffff) throw new Error('Invalid seed');
  validateCount(repetitions);
  const random = createSeededRng(seed);
  const trials = [];
  for (let repetition = 1; repetition <= repetitions; repetition++) {
    const block = ACTION_TASKS.flatMap(({ id }) => arms.map(arm => ({ taskId: id, arm, repetition })));
    for (let i = block.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [block[i], block[j]] = [block[j], block[i]];
    }
    trials.push(...block);
  }
  return trials;
}

export function actionPrompt({ taskId, arm, guidance = '' }) {
  if (!arms.includes(arm)) throw new Error('Unknown action arm');
  if (typeof guidance !== 'string') throw new Error('Expected rendered guidance text');
  return renderTask(getTask(taskId), arm, guidance);
}

export async function runActionTrial({ taskId, arm, repetition = 1, guidance = '', choose }) {
  validateCount(repetition);
  if (typeof choose !== 'function') throw new Error('Expected an action chooser');
  const prompt = actionPrompt({ taskId, arm, guidance });
  const response = await choose({ prompt, messages: [{ role: 'user', content: prompt }] });
  const text = typeof response === 'string' ? response : response?.text;
  const tokens = response?.totalTokens;
  return {
    version: 1, taskId, arm, repetition,
    promptHash: hash(prompt), promptBytes: Buffer.byteLength(prompt),
    guidanceShown: arm !== 'baseline' && Boolean(guidance),
    responseHash: typeof text === 'string' ? hash(text) : null,
    totalTokens: Number.isSafeInteger(tokens) && tokens >= 0 ? tokens : null,
    grade: gradeAction(taskId, text),
  };
}

// Pass one model's complete triplets. Never count unmatched rows as gains.
export function summarizeActions(rows) {
  const groups = new Map();
  if (new Set(rows.map(r => r.model)).size > 1) throw new Error('Compare one model at a time');
  for (const { taskId, arm, repetition, grade } of rows) {
    const task = getTask(taskId);
    validateCount(repetition);
    const key = taskId + '/' + repetition;
    if (!groups.has(key)) groups.set(key, { kind: task.kind });
    const group = groups.get(key);
    if (!arms.includes(arm) || arm in group || typeof grade?.accepted !== 'boolean') throw new Error('Invalid or duplicate trial');
    group[arm] = grade.accepted;
  }
  const totals = new Map();
  for (const group of groups.values()) {
    if (!arms.every(arm => arm in group)) throw new Error('Incomplete action triplet');
    for (const arm of arms.slice(1)) {
      const key = group.kind + '/' + arm;
      if (!totals.has(key)) totals.set(key, {
        kind: group.kind, arm, pairs: 0, baselinePassed: 0, armPassed: 0, gains: 0, regressions: 0,
      });
      const row = totals.get(key);
      row.pairs++;
      if (group.baseline) row.baselinePassed++;
      if (group[arm]) row.armPassed++;
      if (!group.baseline && group[arm]) row.gains++;
      if (group.baseline && !group[arm]) row.regressions++;
    }
  }
  return [...totals.values()];
}
