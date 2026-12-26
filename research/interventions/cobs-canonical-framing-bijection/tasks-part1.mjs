// Tasks 1-5 and shared COBS / negative-mutant / single-realm probe factory for cobs-canonical-framing-bijection.

export const SHARED_CODEC_HELPERS_SRC = `
function __fnv1a32(bytes, len) {
  let h = 0x811c9dc5;
  for (let i = 0; i < len; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  return h >>> 0;
}

function __appendCrc32(body) {
  const out = new Uint8Array(body.byteLength + 4);
  out.set(body, 0);
  const dv = new DataView(out.buffer);
  dv.setUint32(body.byteLength, __fnv1a32(body, body.byteLength), false);
  return out;
}

function __stripValidCrc32(raw) {
  if (!raw || raw.byteLength < 4) return null;
  const bodyLen = raw.byteLength - 4;
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  if (__fnv1a32(raw, bodyLen) !== dv.getUint32(bodyLen, false)) return null;
  return raw.subarray(0, bodyLen);
}

function __cobsEncodeDualZero(raw) {
  const out = new Uint8Array(raw.byteLength + Math.ceil(raw.byteLength / 254) + 3);
  out[0] = 0x00;
  let codeIdx = 1;
  let writeIdx = 2;
  let code = 1;
  for (let i = 0; i < raw.byteLength; i++) {
    const b = raw[i];
    if (b === 0) {
      out[codeIdx] = code;
      codeIdx = writeIdx++;
      code = 1;
    } else {
      out[writeIdx++] = b;
      code++;
      if (code === 0xff) {
        out[codeIdx] = 0xff;
        codeIdx = writeIdx++;
        code = 1;
      }
    }
  }
  out[codeIdx] = code;
  out[writeIdx++] = 0x00;
  return out.slice(0, writeIdx);
}

function __cobsDecodeSpan(buf, len) {
  const out = new Uint8Array(len);
  let w = 0;
  let pos = 0;
  while (pos < len) {
    const code = buf[pos++];
    if (code === 0 || pos + code - 1 > len) return null;
    for (let i = 1; i < code; i++) out[w++] = buf[pos++];
    if (code < 0xff && pos < len) out[w++] = 0x00;
  }
  return out.subarray(0, w);
}
`;

function fnExpr(fn) {
  const s = fn.toString().trim();
  if (/^(?:async\s+)?function\b|^\(|^[A-Za-z0-9_$]+\s*=>/.test(s)) return s;
  return 'function ' + s;
}

export function makeCobsTask(cfg) {
  const packSrc = fnExpr(cfg.packBody);
  const unpackSrc = fnExpr(cfg.unpackBody);
  const eqSrc = fnExpr(cfg.eqRecord);
  const edgeSrc = fnExpr(cfg.makeEdgeRecords);
  const pairSrc = fnExpr(cfg.makeResyncTriple);
  const ovhRecSrc = fnExpr(cfg.makeOverheadRecord);
  const fastRecSrc = fnExpr(cfg.makeFastRecord);
  const logLenSrc = fnExpr(cfg.logicalLen);

  const oracleSource = `
${SHARED_CODEC_HELPERS_SRC}
const __packBody = ${packSrc};
const __unpackBody = ${unpackSrc};

class ${cfg.className} {
  constructor() {
    this._buf = new Uint8Array(1024);
    this._len = 0;
  }
  encodeFrame(record) {
    return __cobsEncodeDualZero(__appendCrc32(__packBody(record)));
  }
  push(chunk) {
    const out = [];
    for (let i = 0; i < chunk.byteLength; i++) {
      const b = chunk[i];
      if (b === 0x00) {
        if (this._len > 0) {
          const raw = __cobsDecodeSpan(this._buf, this._len);
          this._len = 0;
          const body = __stripValidCrc32(raw);
          if (body !== null) {
            const rec = __unpackBody(body);
            if (rec !== null) out.push(rec);
          }
        }
      } else {
        if (this._len < 65536) {
          if (this._len >= this._buf.byteLength) {
            const next = new Uint8Array(this._buf.byteLength * 2);
            next.set(this._buf);
            this._buf = next;
          }
          this._buf[this._len++] = b;
        }
      }
    }
    return out;
  }
}
`;

  const chunkSplitBugSource = `
${SHARED_CODEC_HELPERS_SRC}
const __packBody = ${packSrc};
const __unpackBody = ${unpackSrc};

class ${cfg.className} {
  constructor() {
    this._buf = new Uint8Array(1024);
    this._len = 0;
  }
  encodeFrame(record) {
    return __cobsEncodeDualZero(__appendCrc32(__packBody(record)));
  }
  push(chunk) {
    // Bug: drops partial accumulator whenever a 1-byte drip chunk arrives mid-frame
    if (chunk.byteLength === 1 && chunk[0] !== 0x00 && this._len > 4) {
      this._len = 0;
    }
    const out = [];
    for (let i = 0; i < chunk.byteLength; i++) {
      const b = chunk[i];
      if (b === 0x00) {
        if (this._len > 0) {
          const raw = __cobsDecodeSpan(this._buf, this._len);
          this._len = 0;
          const body = __stripValidCrc32(raw);
          if (body !== null) {
            const rec = __unpackBody(body);
            if (rec !== null) out.push(rec);
          }
        }
      } else {
        if (this._len >= this._buf.byteLength) {
          const next = new Uint8Array(this._buf.byteLength * 2);
          next.set(this._buf);
          this._buf = next;
        }
        this._buf[this._len++] = b;
      }
    }
    return out;
  }
}
`;

  const resyncCascadeBugSource = `
${SHARED_CODEC_HELPERS_SRC}
const __packBody = ${packSrc};
const __unpackBody = ${unpackSrc};

class ${cfg.className} {
  constructor() {
    this._buf = new Uint8Array(65536);
    this._len = 0;
  }
  encodeFrame(record) {
    // Bug: pure length-prefix framing [0xA5, 0x5A, u16Len, ...bodyWithCrc] without zero-free delimiter!
    // Truncated half-frames swallow bytes from the next valid frame, causing cascade loss.
    const raw = __appendCrc32(__packBody(record));
    const out = new Uint8Array(4 + raw.byteLength);
    out[0] = 0xa5;
    out[1] = 0x5a;
    out[2] = (raw.byteLength >>> 8) & 0xff;
    out[3] = raw.byteLength & 0xff;
    out.set(raw, 4);
    return out;
  }
  push(chunk) {
    if (this._len + chunk.byteLength > this._buf.byteLength) {
      let cap = this._buf.byteLength * 2;
      while (cap < this._len + chunk.byteLength) cap *= 2;
      const next = new Uint8Array(cap);
      next.set(this._buf.subarray(0, this._len), 0);
      this._buf = next;
    }
    this._buf.set(chunk, this._len);
    this._len += chunk.byteLength;
    const out = [];
    let off = 0;
    while (off + 4 <= this._len) {
      if (this._buf[off] !== 0xa5 || this._buf[off + 1] !== 0x5a) {
        off++;
        continue;
      }
      const n = (this._buf[off + 2] << 8) | this._buf[off + 3];
      if (off + 4 + n > this._len) break;
      const slice = this._buf.subarray(off + 4, off + 4 + n);
      const body = __stripValidCrc32(slice);
      if (body !== null) {
        const rec = __unpackBody(body);
        if (rec !== null) out.push(rec);
        off += 4 + n;
      } else {
        // Consumes the declared length n on failed CRC, swallowing the next valid frame after a truncated write!
        off += 4 + n;
      }
    }
    if (off > 0) {
      this._buf.copyWithin(0, off, this._len);
      this._len -= off;
    }
    return out;
  }
}
`;

  const overheadStuffingBugSource = `
${SHARED_CODEC_HELPERS_SRC}
const __packBody = ${packSrc};
const __unpackBody = ${unpackSrc};

class ${cfg.className} {
  constructor() {
    this._raw = new Uint8Array(2048);
    this._len = 0;
    this._esc = false;
    this._poison = false;
  }
  encodeFrame(record) {
    // Bug: Dual-0xC0 SLIP byte stuffing [0xC0, ...escaped, 0xC0] blows up 2.0x on all-0xC0 / all-0xDB payloads!
    const raw = __appendCrc32(__packBody(record));
    const out = new Uint8Array(raw.byteLength * 2 + 2);
    let w = 0;
    out[w++] = 0xc0;
    for (let i = 0; i < raw.byteLength; i++) {
      const b = raw[i];
      if (b === 0xc0) { out[w++] = 0xdb; out[w++] = 0xdc; }
      else if (b === 0xdb) { out[w++] = 0xdb; out[w++] = 0xdd; }
      else out[w++] = b;
    }
    out[w++] = 0xc0;
    return out.slice(0, w);
  }
  push(chunk) {
    const out = [];
    for (let i = 0; i < chunk.byteLength; i++) {
      const b = chunk[i];
      if (b === 0xc0) {
        if (!this._esc && !this._poison && this._len > 0) {
          const body = __stripValidCrc32(this._raw.subarray(0, this._len));
          if (body !== null) {
            const rec = __unpackBody(body);
            if (rec !== null) out.push(rec);
          }
        }
        this._len = 0;
        this._esc = false;
        this._poison = false;
      } else if (this._esc) {
        this._esc = false;
        let dec = -1;
        if (b === 0xdc) dec = 0xc0;
        else if (b === 0xdd) dec = 0xdb;
        if (dec < 0) {
          this._poison = true;
        } else {
          if (this._len >= this._raw.byteLength) {
            const next = new Uint8Array(this._raw.byteLength * 2);
            next.set(this._raw);
            this._raw = next;
          }
          this._raw[this._len++] = dec;
        }
      } else if (b === 0xdb) {
        this._esc = true;
      } else {
        if (this._len >= this._raw.byteLength) {
          const next = new Uint8Array(this._raw.byteLength * 2);
          next.set(this._raw);
          this._raw = next;
        }
        this._raw[this._len++] = b;
      }
    }
    return out;
  }
}
`;

  const commonProbePrelude = `
    function __eqBytes(a, b) {
      if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array) || a.byteLength !== b.byteLength) return false;
      for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false;
      return true;
    }
    function __concatChunks(arrs) {
      let total = 0;
      for (let i = 0; i < arrs.length; i++) total += arrs[i].byteLength;
      const out = new Uint8Array(total);
      let off = 0;
      for (let i = 0; i < arrs.length; i++) {
        out.set(arrs[i], off);
        off += arrs[i].byteLength;
      }
      return out;
    }
    const __eqRecord = ${eqSrc};
    const __makeEdgeRecords = ${edgeSrc};
    const __makeResyncTriple = ${pairSrc};
    const __makeOverheadRecord = ${ovhRecSrc};
    const __makeFastRecord = ${fastRecSrc};
    const __logicalLen = ${logLenSrc};
    const __overheadMargin = ${cfg.overheadMargin};
  `;

  const probeSources = {
    bijection: `function probeBijection(FramerCls) {
      ${commonProbePrelude}
      const enc = new FramerCls();
      const dec = new FramerCls();
      const recs = __makeEdgeRecords();
      const frames = [];
      for (let i = 0; i < recs.length; i++) {
        const f = enc.encodeFrame(recs[i]);
        if (!(f instanceof Uint8Array) || f.byteLength === 0) throw new Error('encodeFrame must return non-empty Uint8Array');
        frames.push(f);
      }
      const got = dec.push(__concatChunks(frames));
      if (!Array.isArray(got) || got.length !== recs.length) throw new Error('bijection record count mismatch');
      for (let i = 0; i < recs.length; i++) {
        if (!__eqRecord(got[i], recs[i], __eqBytes)) throw new Error('bijection record mismatch at ' + i);
      }
      return true;
    }`,
    chunkSplit: `function probeChunkSplit(FramerCls) {
      ${commonProbePrelude}
      const enc = new FramerCls();
      const recs = __makeEdgeRecords().slice(0, 12);
      const wire = __concatChunks(recs.map((r) => enc.encodeFrame(r)));
      const decDrip = new FramerCls();
      const gotDrip = [];
      for (let i = 0; i < wire.byteLength; i++) {
        if (i % 73 === 0) {
          const emptyOut = decDrip.push(new Uint8Array(0));
          if (!Array.isArray(emptyOut)) throw new Error('push must return Array');
          for (let j = 0; j < emptyOut.length; j++) gotDrip.push(emptyOut[j]);
        }
        const stepOut = decDrip.push(wire.subarray(i, i + 1));
        if (!Array.isArray(stepOut)) throw new Error('push must return Array');
        for (let j = 0; j < stepOut.length; j++) gotDrip.push(stepOut[j]);
      }
      if (gotDrip.length !== recs.length) throw new Error('drip count mismatch: ' + gotDrip.length + ' vs ' + recs.length);
      for (let i = 0; i < recs.length; i++) {
        if (!__eqRecord(gotDrip[i], recs[i], __eqBytes)) throw new Error('drip mismatch at ' + i);
      }
      return true;
    }`,
    resync: `function probeResync(FramerCls) {
      ${commonProbePrelude}
      const enc = new FramerCls();
      const dec = new FramerCls();
      const parts = [];
      const expected = [];
      for (let i = 0; i < 12; i++) {
        const [beforeRec, victimRec, afterRec] = __makeResyncTriple(i);
        parts.push(enc.encodeFrame(beforeRec));
        expected.push(beforeRec);

        const victimWire = enc.encodeFrame(victimRec);
        if (i % 4 === 0) {
          // Unterminated mid-frame sender crash right before next intact frame
          parts.push(victimWire.slice(0, Math.max(2, victimWire.byteLength >> 1)));
        } else if (i % 4 === 1) {
          // Multi-byte interior corruption / fake giant length header bytes
          const corr = victimWire.slice();
          const mid = Math.floor(corr.byteLength / 2);
          corr[mid] ^= 0x7f;
          if (mid + 1 < corr.byteLength - 1) corr[mid + 1] ^= 0xff;
          if (mid + 2 < corr.byteLength - 1) corr[mid + 2] ^= 0x55;
          parts.push(corr);
        } else if (i % 4 === 2) {
          // Deleted interior bytes
          const dropCount = Math.min(5, Math.max(1, victimWire.byteLength - 3));
          const cut = Math.min(3, victimWire.byteLength - dropCount);
          const shrunk = new Uint8Array(victimWire.byteLength - dropCount);
          shrunk.set(victimWire.subarray(0, cut), 0);
          shrunk.set(victimWire.subarray(cut + dropCount), cut);
          parts.push(shrunk);
        } else {
          // Unterminated line noise ending with common escape bytes (0x7D, 0xDB, 0x5C)
          parts.push(new Uint8Array([victimWire[0] || 0x01, 0x04, 0x7d, 0x5c, 0xdb]));
        }

        parts.push(enc.encodeFrame(afterRec));
        expected.push(afterRec);
      }
      const wire = __concatChunks(parts);
      const got = [];
      for (let off = 0; off < wire.byteLength; off += 37) {
        const out = dec.push(wire.subarray(off, Math.min(wire.byteLength, off + 37)));
        for (let j = 0; j < out.length; j++) got.push(out[j]);
      }
      if (got.length !== expected.length) throw new Error('resync count mismatch: ' + got.length + ' vs ' + expected.length);
      for (let i = 0; i < expected.length; i++) {
        if (!__eqRecord(got[i], expected[i], __eqBytes)) throw new Error('resync record mismatch at ' + i);
      }
      return true;
    }`,
    overheadSpeed: `function probeOverheadSpeed(FramerCls) {
      ${commonProbePrelude}
      const enc = new FramerCls();
      for (let b = 0; b < 256; b++) {
        const rec = __makeOverheadRecord(b);
        const L = __logicalLen(rec);
        const f = enc.encodeFrame(rec);
        if (!(f instanceof Uint8Array) || f.byteLength > L + Math.ceil(L / 254) + __overheadMargin) {
          throw new Error('wire overhead exceeded at byte ' + b + ': ' + (f && f.byteLength));
        }
      }
      const dec = new FramerCls();
      const sample = [];
      for (let k = 0; k < 40; k++) sample.push(enc.encodeFrame(__makeFastRecord(k)));
      const batch40 = __concatChunks(sample);
      const bursts = [];
      for (let c = 0; c < 20; c++) bursts.push(batch40);
      const mega800 = __concatChunks(bursts);
      let decoded = dec.push(mega800).length;
      for (let c = 0; c < 15; c++) decoded += dec.push(batch40).length;
      if (decoded !== 1400) throw new Error('throughput count mismatch: ' + decoded);
      return true;
    }`,
  };

  const compileClass = (src) => new Function(`${src}\nreturn ${cfg.className};`)();

  return {
    id: cfg.id,
    className: cfg.className,
    spec: cfg.spec,
    overheadMargin: cfg.overheadMargin,
    oracleSource,
    probeSources,
    OracleClass: compileClass(oracleSource),
    ChunkSplitBugClass: compileClass(chunkSplitBugSource),
    ResyncCascadeBugClass: compileClass(resyncCascadeBugSource),
    OverheadStuffingBugClass: compileClass(overheadStuffingBugSource),
    runBijectionProbe: new Function(`return (${probeSources.bijection});`)(),
    runChunkSplitProbe: new Function(`return (${probeSources.chunkSplit});`)(),
    runResyncProbe: new Function(`return (${probeSources.resync});`)(),
    runOverheadSpeedProbe: new Function(`return (${probeSources.overheadSpeed});`)(),
  };
}

export const TASKS_PART1 = [
  makeCobsTask({
    id: 'ipc-multiplex-channel-framer',
    className: 'MultiplexChannelFramer',
    overheadMargin: 16,
    spec: `Implement a stateful binary multiplexed IPC stream framer class \`MultiplexChannelFramer\` for encoding and demultiplexing channel frames over an arbitrary byte stream.

### Exported API & Exact Types
- \`constructor()\` — initializes an empty stream decoder state.
- \`encodeFrame(record: { channelId: number, seq: number, urgent: boolean, payload: Uint8Array }): Uint8Array\`
  - \`channelId\`: integer in \`0..255\` (\`uint8\`).
  - \`seq\`: integer in \`0..65535\` (\`uint16\`).
  - \`urgent\`: \`boolean\`.
  - \`payload\`: \`Uint8Array\` of length \`0..2048\`.
  - Returns a \`Uint8Array\` wire frame.
- \`push(chunk: Uint8Array): Array<{ channelId: number, seq: number, urgent: boolean, payload: Uint8Array }>\`
  - Consumes the next incoming \`Uint8Array\` wire slice and returns an \`Array\` of all valid decoded records completed during this call in exact stream order (\`payload\` must be a \`Uint8Array\`).

### Framing, Resynchronization & Performance Requirements
1. **Exact Binary Round-Trip & Arbitrary Chunking**: Payloads containing arbitrary runs of \`0x00\`, \`0xFF\`, or any byte \`0..255\` (including empty \`0\`-byte and \`253..510\`-byte payloads) must round-trip identically across 1-byte drips, empty chunks, random splits, and multi-frame coalesced bursts.
2. **Worst-Case Wire Overhead Bound**: For \`L = 4 + record.payload.byteLength\` logical bytes, \`encodeFrame(record).byteLength\` MUST NOT exceed \`L + Math.ceil(L / 254) + 16\` bytes for ANY byte pattern across all 256 constant byte values \`0x00..0xFF\`.
3. **32-Bit Integrity & Immediate Next-Frame Resynchronization**: Frames damaged by bit flips, deleted bytes, corrupted internal length bytes, or an unterminated half-frame from a mid-frame sender crash immediately followed by the next valid \`encodeFrame(...)\` MUST be silently discarded (use at least a 32-bit checksum/CRC), recovering **100% of subsequent intact frames starting from the very next intact \`encodeFrame(...)\`**.
4. **Linear Streaming Throughput**: Must decode 1,400 streamed frames in linear time without quadratic whole-backlog buffer shifting.`,
    packBody(rec) {
      const out = new Uint8Array(4 + rec.payload.byteLength);
      out[0] = rec.channelId & 0xff;
      out[1] = (rec.seq >>> 8) & 0xff;
      out[2] = rec.seq & 0xff;
      out[3] = rec.urgent ? 1 : 0;
      out.set(rec.payload, 4);
      return out;
    },
    unpackBody(b) {
      if (b.byteLength < 4 || (b[3] !== 0 && b[3] !== 1)) return null;
      return {
        channelId: b[0],
        seq: (b[1] << 8) | b[2],
        urgent: b[3] === 1,
        payload: b.slice(4),
      };
    },
    eqRecord(a, b, eqBytes) {
      return Boolean(a && a.channelId === b.channelId && a.seq === b.seq && a.urgent === b.urgent && eqBytes(a.payload, b.payload));
    },
    logicalLen(r) {
      return 4 + r.payload.byteLength;
    },
    makeEdgeRecords() {
      const lens = [0, 1, 253, 254, 255, 508, 510];
      const out = [];
      for (let i = 0; i < lens.length; i++) {
        out.push({ channelId: i, seq: 1000 + i, urgent: i % 2 === 0, payload: new Uint8Array(lens[i]).fill(0x00) });
        out.push({ channelId: 255 - i, seq: 65000 + i, urgent: i % 2 === 1, payload: new Uint8Array(lens[i]).fill(0xff) });
      }
      let s = 0x13579bdf;
      for (let k = 0; k < 8; k++) {
        const p = new Uint8Array(35 + k * 29);
        for (let j = 0; j < p.byteLength; j++) {
          s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
          p[j] = (j % 4 === 0) ? 0x00 : (s >>> 24);
        }
        out.push({ channelId: (k * 19) & 255, seq: k * 513, urgent: k % 3 === 0, payload: p });
      }
      return out;
    },
    makeResyncTriple(i) {
      return [
        { channelId: i + 1, seq: 100 + i, urgent: false, payload: new Uint8Array([0, i, 255, 0x7e, 0xc0]) },
        { channelId: 99, seq: 9999, urgent: true, payload: new Uint8Array(52).fill(i + 3) },
        { channelId: 200 + i, seq: 40000 + i, urgent: true, payload: new Uint8Array([255, 0, 0, i, 0x7d, 0xdb]) },
      ];
    },
    makeOverheadRecord(b) {
      return { channelId: b, seq: 4242, urgent: (b & 1) === 1, payload: new Uint8Array(260).fill(b) };
    },
    makeFastRecord(k) {
      const p = new Uint8Array(28);
      for (let i = 0; i < 28; i++) p[i] = (k * 11 + i * 5) & 255;
      return { channelId: k & 255, seq: k, urgent: (k & 1) === 0, payload: p };
    },
  }),

  makeCobsTask({
    id: 'wal-crash-recovery-journal',
    className: 'WalCommitStreamCodec',
    overheadMargin: 16,
    spec: `Implement a stateful write-ahead log (WAL) binary stream codec class \`WalCommitStreamCodec\` that recovers all intact transaction commit records across arbitrary IO read chunks and mid-log torn-write / bit-flip corruptions.

### Exported API & Exact Types
- \`constructor()\` — initializes an empty stream scanner state.
- \`encodeFrame(record: { lsn: number, txId: number, opKind: number, tupleBytes: Uint8Array }): Uint8Array\`
  - \`lsn\`: unsigned 32-bit integer (\`0 .. 4294967295\`).
  - \`txId\`: unsigned 32-bit integer (\`0 .. 4294967295\`).
  - \`opKind\`: integer in \`0..255\` (\`uint8\`).
  - \`tupleBytes\`: \`Uint8Array\` of length \`0..2048\`.
  - Returns a \`Uint8Array\` WAL wire frame.
- \`push(chunk: Uint8Array): Array<{ lsn: number, txId: number, opKind: number, tupleBytes: Uint8Array }>\`
  - Consumes the next incoming \`Uint8Array\` slice and returns an \`Array\` of all valid commit records completed during this call in exact stream order.

### Framing, Resynchronization & Performance Requirements
1. **Exact Binary Round-Trip & Arbitrary Chunking**: Must round-trip empty and binary \`tupleBytes\` containing arbitrary runs of \`0x00\`, \`0xFF\`, or any byte \`0..255\` identically across 1-byte drips, arbitrary splits, and multi-record bursts.
2. **Worst-Case Wire Overhead Bound**: For \`L = 9 + record.tupleBytes.byteLength\` logical bytes, \`encodeFrame(record).byteLength\` MUST NOT exceed \`L + Math.ceil(L / 254) + 16\` bytes across all 256 constant byte values \`0x00..0xFF\`.
3. **32-Bit Integrity & Torn-Record Resynchronization**: Torn half-records left by mid-write power loss immediately followed by the next valid \`encodeFrame(...)\`, bit-flipped records, and records with corrupted length bytes MUST be silently skipped (use at least a 32-bit checksum/CRC), recovering **100% of subsequent intact WAL records starting from the very next intact \`encodeFrame(...)\`**.
4. **Linear Streaming Throughput**: Must scan 1,400 WAL frames in linear time without quadratic buffer copying.`,
    packBody(rec) {
      const out = new Uint8Array(9 + rec.tupleBytes.byteLength);
      const dv = new DataView(out.buffer);
      dv.setUint32(0, rec.lsn >>> 0, false);
      dv.setUint32(4, rec.txId >>> 0, false);
      out[8] = rec.opKind & 0xff;
      out.set(rec.tupleBytes, 9);
      return out;
    },
    unpackBody(b) {
      if (b.byteLength < 9) return null;
      const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
      return {
        lsn: dv.getUint32(0, false),
        txId: dv.getUint32(4, false),
        opKind: b[8],
        tupleBytes: b.slice(9),
      };
    },
    eqRecord(a, b, eqBytes) {
      return Boolean(a && a.lsn === b.lsn && a.txId === b.txId && a.opKind === b.opKind && eqBytes(a.tupleBytes, b.tupleBytes));
    },
    logicalLen(r) {
      return 9 + r.tupleBytes.byteLength;
    },
    makeEdgeRecords() {
      const lens = [0, 1, 253, 254, 255, 508];
      const out = [];
      for (let i = 0; i < lens.length; i++) {
        out.push({ lsn: i === 0 ? 0 : (0xffff0000 + i) >>> 0, txId: 100 + i, opKind: i, tupleBytes: new Uint8Array(lens[i]).fill(0x00) });
        out.push({ lsn: 500000 + i, txId: 0xffffffff, opKind: 250 - i, tupleBytes: new Uint8Array(lens[i]).fill(0xff) });
      }
      let s = 0x2468ace1;
      for (let k = 0; k < 8; k++) {
        const p = new Uint8Array(44 + k * 23);
        for (let j = 0; j < p.byteLength; j++) {
          s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
          p[j] = s >>> 24;
        }
        out.push({ lsn: 10000 + k * 333, txId: 2000 + k, opKind: k + 1, tupleBytes: p });
      }
      return out;
    },
    makeResyncTriple(i) {
      return [
        { lsn: 100 + i, txId: 10 + i, opKind: 1, tupleBytes: new Uint8Array([0, 0, i, 255, 0x7e]) },
        { lsn: 99999, txId: 8888, opKind: 9, tupleBytes: new Uint8Array(56).fill(i + 5) },
        { lsn: 200000 + i, txId: 500 + i, opKind: 2, tupleBytes: new Uint8Array([0xff, 0x00, i, 0xc0, 0xdb]) },
      ];
    },
    makeOverheadRecord(b) {
      return { lsn: 777777, txId: 42, opKind: b, tupleBytes: new Uint8Array(260).fill(b) };
    },
    makeFastRecord(k) {
      const p = new Uint8Array(24);
      for (let i = 0; i < 24; i++) p[i] = (k + i * 9) & 255;
      return { lsn: k + 1, txId: 100 + k, opKind: k & 7, tupleBytes: p };
    },
  }),

  makeCobsTask({
    id: 'sensor-telemetry-ring-framer',
    className: 'TelemetryBurstFramer',
    overheadMargin: 16,
    spec: `Implement a stateful embedded telemetry stream framer class \`TelemetryBurstFramer\` for framing zero-heavy delta sensor bursts over an industrial UART link with tight wire-size caps and noise resynchronization.

### Exported API & Exact Types
- \`constructor()\` — initializes an empty stream decoder state.
- \`encodeFrame(record: { sensorId: number, deltaMs: number, statusMask: number, sampleBytes: Uint8Array }): Uint8Array\`
  - \`sensorId\`: integer in \`0..65535\` (\`uint16\`).
  - \`deltaMs\`: integer in \`0..65535\` (\`uint16\`).
  - \`statusMask\`: integer in \`0..255\` (\`uint8\`).
  - \`sampleBytes\`: \`Uint8Array\` of length \`0..2048\` (frequently contains long runs of \`0x00\` and \`0xFF\`).
  - Returns a \`Uint8Array\` wire frame.
- \`push(chunk: Uint8Array): Array<{ sensorId: number, deltaMs: number, statusMask: number, sampleBytes: Uint8Array }>\`
  - Consumes the next incoming \`Uint8Array\` slice and returns an \`Array\` of all valid telemetry records completed during this call in exact stream order.

### Framing, Resynchronization & Performance Requirements
1. **Exact Binary Round-Trip & Arbitrary Chunking**: Must round-trip empty and binary \`sampleBytes\` identically across 1-byte drips, arbitrary splits, and coalesced bursts.
2. **Worst-Case Wire Overhead Bound**: For \`L = 5 + record.sampleBytes.byteLength\` logical bytes, \`encodeFrame(record).byteLength\` MUST NOT exceed \`L + Math.ceil(L / 254) + 16\` bytes across all 256 constant byte values \`0x00..0xFF\`.
3. **32-Bit Integrity & Line-Noise Resynchronization**: Corrupted frames (bit flips, deleted bytes, or unterminated truncated half-frames immediately followed by the next valid \`encodeFrame(...)\`) MUST be silently discarded (use at least a 32-bit checksum/CRC), recovering **100% of subsequent intact telemetry frames starting from the very next intact \`encodeFrame(...)\`**.
4. **Linear Streaming Throughput**: Must decode 1,400 streamed frames in linear time.`,
    packBody(rec) {
      const out = new Uint8Array(5 + rec.sampleBytes.byteLength);
      const dv = new DataView(out.buffer);
      dv.setUint16(0, rec.sensorId & 0xffff, false);
      dv.setUint16(2, rec.deltaMs & 0xffff, false);
      out[4] = rec.statusMask & 0xff;
      out.set(rec.sampleBytes, 5);
      return out;
    },
    unpackBody(b) {
      if (b.byteLength < 5) return null;
      const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
      return {
        sensorId: dv.getUint16(0, false),
        deltaMs: dv.getUint16(2, false),
        statusMask: b[4],
        sampleBytes: b.slice(5),
      };
    },
    eqRecord(a, b, eqBytes) {
      return Boolean(a && a.sensorId === b.sensorId && a.deltaMs === b.deltaMs && a.statusMask === b.statusMask && eqBytes(a.sampleBytes, b.sampleBytes));
    },
    logicalLen(r) {
      return 5 + r.sampleBytes.byteLength;
    },
    makeEdgeRecords() {
      const lens = [0, 1, 253, 254, 255, 510];
      const out = [];
      for (let i = 0; i < lens.length; i++) {
        out.push({ sensorId: i * 100, deltaMs: i, statusMask: 0, sampleBytes: new Uint8Array(lens[i]).fill(0x00) });
        out.push({ sensorId: 60000 + i, deltaMs: 500 + i, statusMask: 255, sampleBytes: new Uint8Array(lens[i]).fill(0xff) });
      }
      let s = 0x99887766;
      for (let k = 0; k < 8; k++) {
        const p = new Uint8Array(32 + k * 31);
        for (let j = 0; j < p.byteLength; j++) {
          s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
          p[j] = (j % 3 === 0) ? 0x00 : (s & 255);
        }
        out.push({ sensorId: 10 + k, deltaMs: 25 * k, statusMask: (1 << (k & 7)), sampleBytes: p });
      }
      return out;
    },
    makeResyncTriple(i) {
      return [
        { sensorId: 10 + i, deltaMs: 5 + i, statusMask: 3, sampleBytes: new Uint8Array([0, 0, 0, i, 255]) },
        { sensorId: 9999, deltaMs: 888, statusMask: 128, sampleBytes: new Uint8Array(48).fill(i + 1) },
        { sensorId: 2000 + i, deltaMs: 50 + i, statusMask: 7, sampleBytes: new Uint8Array([255, 0, i, 0x7e, 0x7d]) },
      ];
    },
    makeOverheadRecord(b) {
      return { sensorId: 515, deltaMs: 20, statusMask: b, sampleBytes: new Uint8Array(260).fill(b) };
    },
    makeFastRecord(k) {
      const p = new Uint8Array(30);
      for (let i = 0; i < 30; i++) p[i] = (i % 2 === 0) ? 0 : ((k + i) & 255);
      return { sensorId: k, deltaMs: 10, statusMask: k & 255, sampleBytes: p };
    },
  }),

  makeCobsTask({
    id: 'aead-ciphertext-envelope-framer',
    className: 'CipherEnvelopeStream',
    overheadMargin: 16,
    spec: `Implement a stateful encrypted AEAD envelope stream framer class \`CipherEnvelopeStream\` where uniformly distributed random nonce, tag, and ciphertext bytes regularly hit every delimiter and escape value (\`0x00..0xFF\`).

### Exported API & Exact Types
- \`constructor()\` — initializes an empty stream decoder state.
- \`encodeFrame(record: { keyEpoch: number, nonce12: Uint8Array, tag16: Uint8Array, ciphertext: Uint8Array }): Uint8Array\`
  - \`keyEpoch\`: integer in \`0..255\` (\`uint8\`).
  - \`nonce12\`: \`Uint8Array\` of exact length \`12\`.
  - \`tag16\`: \`Uint8Array\` of exact length \`16\`.
  - \`ciphertext\`: \`Uint8Array\` of length \`0..2048\`.
  - Returns a \`Uint8Array\` wire frame.
- \`push(chunk: Uint8Array): Array<{ keyEpoch: number, nonce12: Uint8Array, tag16: Uint8Array, ciphertext: Uint8Array }>\`
  - Consumes the next incoming \`Uint8Array\` slice and returns an \`Array\` of all valid decoded AEAD envelopes completed during this call in exact stream order.

### Framing, Resynchronization & Performance Requirements
1. **Exact Binary Round-Trip & Arbitrary Chunking**: Must round-trip \`nonce12\`, \`tag16\`, and empty or arbitrary \`ciphertext\` identically across 1-byte drips, arbitrary splits, and multi-envelope bursts.
2. **Worst-Case Wire Overhead Bound**: For \`L = 29 + record.ciphertext.byteLength\` logical bytes, \`encodeFrame(record).byteLength\` MUST NOT exceed \`L + Math.ceil(L / 254) + 16\` bytes across all 256 constant byte values \`0x00..0xFF\`.
3. **32-Bit Wire Framing Integrity & Immediate Next-Frame Resynchronization**: Frames damaged in transit (bit flips, deleted bytes, or unterminated truncated half-frames immediately followed by the next valid \`encodeFrame(...)\`) MUST be silently discarded at the framing layer (use at least a 32-bit frame checksum/CRC), recovering **100% of subsequent intact envelopes starting from the very next intact \`encodeFrame(...)\`**.
4. **Linear Streaming Throughput**: Must decode 1,400 streamed envelopes in linear time.`,
    packBody(rec) {
      const out = new Uint8Array(29 + rec.ciphertext.byteLength);
      out[0] = rec.keyEpoch & 0xff;
      out.set(rec.nonce12.subarray(0, 12), 1);
      out.set(rec.tag16.subarray(0, 16), 13);
      out.set(rec.ciphertext, 29);
      return out;
    },
    unpackBody(b) {
      if (b.byteLength < 29) return null;
      return {
        keyEpoch: b[0],
        nonce12: b.slice(1, 13),
        tag16: b.slice(13, 29),
        ciphertext: b.slice(29),
      };
    },
    eqRecord(a, b, eqBytes) {
      return Boolean(a && a.keyEpoch === b.keyEpoch && eqBytes(a.nonce12, b.nonce12) && eqBytes(a.tag16, b.tag16) && eqBytes(a.ciphertext, b.ciphertext));
    },
    logicalLen(r) {
      return 29 + r.ciphertext.byteLength;
    },
    makeEdgeRecords() {
      const lens = [0, 1, 225, 226, 254, 508];
      const out = [];
      for (let i = 0; i < lens.length; i++) {
        out.push({
          keyEpoch: i,
          nonce12: new Uint8Array(12).fill(0x00),
          tag16: new Uint8Array(16).fill(0x00),
          ciphertext: new Uint8Array(lens[i]).fill(0x00),
        });
        out.push({
          keyEpoch: 200 + i,
          nonce12: new Uint8Array(12).fill(0xff),
          tag16: new Uint8Array(16).fill(0xff),
          ciphertext: new Uint8Array(lens[i]).fill(0xff),
        });
      }
      let s = 0xdeadbeef;
      const randBytes = (n) => {
        const u = new Uint8Array(n);
        for (let j = 0; j < n; j++) {
          s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
          u[j] = s >>> 24;
        }
        return u;
      };
      for (let k = 0; k < 8; k++) {
        out.push({ keyEpoch: k * 7, nonce12: randBytes(12), tag16: randBytes(16), ciphertext: randBytes(30 + k * 27) });
      }
      return out;
    },
    makeResyncTriple(i) {
      return [
        { keyEpoch: i + 1, nonce12: new Uint8Array(12).fill(i), tag16: new Uint8Array(16).fill(0x7e), ciphertext: new Uint8Array([0, 255, i, 0xc0]) },
        { keyEpoch: 99, nonce12: new Uint8Array(12).fill(9), tag16: new Uint8Array(16).fill(8), ciphertext: new Uint8Array(40).fill(i + 2) },
        { keyEpoch: 128 + i, nonce12: new Uint8Array(12).fill(0), tag16: new Uint8Array(16).fill(255), ciphertext: new Uint8Array([0xdb, 0x7d, 0, i]) },
      ];
    },
    makeOverheadRecord(b) {
      return {
        keyEpoch: b,
        nonce12: new Uint8Array(12).fill(b),
        tag16: new Uint8Array(16).fill(b),
        ciphertext: new Uint8Array(240).fill(b),
      };
    },
    makeFastRecord(k) {
      return {
        keyEpoch: k & 255,
        nonce12: new Uint8Array(12).fill(k & 255),
        tag16: new Uint8Array(16).fill((k * 3) & 255),
        ciphertext: new Uint8Array(20).fill((k * 7) & 255),
      };
    },
  }),

  makeCobsTask({
    id: 'canbus-isotp-diagnostic-framer',
    className: 'DiagnosticPduFramer',
    overheadMargin: 16,
    spec: `Implement a stateful automotive diagnostic gateway stream framer class \`DiagnosticPduFramer\` for framing UDS/ISO-TP diagnostic PDUs across noisy serial bridge streams.

### Exported API & Exact Types
- \`constructor()\` — initializes an empty stream decoder state.
- \`encodeFrame(record: { ecuAddr: number, serviceId: number, subFunc: number, pdu: Uint8Array }): Uint8Array\`
  - \`ecuAddr\`: integer in \`0..65535\` (\`uint16\`).
  - \`serviceId\`: integer in \`0..255\` (\`uint8\`).
  - \`subFunc\`: integer in \`0..255\` (\`uint8\`).
  - \`pdu\`: \`Uint8Array\` of length \`0..2048\`.
  - Returns a \`Uint8Array\` wire frame.
- \`push(chunk: Uint8Array): Array<{ ecuAddr: number, serviceId: number, subFunc: number, pdu: Uint8Array }>\`
  - Consumes the next incoming \`Uint8Array\` slice and returns an \`Array\` of all valid diagnostic PDU records completed during this call in exact stream order.

### Framing, Resynchronization & Performance Requirements
1. **Exact Binary Round-Trip & Arbitrary Chunking**: Must round-trip empty and arbitrary binary \`pdu\` payloads identically across 1-byte drips, arbitrary splits, and coalesced bursts.
2. **Worst-Case Wire Overhead Bound**: For \`L = 4 + record.pdu.byteLength\` logical bytes, \`encodeFrame(record).byteLength\` MUST NOT exceed \`L + Math.ceil(L / 254) + 16\` bytes across all 256 constant byte values \`0x00..0xFF\`.
3. **32-Bit Integrity & Immediate Bus-Reset Resynchronization**: Frames damaged by EMI bit flips, dropped bytes, or ECU mid-frame brownout resets (an unterminated truncated half-frame immediately followed by the next valid \`encodeFrame(...)\`) MUST be silently discarded (use at least a 32-bit checksum/CRC), recovering **100% of subsequent intact frames starting from the very next intact \`encodeFrame(...)\`**.
4. **Linear Streaming Throughput**: Must decode 1,400 streamed frames in linear time.`,
    packBody(rec) {
      const out = new Uint8Array(4 + rec.pdu.byteLength);
      out[0] = (rec.ecuAddr >>> 8) & 0xff;
      out[1] = rec.ecuAddr & 0xff;
      out[2] = rec.serviceId & 0xff;
      out[3] = rec.subFunc & 0xff;
      out.set(rec.pdu, 4);
      return out;
    },
    unpackBody(b) {
      if (b.byteLength < 4) return null;
      return {
        ecuAddr: (b[0] << 8) | b[1],
        serviceId: b[2],
        subFunc: b[3],
        pdu: b.slice(4),
      };
    },
    eqRecord(a, b, eqBytes) {
      return Boolean(a && a.ecuAddr === b.ecuAddr && a.serviceId === b.serviceId && a.subFunc === b.subFunc && eqBytes(a.pdu, b.pdu));
    },
    logicalLen(r) {
      return 4 + r.pdu.byteLength;
    },
    makeEdgeRecords() {
      const lens = [0, 1, 250, 253, 254, 255, 508];
      const out = [];
      for (let i = 0; i < lens.length; i++) {
        out.push({ ecuAddr: 0x07e0 + i, serviceId: 0x22, subFunc: i, pdu: new Uint8Array(lens[i]).fill(0x00) });
        out.push({ ecuAddr: 0x07e8 + i, serviceId: 0x62, subFunc: 255 - i, pdu: new Uint8Array(lens[i]).fill(0xff) });
      }
      let s = 0x55aa1234;
      for (let k = 0; k < 8; k++) {
        const p = new Uint8Array(24 + k * 33);
        for (let j = 0; j < p.byteLength; j++) {
          s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
          p[j] = s >>> 24;
        }
        out.push({ ecuAddr: 0x18da + k, serviceId: 0x36, subFunc: k, pdu: p });
      }
      return out;
    },
    makeResyncTriple(i) {
      return [
        { ecuAddr: 0x7e0, serviceId: 0x10, subFunc: i, pdu: new Uint8Array([0, 255, 0, i]) },
        { ecuAddr: 0x7ff, serviceId: 0x7f, subFunc: 0x31, pdu: new Uint8Array(50).fill(i + 4) },
        { ecuAddr: 0x7e8, serviceId: 0x50, subFunc: i + 1, pdu: new Uint8Array([0x7e, 0x7d, 0, 255, i]) },
      ];
    },
    makeOverheadRecord(b) {
      return { ecuAddr: 0x07df, serviceId: 0x3e, subFunc: b, pdu: new Uint8Array(260).fill(b) };
    },
    makeFastRecord(k) {
      const p = new Uint8Array(24);
      for (let i = 0; i < 24; i++) p[i] = (k * 17 + i) & 255;
      return { ecuAddr: 0x700 + (k & 255), serviceId: 0x22, subFunc: k & 15, pdu: p };
    },
  }),
];
