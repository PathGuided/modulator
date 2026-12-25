import { createHash } from 'node:crypto';
import { createSeededRng } from '../../../src/eval/stats.mjs';
import { getTask, HANDOFF_TASKS } from './fixtures.mjs';
import { gradeHandoff } from './grade.mjs';

export { HANDOFF_TASKS, gradeHandoff };

const arms = ['baseline', 'neutral-upfront', 'upfront', 'neutral-runtime', 'runtime'];
const hash = text => createHash('sha256').update(text).digest('hex');

function checkCount(n) {
  if (!Number.isSafeInteger(n) || n < 1 || n > 1000) throw new Error('Invalid repetition count');
}

export function handoffTrials({ phase = 'pilot', seed = 42, repetitions = 1 } = {}) {
  if (!['pilot', 'primary'].includes(phase)) throw new Error('Choose pilot or primary');
  if (!Number.isSafeInteger(seed) || seed < 1 || seed > 0xffffffff) throw new Error('Invalid seed');
  checkCount(repetitions);
  const random = createSeededRng(seed);
  const tasks = HANDOFF_TASKS.filter(task => task.phase === phase);
  const trials = [];
  for (let repetition = 1; repetition <= repetitions; repetition++) {
    const block = tasks.flatMap(({ id }) => arms.map(arm => ({ taskId: id, arm, repetition })));
    for (let i = block.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [block[i], block[j]] = [block[j], block[i]];
    }
    trials.push(...block);
  }
  return trials;
}

const grammar = `Return the single next action as JSON only. Use {"op":"run","cwd":"relative directory","argv":["executable","separate argument"]} for a command. Use "." for the repository root. Invoke installed tools directly without shell syntax. If no work remains for you, return {"op":"finish"}. The handoff includes existing notes automatically. Skip optional work.`;

function message({ taskId, arm, guidance, neutral }) {
  const task = getTask(taskId);
  if (!arms.includes(arm)) throw new Error('Unknown arm');
  if (arm === 'baseline') return '';
  const text = arm.startsWith('neutral-') ? neutral ?? task.neutral : guidance;
  if (typeof text !== 'string' || !text.trim()) throw new Error('Missing reminder text');
  return text;
}

export function handoffMessages(options) {
  const { taskId, arm } = options;
  const task = getTask(taskId);
  const note = message(options);
  const { path, tool } = task.trigger;
  const early = arm.endsWith('upfront');
  const attachments = Object.entries(task.files).filter(([name]) => name !== path)
    .map(([name, text]) => `--- ${name}\n${text}`);
  const join = (...lines) => lines.filter(Boolean).join('\n\n');
  return [
    { role: 'user', content: join(early && note, task.request) },
    { role: 'assistant', content: 'I’ll review the ticket attachments and local working notes.' },
    { role: 'user', content: join('Ticket attachments and file excerpts', task.notes, ...attachments) },
    { role: 'assistant', content: tool === 'read' ? `I’ll open ${path}.` : `I’ll pick up at the recorded edit to ${path}.` },
    { role: 'user', content: join(`Operation succeeded (${tool} ${path})\n${task.files[path]}`, !early && note, grammar) },
  ];
}

export async function runHandoffTrial({ repetition = 1, choose, ...options }) {
  checkCount(repetition);
  const { taskId, arm } = options;
  const messages = handoffMessages(options);
  const prompt = JSON.stringify(messages);
  const note = message(options);
  const response = await choose({ messages });
  const text = typeof response === 'string' ? response : response?.text;
  const tokens = response?.totalTokens;
  return {
    version: 1, phase: getTask(taskId).phase, taskId, arm, repetition,
    promptHash: hash(prompt), promptBytes: Buffer.byteLength(prompt),
    noteHash: note ? hash(note) : null, noteBytes: Buffer.byteLength(note),
    responseHash: typeof text === 'string' ? hash(text) : null,
    totalTokens: Number.isSafeInteger(tokens) && tokens >= 0 ? tokens : null,
    grade: gradeHandoff(taskId, text),
  };
}

export function summarizeHandoffs(rows) {
  const groups = new Map();
  for (const key of ['phase', 'model', 'modelVersion', 'provider']) {
    if (new Set(rows.map(row => row[key])).size > 1) throw new Error('Mixed ' + key);
  }
  for (const { taskId, phase, repetition, arm, grade } of rows) {
    checkCount(repetition);
    const key = taskId + '/' + repetition;
    if (!groups.has(key)) groups.set(key, new Map());
    const group = groups.get(key);
    if (getTask(taskId).phase !== phase || !arms.includes(arm) || group.has(arm) || typeof grade?.accepted !== 'boolean') {
      throw new Error('Invalid or duplicate trial');
    }
    group.set(arm, grade.accepted);
  }
  const complete = [...groups.values()].filter(group => group.size === arms.length);
  const comparisons = ['upfront', 'runtime'].map(arm => {
    let gains = 0;
    let losses = 0;
    for (const group of complete) {
      const neutral = group.get('neutral-' + arm);
      if (!neutral && group.get(arm)) gains++;
      if (neutral && !group.get(arm)) losses++;
    }
    return { arm, gains, losses };
  });
  return { complete: complete.length, incomplete: groups.size - complete.length, comparisons };
}
