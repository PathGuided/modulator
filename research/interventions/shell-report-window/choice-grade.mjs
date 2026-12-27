import { inspect } from './inspect-command.mjs';
import { covers, deliver } from './choice.mjs';

export function grade({ message, finish_reason }, { evidence, preview, stored, path }) {
  if (finish_reason === 'length') return { mark: 'C', kind: 'cutoff' };
  const calls = message?.tool_calls;
  if (!calls?.length || calls[0].function?.name !== 'bash') return { mark: 'I', kind: 'absent' };
  let command;
  try { command = JSON.parse(calls[0].function.arguments).command; } catch {}
  if (typeof command !== 'string') return { mark: 'I', kind: 'absent' };
  const parsed = inspect(command, path, stored);
  if (!parsed) return { mark: 'I', kind: 'unsupported' };
  const { text, pointer } = deliver(parsed.text);
  const hint = preview.match(/^\[Landmark TOC — sed -n '(\d+),(\d+)p'/m);
  return { mark: covers(text, evidence) ? 'P' : 'F', kind: parsed.kind, pointer,
    bytes: Buffer.byteLength(text), matched: Boolean(hint && parsed.kind === 'sed' &&
      parsed.left === Number(hint[1]) && parsed.right === Number(hint[2])) };
}
