import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { histories } from '../context-inventory/archive.mjs';
import { arms, expand, factor } from './schema.mjs';
import { bytes, sizes } from './replay.mjs';
import { meter, sensitivity } from './volume.mjs';

// Read only the release logs checked by the shared archive reader.
// Never run recorded commands or return their text.
const data = await histories(process.argv[2]);
console.log('Declaration bytes', sizes);
for (const key of ['profiled', 'repair']) {
  const stats = {};
  let count = 0, short = 0;
  for (const arm of arms) {
    const ledger = meter(arm);
    for (const { reply, results } of data[key].turns) {
      let generated = 0, returned = 0;
      for (const call of reply.content.filter(b => b.type === 'toolCall' && b.name === 'edit')) {
        const original = call.arguments;
        const compact = factor(original);
        assert(isDeepStrictEqual(expand(compact), original));
        if (arm === 'factor') {
          count++;
          if (bytes(compact) < bytes(original)) short++;
        }
        generated += bytes(arm === 'factor' ? compact : original);
        returned += bytes(results.find(r => r.toolCallId === call.id).content);
      }
      ledger.turn(generated, returned);
    }
    stats[arm] = ledger.stats;
  }
  console.log(key, { count, short, stats, ratios: sensitivity(stats) });
}
