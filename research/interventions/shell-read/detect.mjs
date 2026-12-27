// Observe only recent native reads in the active context. No paths from Bash.
import { constants, closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';

const cap = 64 * 1024;
function observe(cwd, path) {
  if (!/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,139}$/.test(path)) return null;
  let fd;
  try {
    fd = openSync(join(cwd, path), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > cap) return null;
    const buf = Buffer.alloc(stat.size + 1);
    const size = readSync(fd, buf, 0, buf.length, 0);
    if (size !== stat.size || fstatSync(fd).size !== size) return null;
    const text = buf.toString('utf8', 0, size);
    return text.includes('\0') || text.includes('\uFFFD') ? null : text;
  } catch { return null; }
  finally { if (fd !== undefined) closeSync(fd); }
}

function reads(messages) {
  const calls = new Map(), results = new Map();
  const add = (map, id, value) => map.set(id, map.has(id) ? null : value);
  for (const m of messages) {
    if (m.role === 'assistant') for (const b of m.content) if (b.type === 'toolCall') add(calls, b.id, b);
    if (m.role === 'toolResult') add(results, m.toolCallId, m);
  }
  const out = [];
  for (const [id, call] of calls) {
    const result = results.get(id);
    if (call?.name !== 'read' || result?.toolName !== 'read' || result.isError) continue;
    const { path, limit, offset } = call.arguments;
    const text = result.content[0]?.text;
    if (typeof path !== 'string' || !text || typeof text !== 'string') continue;
    out.push({ id, path, text, offset, limit, whole: limit == null && offset == null });
  }
  return out;
}

export function before(cwd, messages) {
  const recent = reads(messages).slice(-8);
  return recent.map(read => ({ ...read, prior: observe(cwd, read.path) }));
}

const lines = text => text.split(/\r?\n/).filter(line => line.trim().length >= 8);
export const arms = ['stock', 'changed', 'fresh', 'whole', 'visible'];

// A bounded reread can cover every changed position without replacing
// all the original text. Require aligned lines and check the new page.
function covered(prior, now, refreshed) {
  if (!refreshed.length) return false;
  const a = prior.split('\n'), b = now.split('\n');
  if (a.length !== b.length) return false;
  const pages = refreshed.map(r => ({ ...r, rows: r.text.split('\n') }));
  return b.every((line, i) => a[i] === line || pages.some(r => {
    const at = i - ((r.offset ?? 1) - 1);
    return at >= 0 && at < r.limit && r.rows[at] === line;
  }));
}

export function detect(cwd, recent, messages, commandId) {
  const hits = Object.fromEntries(arms.map(arm => [arm, new Set()]));
  const bash = messages.findIndex(m => m.role === 'toolResult' && m.toolCallId === commandId);
  const result = messages[bash];
  if (result?.toolName !== 'bash' || result.isError || result.details?.exitCode !== 0 ||
      result.content[0]?.text !== '(no output)') return hits;
  const current = reads(messages);
  const later = new Set(messages.slice(bash + 1).filter(m => m.role === 'toolResult').map(m => m.toolCallId));
  for (const { path, id, text, whole, prior } of recent) {
    if (!prior || !current.some(r => r.id === id && r.path === path && r.text === text)) continue;
    const now = observe(cwd, path);
    if (now === null || now === prior) continue;
    hits.changed.add(path);
    const refreshed = current.filter(r => later.has(r.id) && r.path === path);
    if (refreshed.some(r => r.whole && r.text === now)) continue;
    hits.fresh.add(path);
    if (whole && prior === text) hits.whole.add(path);
    if (covered(prior, now, refreshed)) continue;
    if (whole && prior === text) {
      hits.visible.add(path);
      continue;
    }
    // Use complete lines, excluding headers, TOC entries and clipped fragments.
    const display = new Set(lines(text)), after = new Set(lines(now));
    if (lines(prior).some(line => display.has(line) && !after.has(line))) hits.visible.add(path);
  }
  return hits;
}

export function suffix(files) {
  return files.size ? '\nEarlier reads may be stale after this command — ' + [...files].sort().join(', ') : '';
}
