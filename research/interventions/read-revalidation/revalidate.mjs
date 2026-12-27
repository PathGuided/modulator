import { execFileSync } from 'node:child_process';
import { constants, closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';

const cap = 8192;

// A single path component and O_NOFOLLOW keep reads inside the worktree.
// Confirm the old result verbatim, so truncated and annotated results abstain.
function stale(cwd, path, text) {
  if (!/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,139}$/.test(path) ||
      !text || text.includes('\0') || Buffer.byteLength(text) > cap) return false;
  let fd;
  try {
    const old = execFileSync('git', ['cat-file', 'blob', 'HEAD:' + path], { cwd, maxBuffer: cap, stdio: 'pipe' });
    if (!old.equals(Buffer.from(text))) return false;
    fd = openSync(join(cwd, path), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > cap) return false;
    const bytes = Buffer.alloc(cap + 1);
    const n = readSync(fd, bytes, 0, bytes.length, 0);
    if (n !== info.size || n !== fstatSync(fd).size) return false;
    const now = bytes.subarray(0, n);
    return !now.includes(0) && !now.equals(old);
  } catch { return false; }
  finally { if (fd !== undefined) closeSync(fd); }
}

export function identify(cwd, messages) {
  const calls = new Map(), results = new Map();
  const unique = (map, id, v) => map.set(id, map.has(id) ? null : v);
  for (const m of messages) {
    if (m.role === 'toolResult') unique(results, m.toolCallId, m);
    if (m.role === 'assistant') {
      for (const block of m.content) if (block.type === 'toolCall') unique(calls, block.id, block);
    }
  }
  const obsolete = new Map();
  let inspected = 0;
  for (const [id, call] of [...calls].reverse()) {
    if (call?.name !== 'read') continue;
    const result = results.get(id);
    if (!result || result.isError || result.toolName !== 'read' || !result.content.length) continue;
    if (result.content.length > 1 && !(result.content.length === 2 && result.content[1].type === 'text' &&
        /^\[harness\] turn \d+ \| context /.test(result.content[1].text))) continue;
    const { path, offset, limit } = call.arguments;
    const [block] = result.content;
    if (typeof path !== 'string' || offset != null || limit != null || block.type !== 'text') continue;
    if (++inspected > 8) break;
    if (stale(cwd, path, block.text)) obsolete.set(id, block.text);
  }
  return obsolete;
}

const label = '[harness at resume] This saved read no longer matches the file on disk.';
export function overlay(messages, obsolete, arm) {
  if (arm === 'stock') return messages;
  return messages.map(m => {
    if (m.role !== 'toolResult' || !obsolete.has(m.toolCallId) ||
        m.content[0]?.text !== obsolete.get(m.toolCallId)) return m;
    const text = arm === 'withdraw' ? label : label + '\n' + m.content[0].text;
    return { ...m, content: [{ type: 'text', text }, ...m.content.slice(1)] };
  });
}
