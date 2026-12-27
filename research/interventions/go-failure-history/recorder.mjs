// Bounded Go JSON lookback. Store whole records, never fragments. The input
// may contain arbitrary lines, so ignore malformed and oversized records.
export class Recorder {
  constructor(mode) {
    this.keyed = mode !== 'global';
    this.first = mode === 'first';
    this.pending = new Map();
    this.kept = [];
    this.buffer = '';
    this.size = 0;
    this.skip = false;
  }
  push(chunk) {
    let start = 0;
    while (start < chunk.length) {
      const nl = chunk.indexOf('\n', start);
      const end = nl < 0 ? chunk.length : nl;
      if (this.buffer.length + end - start > 2048) this.skip = true;
      if (!this.skip) this.buffer += chunk.slice(start, end);
      if (nl < 0) return;
      if (!this.skip) this.observe(this.buffer);
      this.buffer = '';
      this.skip = false;
      start = nl + 1;
    }
  }
  observe(line) {
    if (!line.startsWith('{')) return;
    let e;
    try { e = JSON.parse(line); } catch { return; }
    if (typeof e?.Package !== 'string' || typeof e.Test !== 'string' || !e.Test) return;
    const id = JSON.stringify([e.Package, e.Test]);
    const key = this.keyed ? id : '';
    let rows = this.pending.get(key) ?? [];
    if (e.Action === 'run') rows = rows.filter(r => r.id !== id);
    if (e.Action === 'output' && typeof e.Output === 'string') {
      if (!this.first || rows.length || /_test\.go:\d+:/.test(e.Output)) {
        rows.push({ id, line });
        while (rows.reduce((n, r) => n + r.line.length + 1, 0) > 2048) {
          if (this.first) rows.pop();
          else rows.shift();
        }
      }
    }
    if (['fail', 'pass', 'skip'].includes(e.Action)) {
      if (e.Action === 'fail') {
        const matching = rows.filter(r => r.id === id).map(r => r.line);
        const group = [...matching, line].join('\n') + '\n';
        if (matching.length && this.size + group.length <= 8192) {
          this.kept.push(group);
          this.size += group.length;
        }
      }
      rows = rows.filter(r => r.id !== id);
    }
    this.pending.delete(key);
    if (rows.length) this.pending.set(key, rows);
    if (this.pending.size > 8) this.pending.delete(this.pending.keys().next().value);
  }
  extra() {
    return this.kept.length ? '\n[Earlier failure records, may repeat]\n' + this.kept.join('') +
      '[End failure records]\n' : '';
  }
}
