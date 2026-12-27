import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const arms = ['stock','spread','age','linked','changed','observed'];

// Research fixtures only. A flat output and source layout with literal,
// local includes. The probe never reads compiler output bytes.
export function capture(root) {
  const names = readdirSync(root).filter(path => /^[\w-]+\.[cho]$/.test(path));
  if (names.length > 48) return new Map();
  const records = new Map();
  for (const name of names) {
    const path = join(root,name);
    const stat = lstatSync(path,{ bigint: true });
    if (!stat.isFile()) continue;
    const time = stat.mtimeNs;
    if (name.endsWith('.o')) {
      records.set(name,{ time, identity: [time,stat.size,stat.ino].join('/') });
    } else if (stat.size <= 65536n) {
      const bytes = readFileSync(path);
      records.set(name,{
        time,
        digest: createHash('sha256').update(bytes).digest('hex'),
        includes: [...bytes.toString().matchAll(/^\s*#\s*include\s+"([\w-]+\.h)"/gm)].map(m => m[1]),
      });
    }
  }
  return records;
}

function depends(records,source) {
  const seen = new Set();
  function walk(path) {
    for (const child of records.get(path)?.includes ?? []) {
      if (!seen.has(child) && records.has(child)) {
        seen.add(child);
        walk(child);
      }
    }
  }
  walk(source);
  return seen;
}

export function failures(text) {
  const names = new Set();
  for (const line of text.split('\n')) {
    const match = /^not ok\s+\d+\s+(?:[-+]\s+)?(\S.*)$/.exec(line);
    if (match && !/\s#\s*(?:TODO|SKIP)\b/i.test(line)) names.add(match[1]);
  }
  return names;
}

export function observe(before,now,tap) {
  const spread = failures(tap).size >= 4;
  let age = false, linked = false, changed = false;
  const pairs = [];
  if (spread) for (const [object,stat] of now) {
    if (!object.endsWith('.o')) continue;
    const closure = depends(now,object.slice(0,-2) + '.c');
    for (const [name,header] of now) {
      if (!name.endsWith('.h')) continue;
      const newer = header.time > stat.time;
      age ||= newer;
      const suspect = before.has(name) && before.get(name).digest !== header.digest &&
        before.get(object)?.identity === stat.identity;
      changed ||= suspect;
      if (!closure.has(name)) continue;
      linked ||= newer;
      if (suspect) pairs.push([name,object]);
    }
  }
  return { signals: { stock:false, spread, age, linked, changed, observed:pairs.length > 0 }, pairs };
}
