// Benchmarks are generated in integer milliseconds and KiB. Convert only for
// presentation. Service order and scales vary between benchmark snapshots.
const profiles = {
  auth: [10, 8, 15, 256], forms: [15, 5, 25, 512], routing: [8, 2, 10, 320],
  shipping: [12, 3, 20, 128], media: [20, 15, 10, 384], events: [5, 4, 12, 768],
  accounts: [25, 7, 8, 400], editor: [10, 6, 5, 192], commerce: [18, 9, 16, 640],
  contacts: [16, 5, 25, 384], gallery: [15, 12, 20, 800], tickets: [20, 6, 15, 224],
};
const names = 'preview ingest parse sort convert upload resize normalize list lookup export stream archive recover update render replay sync verify'.split(' ');
export const taskIds = Object.keys(profiles).map(name => 'replica-' + name);

function time(ms, unit) {
  return [ms * 1000 + 'us', ms + 'ms', ms * 1000000 + 'ns', ms / 1000 + 's'][unit];
}
function memory(kib, unit) {
  if (unit === 0) return kib * 1024 + 'B';
  if (unit === 1 && kib % 128 === 0) return kib / 1024 + 'MiB';
  return kib + 'KiB';
}

export function fixture(id) {
  const ix = taskIds.indexOf(id);
  const [latencyPct, latencyDeltaMs, memoryPct, memoryDeltaKiB] = profiles[id.slice(8)];
  const n = 16 + ix % 4;
  let state = 1931 + 183 * ix;
  function pick(max) {
    state = (state * 48271) % 2147483647;
    return state % max;
  }
  const records = names.slice(0, n).map((name, j) => {
    const lt = (1 + pick(35)) * 5;
    const mem = (2 + pick(60)) * 128;
    const ltStep = Math.max(latencyDeltaMs, Math.ceil(lt * latencyPct / 100));
    const memStep = Math.max(memoryDeltaKiB, Math.ceil(mem * memoryPct / 100));
    const tChange = [ltStep, -2, ltStep - 1, latencyDeltaMs - 1, ltStep + 5, 0, 1, -1][pick(8)];
    const mChange = [-128, 0, memStep - 1, memoryDeltaKiB - 1, memStep, 128, memStep + 1, -16][pick(8)];
    return [name, time(lt, pick(4)), time(lt + tChange, pick(4)), memory(mem, pick(3)), memory(mem + mChange, pick(3))];
  });
  return { latencyPct, latencyDeltaMs, memoryPct, memoryDeltaKiB, records };
}
