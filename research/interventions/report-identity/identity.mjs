import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { relative, sep } from 'node:path';
import { compact } from '../../../src/harness/compaction.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const ceiling = 256 * 1024;

// In production this association would be made at delivery in session.mjs,
// using only controller metadata, before any transcript edits or shortening.
export function remember(result, stored, raw, scratchDir) {
  const handles = new WeakMap();
  if (stored && result.content[0].text.includes(stored)) {
    const path = relative(scratchDir, stored);
    if (path.startsWith('artifacts' + sep) && !/[\r\n]/.test(stored) && Buffer.byteLength(raw) <= ceiling) {
      handles.set(result, { stored, bytes: Buffer.byteLength(raw), hash: digest(raw), preview: digest(result.content[0].text) });
    }
  }
  return handles;
}

function matches({ stored, bytes, hash }) {
  let fd;
  try {
    if (realpathSync(stored) !== stored) return false;
    fd = openSync(stored, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size !== bytes) return false;
    const data = Buffer.alloc(bytes + 1);
    return readSync(fd, data, 0, data.length, 0) === bytes && digest(data.subarray(0, bytes)) === hash;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function shorten(result, arm, handles) {
  const text = result.content[0].text;
  if (text.trim().length <= 500) return result;
  let label;
  if (arm === 'header') {
    const first = text.split('\n', 1)[0];
    if (first.startsWith('[output stored outside checkout at ')) label = first;
  } else {
    const handle = handles.get(result);
    if (handle && handle.preview === digest(text) && (arm === 'bound' || matches(handle))) {
      label = '[historical capture, ' + handle.bytes + ' bytes] ' + handle.stored;
    }
  }
  if (!label || label.length > 500) return result;
  return { ...result, content: [{ type: 'text', text: label }, ...result.content.slice(1)] };
}

// Offline simulation. Run the original compactor twice rather than copying
// its internals. Never move the cutoff or displace another step for a handle.
export function replay(messages, options, arm, handles) {
  const stock = compact(messages, options);
  if (!stock || arm === 'stock' || !stock.kept) return stock;
  const earlier = messages.length - stock.kept;
  const copy = messages.map((m, i) => i < earlier && m.role === 'toolResult' && m.toolName === 'bash'
    ? shorten(m, arm, handles) : m);
  const trial = compact(copy, options);
  if (!trial || trial.kept !== stock.kept || trial.leftOut !== stock.leftOut) return stock;
  return trial;
}
