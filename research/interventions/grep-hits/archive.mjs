// Only strings from the two public release assets enter the transform.
import { histories } from '../context-inventory/archive.mjs';
import { compactOutput } from '../../../src/transforms/compact-output.mjs';
import { estimateTokens } from '../../../src/harness/compaction.mjs';
import { arms, present } from './preview.mjs';

const data = await histories(process.argv[2]);
for (const [name, { turns }] of Object.entries(data)) {
  const calls = turns.flatMap(({ reply, results }, i) => reply.content
    .filter(b => b.type === 'toolCall' && b.name === 'bash')
    .map(b => {
      const r = results.find(x => x.toolCallId === b.id);
      return { turn: i+1, command: b.arguments.command, failed: r.isError,
        raw: r.content.map(t => t.text).join('\n') };
    }));
  const stats = arms.map(arm => ({ arm, queries: 0, hits: 0, missing: 0, incomplete: 0, later: 0, added: 0 }));
  for (const call of calls) {
    const { command, raw, turn, failed } = call;
    if (failed || !/^grep\s/.test(command) || !/\s-[ABC]\s*\d/.test(command)) continue;
    const rows = raw.replace(/\n$/, '').split('\n');
    const bytes = Buffer.byteLength(raw);
    if (!rows.every(s => /^\d+[:-]/.test(s) || s === '--') ||
        bytes >= 16384 || rows.length >= 300 || (bytes <= 8192 && rows.length <= 120)) continue;
    const hits = rows.filter(s => /^\d+:/.test(s));
    const stock = compactOutput({ text: raw, is_error: false, exit_code: 0 },
      { max_lines: 120, max_bytes: 8192 });
    for (const row of stats) {
      const content = present(call, { route: 'compact', visible: stock.text }, row.arm);
      const shown = new Set(content.split('\n').map(s => s.replace(/^\[L\d+\] /, '')));
      const missing = hits.filter(hit => !shown.has(hit));
      const later = missing.map(hit => hit.replace(/^\d+:/, '')).filter(s => s.trim().length > 15);
      row.queries++;
      row.hits += hits.length;
      row.missing += missing.length;
      row.incomplete += Number(missing.length > 0);
      row.added += estimateTokens([{content}]) - estimateTokens([{content: stock.text}]);
      row.later += Number(calls.some(c => c.turn > turn && c.turn <= turn + 8 && later.some(s => c.raw.includes(s))));
    }
  }
  for (const row of stats) console.log(name, JSON.stringify(row));
}
