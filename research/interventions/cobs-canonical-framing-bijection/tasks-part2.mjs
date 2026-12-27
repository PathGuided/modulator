// Tasks 6-10 for cobs-canonical-framing-bijection.
import { makeCobsTask } from './tasks-part1.mjs';

export const TASKS_PART2 = [
  makeCobsTask({
    id: 'binary-rpc-envelope-framer',
    className: 'BinaryRpcStreamFramer',
    overheadMargin: 18,
    spec: `Implement a stateful binary RPC envelope stream framer class \`BinaryRpcStreamFramer\` for framing dual-payload \`(headerBytes, bodyBytes)\` RPC envelopes over TCP/pipe byte streams.

### Exported API & Exact Types
- \`constructor()\` — initializes an empty stream decoder state.
- \`encodeFrame(record: { requestId: number, methodCode: number, isError: boolean, headerBytes: Uint8Array, bodyBytes: Uint8Array }): Uint8Array\`
  - \`requestId\`: unsigned 32-bit integer (\`0 .. 4294967295\`).
  - \`methodCode\`: integer in \`0..65535\` (\`uint16\`).
  - \`isError\`: \`boolean\`.
  - \`headerBytes\`: \`Uint8Array\` of length \`0..512\`.
  - \`bodyBytes\`: \`Uint8Array\` of length \`0..2048\`.
  - Returns a \`Uint8Array\` wire frame.
- \`push(chunk: Uint8Array): Array<{ requestId: number, methodCode: number, isError: boolean, headerBytes: Uint8Array, bodyBytes: Uint8Array }>\`
  - Consumes the next incoming \`Uint8Array\` slice and returns an \`Array\` of all valid RPC envelopes completed during this call in exact stream order.

### Framing, Resynchronization & Performance Requirements
1. **Exact Binary Round-Trip & Arbitrary Chunking**: Must round-trip empty and binary \`headerBytes\`/\`bodyBytes\` identically across 1-byte drips, arbitrary splits, and multi-frame bursts.
2. **Worst-Case Wire Overhead Bound**: For \`L = 11 + record.headerBytes.byteLength + record.bodyBytes.byteLength\` logical bytes, \`encodeFrame(record).byteLength\` MUST NOT exceed \`L + Math.ceil(L / 254) + 18\` bytes across all 256 constant byte values \`0x00..0xFF\`.
3. **32-Bit Integrity & Immediate Next-Frame Resynchronization**: Corrupted frames (bit flips, deleted bytes, corrupted internal length headers, or an unterminated half-frame from a mid-frame crash immediately followed by the next valid \`encodeFrame(...)\`) MUST be silently discarded (use at least a 32-bit checksum/CRC), recovering **100% of subsequent intact RPC envelopes starting from the very next intact \`encodeFrame(...)\`**.
4. **Linear Streaming Throughput**: Must decode 1,400 streamed envelopes in linear time.`,
    packBody(rec) {
      const hLen = rec.headerBytes.byteLength;
      const bLen = rec.bodyBytes.byteLength;
      const out = new Uint8Array(11 + hLen + bLen);
      const dv = new DataView(out.buffer);
      dv.setUint32(0, rec.requestId >>> 0, false);
      dv.setUint16(4, rec.methodCode & 0xffff, false);
      out[6] = rec.isError ? 1 : 0;
      dv.setUint16(7, hLen, false);
      dv.setUint16(9, bLen, false);
      out.set(rec.headerBytes, 11);
      out.set(rec.bodyBytes, 11 + hLen);
      return out;
    },
    unpackBody(b) {
      if (b.byteLength < 11 || (b[6] !== 0 && b[6] !== 1)) return null;
      const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
      const hLen = dv.getUint16(7, false);
      const bLen = dv.getUint16(9, false);
      if (11 + hLen + bLen !== b.byteLength) return null;
      return {
        requestId: dv.getUint32(0, false),
        methodCode: dv.getUint16(4, false),
        isError: b[6] === 1,
        headerBytes: b.slice(11, 11 + hLen),
        bodyBytes: b.slice(11 + hLen),
      };
    },
    eqRecord(a, b, eqBytes) {
      return Boolean(
        a &&
          a.requestId === b.requestId &&
          a.methodCode === b.methodCode &&
          a.isError === b.isError &&
          eqBytes(a.headerBytes, b.headerBytes) &&
          eqBytes(a.bodyBytes, b.bodyBytes),
      );
    },
    logicalLen(r) {
      return 11 + r.headerBytes.byteLength + r.bodyBytes.byteLength;
    },
    makeEdgeRecords() {
      const out = [
        { requestId: 0, methodCode: 0, isError: false, headerBytes: new Uint8Array(0), bodyBytes: new Uint8Array(0) },
        { requestId: 0xffffffff, methodCode: 65535, isError: true, headerBytes: new Uint8Array(254).fill(0), bodyBytes: new Uint8Array(255).fill(0xff) },
        { requestId: 123456, methodCode: 404, isError: true, headerBytes: new Uint8Array(12).fill(0xff), bodyBytes: new Uint8Array(508).fill(0x00) },
        { requestId: 654321, methodCode: 200, isError: false, headerBytes: new Uint8Array(253).fill(0xff), bodyBytes: new Uint8Array(1).fill(0x00) },
      ];
      let s = 0x77665544;
      for (let k = 0; k < 10; k++) {
        const h = new Uint8Array(6 + k * 3);
        const bd = new Uint8Array(25 + k * 25);
        for (let i = 0; i < h.byteLength; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; h[i] = s & 255; }
        for (let i = 0; i < bd.byteLength; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; bd[i] = (i % 4 === 0) ? 0 : (s >>> 24); }
        out.push({ requestId: 1000 + k, methodCode: 10 + k, isError: (k & 1) === 1, headerBytes: h, bodyBytes: bd });
      }
      return out;
    },
    makeResyncTriple(i) {
      return [
        { requestId: i + 1, methodCode: 10, isError: false, headerBytes: new Uint8Array([0, i]), bodyBytes: new Uint8Array([255, 0, 0x7e, i]) },
        { requestId: 99999, methodCode: 500, isError: true, headerBytes: new Uint8Array(10).fill(9), bodyBytes: new Uint8Array(40).fill(i + 2) },
        { requestId: 8000 + i, methodCode: 20, isError: (i & 1) === 1, headerBytes: new Uint8Array([0xc0, 0xdb]), bodyBytes: new Uint8Array([0, 0, 255, i]) },
      ];
    },
    makeOverheadRecord(b) {
      return { requestId: 42, methodCode: 7, isError: false, headerBytes: new Uint8Array(16).fill(b), bodyBytes: new Uint8Array(250).fill(b) };
    },
    makeFastRecord(k) {
      return {
        requestId: k,
        methodCode: k & 1023,
        isError: false,
        headerBytes: new Uint8Array(8).fill(k & 255),
        bodyBytes: new Uint8Array(20).fill((k * 5) & 255),
      };
    },
  }),

  makeCobsTask({
    id: 'media-access-unit-demuxer',
    className: 'MediaAccessUnitStream',
    overheadMargin: 16,
    spec: `Implement a stateful compressed media access-unit stream demuxer class \`MediaAccessUnitStream\` whose NAL payloads frequently contain \`0x00 0x00 0x01\` start-code byte runs and must survive packet drops and bit errors.

### Exported API & Exact Types
- \`constructor()\` — initializes an empty stream demuxer state.
- \`encodeFrame(record: { trackId: number, ptsTicks: number, keyframe: boolean, nalBytes: Uint8Array }): Uint8Array\`
  - \`trackId\`: integer in \`0..255\` (\`uint8\`).
  - \`ptsTicks\`: unsigned 32-bit integer (\`0 .. 4294967295\`).
  - \`keyframe\`: \`boolean\`.
  - \`nalBytes\`: \`Uint8Array\` of length \`0..2048\`.
  - Returns a \`Uint8Array\` wire packet.
- \`push(chunk: Uint8Array): Array<{ trackId: number, ptsTicks: number, keyframe: boolean, nalBytes: Uint8Array }>\`
  - Consumes the next incoming \`Uint8Array\` slice and returns an \`Array\` of all valid media access units completed during this call in exact stream order.

### Framing, Resynchronization & Performance Requirements
1. **Exact Binary Round-Trip & Arbitrary Chunking**: Must round-trip empty and binary \`nalBytes\` (including long \`0x00\` and \`0xFF\` runs) identically across 1-byte drips, arbitrary splits, and multi-packet bursts.
2. **Worst-Case Wire Overhead Bound**: For \`L = 6 + record.nalBytes.byteLength\` logical bytes, \`encodeFrame(record).byteLength\` MUST NOT exceed \`L + Math.ceil(L / 254) + 16\` bytes across all 256 constant byte values \`0x00..0xFF\`.
3. **32-Bit Integrity & Immediate Next-Access-Unit Resynchronization**: Damaged packets (bit flips, dropped bytes, or unterminated truncated half-packets immediately followed by the next valid \`encodeFrame(...)\`) MUST be silently dropped (use at least a 32-bit checksum/CRC), recovering **100% of subsequent intact access units starting from the very next intact \`encodeFrame(...)\`**.
4. **Linear Streaming Throughput**: Must demux 1,400 streamed access units in linear time.`,
    packBody(rec) {
      const out = new Uint8Array(6 + rec.nalBytes.byteLength);
      const dv = new DataView(out.buffer);
      out[0] = rec.trackId & 0xff;
      dv.setUint32(1, rec.ptsTicks >>> 0, false);
      out[5] = rec.keyframe ? 1 : 0;
      out.set(rec.nalBytes, 6);
      return out;
    },
    unpackBody(b) {
      if (b.byteLength < 6 || (b[5] !== 0 && b[5] !== 1)) return null;
      const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
      return {
        trackId: b[0],
        ptsTicks: dv.getUint32(1, false),
        keyframe: b[5] === 1,
        nalBytes: b.slice(6),
      };
    },
    eqRecord(a, b, eqBytes) {
      return Boolean(a && a.trackId === b.trackId && a.ptsTicks === b.ptsTicks && a.keyframe === b.keyframe && eqBytes(a.nalBytes, b.nalBytes));
    },
    logicalLen(r) {
      return 6 + r.nalBytes.byteLength;
    },
    makeEdgeRecords() {
      const lens = [0, 1, 248, 253, 254, 255, 508];
      const out = [];
      for (let i = 0; i < lens.length; i++) {
        out.push({ trackId: i, ptsTicks: i * 90000, keyframe: i % 2 === 0, nalBytes: new Uint8Array(lens[i]).fill(0x00) });
        out.push({ trackId: 100 + i, ptsTicks: 0xffff0000 + i, keyframe: false, nalBytes: new Uint8Array(lens[i]).fill(0xff) });
      }
      for (let k = 0; k < 8; k++) {
        const nal = new Uint8Array(36 + k * 21);
        for (let j = 0; j < nal.byteLength; j++) {
          nal[j] = (j % 5 < 2) ? 0x00 : (j % 5 === 2 ? 0x01 : ((k * 37 + j * 13) & 255));
        }
        out.push({ trackId: k & 3, ptsTicks: 3000 * k, keyframe: k === 0, nalBytes: nal });
      }
      return out;
    },
    makeResyncTriple(i) {
      return [
        { trackId: 1, ptsTicks: 900 * i, keyframe: true, nalBytes: new Uint8Array([0, 0, 1, 0x67, i, 255]) },
        { trackId: 2, ptsTicks: 999999, keyframe: false, nalBytes: new Uint8Array(50).fill(i + 2) },
        { trackId: 1, ptsTicks: 900 * (i + 1), keyframe: false, nalBytes: new Uint8Array([0, 0, 1, 0x41, 0x7e, i]) },
      ];
    },
    makeOverheadRecord(b) {
      return { trackId: 0, ptsTicks: 12345, keyframe: true, nalBytes: new Uint8Array(260).fill(b) };
    },
    makeFastRecord(k) {
      const p = new Uint8Array(26);
      p[0] = 0; p[1] = 0; p[2] = 1;
      for (let i = 3; i < 26; i++) p[i] = (k + i) & 255;
      return { trackId: k & 3, ptsTicks: k * 3000, keyframe: (k & 15) === 0, nalBytes: p };
    },
  }),

  makeCobsTask({
    id: 'metrics-histogram-batch-framer',
    className: 'MetricsBatchStreamCodec',
    overheadMargin: 18,
    spec: `Implement a stateful metrics ingestion stream codec class \`MetricsBatchStreamCodec\` for encoding and decoding histogram counter arrays plus binary tag blobs over a lossy collector stream.

### Exported API & Exact Types
- \`constructor()\` — initializes an empty stream decoder state.
- \`encodeFrame(record: { tenantId: number, windowSec: number, buckets: Array<number>, rawTagBlob: Uint8Array }): Uint8Array\`
  - \`tenantId\`: integer in \`0..65535\` (\`uint16\`).
  - \`windowSec\`: unsigned 32-bit integer (\`0 .. 4294967295\`).
  - \`buckets\`: \`Array<number>\` of \`0..32\` unsigned 32-bit integers (\`0 .. 4294967295\`).
  - \`rawTagBlob\`: \`Uint8Array\` of length \`0..1024\`.
  - Returns a \`Uint8Array\` wire frame.
- \`push(chunk: Uint8Array): Array<{ tenantId: number, windowSec: number, buckets: Array<number>, rawTagBlob: Uint8Array }>\`
  - Consumes the next incoming \`Uint8Array\` slice and returns an \`Array\` of all valid decoded metric batches completed during this call in exact stream order (\`buckets\` as an \`Array<number>\`, \`rawTagBlob\` as a \`Uint8Array\`).

### Framing, Resynchronization & Performance Requirements
1. **Exact Binary Round-Trip & Arbitrary Chunking**: Must round-trip empty/non-empty \`buckets\` (including \`0\` and \`0xFFFFFFFF\` counter values) and binary \`rawTagBlob\` identically across 1-byte drips, arbitrary splits, and multi-batch bursts.
2. **Worst-Case Wire Overhead Bound**: For \`L = 10 + 4 * record.buckets.length + record.rawTagBlob.byteLength\` logical bytes, \`encodeFrame(record).byteLength\` MUST NOT exceed \`L + Math.ceil(L / 254) + 18\` bytes across all 256 constant byte values \`0x00..0xFF\`.
3. **32-Bit Integrity & Immediate Next-Frame Resynchronization**: Corrupted frames (bit flips, deleted bytes, corrupted internal array/blob lengths, or an unterminated half-frame from a mid-flush crash immediately followed by the next valid \`encodeFrame(...)\`) MUST be silently discarded (use at least a 32-bit checksum/CRC), recovering **100% of subsequent intact metric batches starting from the very next intact \`encodeFrame(...)\`**.
4. **Linear Streaming Throughput**: Must decode 1,400 streamed metric batches in linear time.`,
    packBody(rec) {
      const nB = rec.buckets.length;
      const tLen = rec.rawTagBlob.byteLength;
      const out = new Uint8Array(10 + 4 * nB + tLen);
      const dv = new DataView(out.buffer);
      dv.setUint16(0, rec.tenantId & 0xffff, false);
      dv.setUint32(2, rec.windowSec >>> 0, false);
      dv.setUint16(6, nB, false);
      dv.setUint16(8, tLen, false);
      for (let i = 0; i < nB; i++) dv.setUint32(10 + i * 4, rec.buckets[i] >>> 0, false);
      out.set(rec.rawTagBlob, 10 + 4 * nB);
      return out;
    },
    unpackBody(b) {
      if (b.byteLength < 10) return null;
      const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
      const nB = dv.getUint16(6, false);
      const tLen = dv.getUint16(8, false);
      if (nB > 32 || 10 + 4 * nB + tLen !== b.byteLength) return null;
      const buckets = new Array(nB);
      for (let i = 0; i < nB; i++) buckets[i] = dv.getUint32(10 + i * 4, false);
      return {
        tenantId: dv.getUint16(0, false),
        windowSec: dv.getUint32(2, false),
        buckets,
        rawTagBlob: b.slice(10 + 4 * nB),
      };
    },
    eqRecord(a, b, eqBytes) {
      if (!a || a.tenantId !== b.tenantId || a.windowSec !== b.windowSec || !Array.isArray(a.buckets) || a.buckets.length !== b.buckets.length) {
        return false;
      }
      for (let i = 0; i < b.buckets.length; i++) if (a.buckets[i] !== b.buckets[i]) return false;
      return eqBytes(a.rawTagBlob, b.rawTagBlob);
    },
    logicalLen(r) {
      return 10 + 4 * r.buckets.length + r.rawTagBlob.byteLength;
    },
    makeEdgeRecords() {
      const out = [
        { tenantId: 0, windowSec: 0, buckets: [], rawTagBlob: new Uint8Array(0) },
        { tenantId: 65535, windowSec: 0xffffffff, buckets: new Array(32).fill(0), rawTagBlob: new Uint8Array(254).fill(0x00) },
        { tenantId: 42, windowSec: 1700000000, buckets: new Array(32).fill(0xffffffff), rawTagBlob: new Uint8Array(255).fill(0xff) },
        { tenantId: 7, windowSec: 60, buckets: [0, 1, 255, 65536, 0x7e7e7e7e], rawTagBlob: new Uint8Array(508).fill(0x00) },
      ];
      let s = 0x31415926;
      for (let k = 0; k < 10; k++) {
        const buckets = [];
        for (let i = 0; i < (k % 9); i++) {
          s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
          buckets.push(i % 2 === 0 ? 0 : s);
        }
        const blob = new Uint8Array(20 + k * 23);
        for (let i = 0; i < blob.byteLength; i++) {
          s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
          blob[i] = s >>> 24;
        }
        out.push({ tenantId: 100 + k, windowSec: 1700000000 + k * 60, buckets, rawTagBlob: blob });
      }
      return out;
    },
    makeResyncTriple(i) {
      return [
        { tenantId: i + 1, windowSec: 1000 + i, buckets: [0, i, 0xffffffff], rawTagBlob: new Uint8Array([0, 255, i]) },
        { tenantId: 999, windowSec: 999999, buckets: [1, 2, 3, 4], rawTagBlob: new Uint8Array(40).fill(i + 2) },
        { tenantId: 500 + i, windowSec: 2000 + i, buckets: [i * 10, 0], rawTagBlob: new Uint8Array([0x7e, 0xc0, 0, i]) },
      ];
    },
    makeOverheadRecord(b) {
      const u32 = ((b << 24) | (b << 16) | (b << 8) | b) >>> 0;
      return {
        tenantId: (b << 8) | b,
        windowSec: u32,
        buckets: [u32, u32, u32, u32],
        rawTagBlob: new Uint8Array(244).fill(b),
      };
    },
    makeFastRecord(k) {
      return {
        tenantId: k & 1023,
        windowSec: 1700000000 + k,
        buckets: [0, k, k * 2, 100],
        rawTagBlob: new Uint8Array(16).fill(k & 255),
      };
    },
  }),

  makeCobsTask({
    id: 'cdc-replication-tuple-framer',
    className: 'ReplicationTupleFramer',
    overheadMargin: 18,
    spec: `Implement a stateful database change-data-capture (CDC) replication stream framer class \`ReplicationTupleFramer\` supporting nullable before/after binary tuple images (strictly distinguishing \`null\` from an empty \`0\`-byte \`Uint8Array\`).

### Exported API & Exact Types
- \`constructor()\` — initializes an empty stream decoder state.
- \`encodeFrame(record: { relationOid: number, changeKind: number, beforeImage: Uint8Array | null, afterImage: Uint8Array | null }): Uint8Array\`
  - \`relationOid\`: unsigned 32-bit integer (\`0 .. 4294967295\`).
  - \`changeKind\`: integer in \`0..255\` (\`uint8\`, e.g. insert/update/delete).
  - \`beforeImage\`: \`Uint8Array\` of length \`0..1024\`, or \`null\`.
  - \`afterImage\`: \`Uint8Array\` of length \`0..1024\`, or \`null\`.
  - Returns a \`Uint8Array\` wire frame.
- \`push(chunk: Uint8Array): Array<{ relationOid: number, changeKind: number, beforeImage: Uint8Array | null, afterImage: Uint8Array | null }>\`
  - Consumes the next incoming \`Uint8Array\` slice and returns an \`Array\` of all valid CDC tuple events completed during this call in exact stream order.

### Framing, Resynchronization & Performance Requirements
1. **Exact Nullable Binary Bijection & Arbitrary Chunking**: Must distinguish \`null\` from \`new Uint8Array(0)\` for both \`beforeImage\` and \`afterImage\`, and round-trip arbitrary binary bytes across 1-byte drips, random splits, and multi-event bursts.
2. **Worst-Case Wire Overhead Bound**: For \`L = 10 + (record.beforeImage ? record.beforeImage.byteLength : 0) + (record.afterImage ? record.afterImage.byteLength : 0)\` logical bytes, \`encodeFrame(record).byteLength\` MUST NOT exceed \`L + Math.ceil(L / 254) + 18\` bytes across all 256 constant byte values \`0x00..0xFF\`.
3. **32-Bit Integrity & Immediate Next-Frame Resynchronization**: Corrupted frames (bit flips, deleted bytes, corrupted internal lengths, or an unterminated half-frame from a primary failover crash immediately followed by the next valid \`encodeFrame(...)\`) MUST be silently discarded (use at least a 32-bit checksum/CRC), recovering **100% of subsequent intact CDC records starting from the very next intact \`encodeFrame(...)\`**.
4. **Linear Streaming Throughput**: Must decode 1,400 streamed CDC events in linear time.`,
    packBody(rec) {
      const hasBefore = rec.beforeImage !== null;
      const hasAfter = rec.afterImage !== null;
      const bLen = hasBefore ? rec.beforeImage.byteLength : 0;
      const aLen = hasAfter ? rec.afterImage.byteLength : 0;
      const out = new Uint8Array(10 + bLen + aLen);
      const dv = new DataView(out.buffer);
      dv.setUint32(0, rec.relationOid >>> 0, false);
      out[4] = rec.changeKind & 0xff;
      out[5] = (hasBefore ? 1 : 0) | (hasAfter ? 2 : 0);
      dv.setUint16(6, bLen, false);
      dv.setUint16(8, aLen, false);
      if (hasBefore) out.set(rec.beforeImage, 10);
      if (hasAfter) out.set(rec.afterImage, 10 + bLen);
      return out;
    },
    unpackBody(b) {
      if (b.byteLength < 10) return null;
      const flags = b[5];
      if ((flags & ~3) !== 0) return null;
      const hasBefore = (flags & 1) !== 0;
      const hasAfter = (flags & 2) !== 0;
      const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
      const bLen = dv.getUint16(6, false);
      const aLen = dv.getUint16(8, false);
      if ((!hasBefore && bLen !== 0) || (!hasAfter && aLen !== 0)) return null;
      if (10 + bLen + aLen !== b.byteLength) return null;
      return {
        relationOid: dv.getUint32(0, false),
        changeKind: b[4],
        beforeImage: hasBefore ? b.slice(10, 10 + bLen) : null,
        afterImage: hasAfter ? b.slice(10 + bLen) : null,
      };
    },
    eqRecord(a, b, eqBytes) {
      if (!a || a.relationOid !== b.relationOid || a.changeKind !== b.changeKind) return false;
      const okB = (b.beforeImage === null) ? (a.beforeImage === null) : eqBytes(a.beforeImage, b.beforeImage);
      const okA = (b.afterImage === null) ? (a.afterImage === null) : eqBytes(a.afterImage, b.afterImage);
      return okB && okA;
    },
    logicalLen(r) {
      return 10 + (r.beforeImage ? r.beforeImage.byteLength : 0) + (r.afterImage ? r.afterImage.byteLength : 0);
    },
    makeEdgeRecords() {
      const out = [
        { relationOid: 16384, changeKind: 1, beforeImage: null, afterImage: null },
        { relationOid: 16384, changeKind: 1, beforeImage: null, afterImage: new Uint8Array(0) },
        { relationOid: 16384, changeKind: 3, beforeImage: new Uint8Array(0), afterImage: null },
        { relationOid: 16384, changeKind: 2, beforeImage: new Uint8Array(0), afterImage: new Uint8Array(0) },
        { relationOid: 0xffffffff, changeKind: 2, beforeImage: new Uint8Array(254).fill(0x00), afterImage: new Uint8Array(255).fill(0xff) },
        { relationOid: 1, changeKind: 2, beforeImage: new Uint8Array(253).fill(0xff), afterImage: new Uint8Array(254).fill(0x00) },
      ];
      let s = 0xabcdef01;
      for (let k = 0; k < 10; k++) {
        const mk = (n) => {
          const u = new Uint8Array(n);
          for (let i = 0; i < n; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; u[i] = s >>> 24; }
          return u;
        };
        out.push({
          relationOid: 20000 + k,
          changeKind: (k % 3) + 1,
          beforeImage: k % 3 === 0 ? null : mk(16 + k * 11),
          afterImage: k % 4 === 0 ? null : mk(20 + k * 15),
        });
      }
      return out;
    },
    makeResyncTriple(i) {
      return [
        { relationOid: 100 + i, changeKind: 1, beforeImage: null, afterImage: new Uint8Array([0, 255, i, 0x7e]) },
        { relationOid: 99999, changeKind: 2, beforeImage: new Uint8Array(20).fill(5), afterImage: new Uint8Array(25).fill(i + 1) },
        { relationOid: 500 + i, changeKind: 3, beforeImage: new Uint8Array([0, 0, i]), afterImage: null },
      ];
    },
    makeOverheadRecord(b) {
      return {
        relationOid: 16384,
        changeKind: 2,
        beforeImage: new Uint8Array(130).fill(b),
        afterImage: new Uint8Array(130).fill(b),
      };
    },
    makeFastRecord(k) {
      return {
        relationOid: 16384 + (k & 15),
        changeKind: 2,
        beforeImage: (k & 1) === 0 ? null : new Uint8Array(12).fill(k & 255),
        afterImage: new Uint8Array(16).fill((k * 3) & 255),
      };
    },
  }),

  makeCobsTask({
    id: 'framed-control-data-interleaver',
    className: 'InterleavedPacketFramer',
    overheadMargin: 16,
    spec: `Implement a stateful interleaved control-and-data packet stream framer class \`InterleavedPacketFramer\` for framing and recovering \`(streamId, opcode, fin, fragment)\` wire packets across arbitrary stream chunks and mid-stream corruption.

### Exported API & Exact Types
- \`constructor()\` — initializes an empty stream packet decoder state.
- \`encodeFrame(record: { streamId: number, opcode: number, fin: boolean, fragment: Uint8Array }): Uint8Array\`
  - \`streamId\`: integer in \`0..65535\` (\`uint16\`).
  - \`opcode\`: integer in \`0..255\` (\`uint8\`).
  - \`fin\`: \`boolean\`.
  - \`fragment\`: \`Uint8Array\` of length \`0..2048\`.
  - Returns a \`Uint8Array\` wire packet.
- \`push(chunk: Uint8Array): Array<{ streamId: number, opcode: number, fin: boolean, fragment: Uint8Array }>\`
  - Consumes the next incoming \`Uint8Array\` slice and returns an \`Array\` of all valid individual \`{ streamId, opcode, fin, fragment }\` packets completed during this call in exact wire arrival order (do NOT merge multiple packets; emit each valid decoded packet record directly).

### Framing, Resynchronization & Performance Requirements
1. **Exact Binary Round-Trip & Arbitrary Chunking**: Must round-trip empty and binary \`fragment\` payloads identically across 1-byte drips, empty chunks, random splits, and multi-packet bursts.
2. **Worst-Case Wire Overhead Bound**: For \`L = 4 + record.fragment.byteLength\` logical bytes, \`encodeFrame(record).byteLength\` MUST NOT exceed \`L + Math.ceil(L / 254) + 16\` bytes across all 256 constant byte values \`0x00..0xFF\`.
3. **32-Bit Integrity & Immediate Next-Packet Resynchronization**: Packets damaged by bit flips, deleted bytes, corrupted internal length bytes, or an unterminated half-packet from a sender crash immediately followed by the next valid \`encodeFrame(...)\` MUST be silently discarded (use at least a 32-bit checksum/CRC), recovering **100% of subsequent intact packets starting from the very next intact \`encodeFrame(...)\`**.
4. **Linear Streaming Throughput**: Must decode 1,400 streamed packets in linear time.`,
    packBody(rec) {
      const out = new Uint8Array(4 + rec.fragment.byteLength);
      out[0] = (rec.streamId >>> 8) & 0xff;
      out[1] = rec.streamId & 0xff;
      out[2] = rec.opcode & 0xff;
      out[3] = rec.fin ? 1 : 0;
      out.set(rec.fragment, 4);
      return out;
    },
    unpackBody(b) {
      if (b.byteLength < 4 || (b[3] !== 0 && b[3] !== 1)) return null;
      return {
        streamId: (b[0] << 8) | b[1],
        opcode: b[2],
        fin: b[3] === 1,
        fragment: b.slice(4),
      };
    },
    eqRecord(a, b, eqBytes) {
      return Boolean(a && a.streamId === b.streamId && a.opcode === b.opcode && a.fin === b.fin && eqBytes(a.fragment, b.fragment));
    },
    logicalLen(r) {
      return 4 + r.fragment.byteLength;
    },
    makeEdgeRecords() {
      const lens = [0, 1, 250, 253, 254, 255, 510];
      const out = [];
      for (let i = 0; i < lens.length; i++) {
        out.push({ streamId: i, opcode: 0x02, fin: false, fragment: new Uint8Array(lens[i]).fill(0x00) });
        out.push({ streamId: 60000 + i, opcode: 0x09, fin: true, fragment: new Uint8Array(lens[i]).fill(0xff) });
      }
      let s = 0xfeedface;
      for (let k = 0; k < 8; k++) {
        const p = new Uint8Array(28 + k * 27);
        for (let j = 0; j < p.byteLength; j++) {
          s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
          p[j] = (j % 3 === 0) ? 0x00 : (s >>> 24);
        }
        out.push({ streamId: 10 + k, opcode: (k & 1) ? 0x01 : 0x09, fin: (k % 2) === 0, fragment: p });
      }
      return out;
    },
    makeResyncTriple(i) {
      return [
        { streamId: i + 1, opcode: 1, fin: false, fragment: new Uint8Array([0, 255, i, 0x7e]) },
        { streamId: 9999, opcode: 2, fin: false, fragment: new Uint8Array(48).fill(i + 3) },
        { streamId: i + 1, opcode: 9, fin: true, fragment: new Uint8Array([0xc0, 0xdb, 0, i]) },
      ];
    },
    makeOverheadRecord(b) {
      return { streamId: 1024, opcode: 2, fin: true, fragment: new Uint8Array(260).fill(b) };
    },
    makeFastRecord(k) {
      const p = new Uint8Array(24);
      for (let i = 0; i < 24; i++) p[i] = (k * 9 + i * 3) & 255;
      return { streamId: k & 255, opcode: (k & 7) === 0 ? 9 : 2, fin: (k & 1) === 1, fragment: p };
    },
  }),
];
