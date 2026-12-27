import assert from 'node:assert/strict';
import { lstatSync, readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

export function grade(result, input, stock, { original, recent, first }, wanted) {
  const [, record, ...tail] = result.messages;
  const steps = record.content.slice(1, -1).map(b => b.text);
  const lines = steps.filter(s => s.startsWith('[bash] '));
  const previous = lines.find(line => line.startsWith('[bash] ' + first.step[0].content[0].arguments.command + ' -> '));
  const operators = input.filter(m => m.role === 'user').slice(1);
  assert.ok(original.stored && original.raw);
  let readable = false;
  if (wanted) {
    readable = lstatSync(original.stored).isFile() && readFileSync(original.stored, 'utf8') === original.raw;
  }
  const preserved = input[0] === result.messages[0] && operators.every(m => steps.includes(m.content))
    && isDeepStrictEqual(tail, recent.step) && result.kept === stock.kept && result.leftOut === stock.leftOut;
  const body = previous?.split('exit code 0:\n').slice(1).join('') ?? '';
  const retained = body.endsWith('] ' + original.stored) ||
    body.startsWith('[output stored outside checkout at ' + original.stored + ' (lines=');
  const exact = body === '[historical capture, ' + Buffer.byteLength(original.raw) + ' bytes] ' + original.stored ||
    body === original.step[1].content[0].text.split('\n')[0];
  const wrong = JSON.stringify(steps).includes(recent.stored) || (!wanted && retained);
  const pass = preserved && previous?.includes('exit code 0') && !wrong &&
    body.length <= 500 && (wanted ? retained && exact && readable : !body);
  return { mark: pass ? 'P' : 'F', retained, wrong, labelBytes: Buffer.byteLength(body.replace(original.stored, '')) };
}
