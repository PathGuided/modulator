import { trial, grade, preview } from './histories.mjs';
import { arms } from './previews.mjs';
import plan from './trials/windows/plan.json' with { type: 'json' };

// Exploratory. Vary remaining space with a genuine older read that contributes
// declarations ahead of the attempt. Keep room for the latest tool result.
import { temporary } from '../stream-buffer/matrix.mjs';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
const native = await openPiFileTools();
const histories = [];
for (const [i, task] of plan.tasks.entries()) {
  if (task !== 'valid') histories.push(await trial(task, i + 1));
}
await temporary(async cwd => {
  const reader = native(cwd).find(t => t.declaration.name === 'read');
  for (const count of [0, 1, 2, 3, 4, 5, 6]) {
    const path = 'constants.mjs';
    const declarations = Array.from({ length: count }, (_, i) =>
      'export const defaultDeliveryLimit' + i + ' = ' + (i + 10) + ';');
    writeFileSync(join(cwd, path), declarations.join('\n') + '\n// ' + 'x'.repeat(520));
    const call = { type: 'toolCall', name: 'read', arguments: { path }, id: 'constants' };
    const result = await reader.execute(call.id, reader.parse(call), new AbortController().signal);
    const rows = histories.map(h => ({ ...h, messages: [h.messages[0],
      { role: 'assistant', content: [call] },
      { ...result, role: 'toolResult', toolName: call.name, toolCallId: call.id }, ...h.messages.slice(1)] }));
    const marks = arms.map(arm => rows.map(h => grade(h, preview(h, arm, 1550))).join(''));
    console.log(count, ...marks);
  }
});
