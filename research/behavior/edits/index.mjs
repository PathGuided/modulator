import { createHash } from 'node:crypto';
import { createSeededRng } from '../../../src/eval/stats.mjs';
import { EDIT_TASKS, getEditTask } from './fixtures.mjs';
import { gradeEdit } from './grade.mjs';

export { EDIT_TASKS, gradeEdit };

const arms = ['baseline', 'upfront', 'runtime'];
const hash = value => createHash('sha256').update(value).digest('hex');

function positive(value, max, name) {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new Error(`Invalid ${name}`);
}

export function editTrials({ seed = 42, repetitions = 1 } = {}) {
  positive(seed, 0xffffffff, 'seed');
  positive(repetitions, 1000, 'repetitions');
  const random = createSeededRng(seed);
  const trials = [];
  for (let repetition = 1; repetition <= repetitions; repetition++) {
    const block = EDIT_TASKS.flatMap(({ id }) => arms.map(arm => ({ taskId: id, arm, repetition })));
    for (let i = block.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [block[i], block[j]] = [block[j], block[i]];
    }
    trials.push(...block);
  }
  return trials;
}

const format = `Submit the patch as JSON only. Use {"actions":[...]} with up to 12 operations in order.
An edit is {"op":"edit","path":"relative file","before":"literal text","after":"new text"}. Replace one exact, nonempty, unique substring of the current file. Escape newlines as JSON. Preserve unrelated text and formatting.
If needed, request a built-in code generation step with {"op":"generate","path":"relative package directory"}. Use the directory containing the Go directive or the package.json script. The project tooling is installed. No other operations or prose are supported.`;

export function editPrompt({ taskId, arm, guidance = '' }) {
  const task = getEditTask(taskId);
  if (!arms.includes(arm)) throw new Error('Unknown edit arm');
  if (typeof guidance !== 'string') throw new Error('Expected rendered guidance text');
  const { tool, path } = task.trigger;
  const files = Object.entries(task.files).map(([name, text]) => `--- ${name}\n${text}`).join('\n');
  return [
    'Complete the requested change in the supplied repository snapshot.',
    arm === 'upfront' && guidance,
    task.request,
    'Relevant files at handoff, relative to the project root\n\n' + files,
    `Last operation succeeded (${tool} ${path}). ${task.handoff}`,
    arm === 'runtime' && guidance,
    format,
  ].filter(Boolean).join('\n\n');
}

// The outer runner owns provider selection, usage receipts and transport errors.
// Only the scorer sees the proposed edits. The result contains no patch text.
export async function runEditTrial({ taskId, arm, repetition = 1, guidance = '', choose }) {
  positive(repetition, 1000, 'repetition');
  if (typeof choose !== 'function') throw new Error('Expected an edit chooser');
  const prompt = editPrompt({ taskId, arm, guidance });
  const response = await choose({ prompt, messages: [{ role: 'user', content: prompt }] });
  const text = typeof response === 'string' ? response : response?.text;
  const tokens = response?.totalTokens;
  return {
    version: 1, taskId, arm, repetition,
    promptHash: hash(prompt), promptBytes: Buffer.byteLength(prompt),
    guidanceShown: arm !== 'baseline' && Boolean(guidance),
    responseHash: typeof text === 'string' ? hash(text) : null,
    totalTokens: Number.isSafeInteger(tokens) && tokens >= 0 ? tokens : null,
    grade: gradeEdit(taskId, text),
  };
}
