import assert from 'node:assert/strict';
import { cases } from './transfer.mjs';
import { study } from './screen.mjs';

const base = study(cases);
export const tasks = base.tasks;
for (const c of cases) {
  for (const flags of [c.correct,c.buggy]) assert.equal(flags.filter(Boolean).length,3);
  assert.equal(c.valid.filter((x,i)=>x && !c.buggy[i]).length,1);
}

export function config(arm) {
  return arm.startsWith('fast') ? {effort:'none',max_tokens:256} : {effort:'low',max_tokens:1024};
}
export function prompt(task,arm) {
  const text = base.prompt(task,'residual');
  if (!arm.endsWith('Reverse')) return text;
  const lines = text.split('\n');
  return [...lines.slice(0,-3),...lines.slice(-3).reverse()].join('\n');
}
export const grade = base.grade;

// Select using only the existence and identity of answers. No grade access.
export function select(answers) {
  const {fast,fastRepeat,fastReverse,slow} = answers;
  const agreed = other => fast!==undefined && fast===other;
  return {
    mirror:agreed(fastReverse)?'fast':'slow',
    identical:agreed(fastRepeat)?'fast':'slow',
    rotate:slow===undefined?'slowReverse':'slow',
    retry:slow===undefined?'slowRepeat':'slow',
  };
}
