import { appendFileSync, rmSync, writeFileSync } from 'node:fs';
import { fixture } from './captures.mjs';
import { remember, replay } from './identity.mjs';
import { grade } from './grade.mjs';

export const calibration = [['aa381644', 'intact'], ['c63b5cf0', 'deleted']];
export const arms = ['stock','header','bound','verified'];

export async function trial([ref, kind], inspect) {
  let output;
  await fixture(ref, kind, data => {
    const { first, recent, original, scratchDir } = data;
    const handles = remember(first.step[1], first.stored, first.raw, scratchDir);
    if (kind === 'deleted') rmSync(original.stored);
    if (kind === 'appended') appendFileSync(original.stored, 'additional output\n');
    if (kind === 'replaced') writeFileSync(original.stored, 'X' + original.raw.slice(1));
    const input = [
      { role: 'user', content: 'Compare the earlier working diff with the revised changes.' },
      ...first.step,
      { role: 'user', content: '[operator] Keep the test changes.' },
      ...recent.step,
    ];
    const options = { role: 'build', window: 6000 };
    const stock = replay(input, options, 'stock', handles);
    const evaluate = result => grade(result, input, stock, data, kind === 'intact');
    const outcomes = Object.fromEntries(arms.map(arm => [arm, evaluate(replay(input, options, arm, handles))]));
    inspect?.({ input, stock, options, data, handles, evaluate });
    output = { outcomes, files: data.files.length, previewChars: first.step[1].content[0].text.length };
  });
  return output;
}
