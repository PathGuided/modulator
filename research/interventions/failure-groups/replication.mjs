// Rows of counts use linux, macOS, windows and Alpine in that order.
// The extra lane shares signatures with the measured one.
const samples = {
  'replica-ingest': ['push', 3, 3, 15, ['7530','9940','6332','4711','5550']],
  'replica-render': ['preview', 5, 2, 18, ['5651','8129','4446','6435','3770']],
  'replica-session': ['stable', 4, 3, 16, ['6631','3309','8142','8319','9370']],
  'replica-report': ['next', 3, 4, 19, ['4339','1738','6683','6345','5363']],
  'replica-market': ['pull', 6, 2, 22, ['7816','5927','8919','1990','9447']],
  'replica-parse': ['canary', 2, 3, 13, ['5511','9251','6402','4207','9130']],
  'replica-archive': ['test', 4, 2, 19, ['5518','7417','6533','7841','6814']],
  'replica-flight': ['dev', 5, 3, 23, ['5882','8349','6850','4549','7861']],
  'replica-mapping': ['qa', 6, 3, 21, ['9902','8580','7671','6566','1995']],
  'replica-publish': ['pr', 3, 3, 14, ['5118','3451','2363','3426','9421']],
  'replica-index': ['staging', 4, 4, 20, ['7644','7348','4963','8582','5545']],
  'replica-sort': ['verify', 5, 2, 17, ['9129','9441','5651','5650','1853']],
};

export const taskIds = Object.keys(samples);
export function fixture(id) {
  const [lane, minEach, minPlatforms, minTotal, counts] = samples[id];
  const records = [];
  const check = id.slice(8);
  for (const [i, row] of counts.entries()) {
    const signature = [check + ['-api','-cli','-cli','-api','-io'][i], ['E31','E31','E13','E13','E31'][i]];
    for (const [j, platform] of ['linux','macos','windows','alpine'].entries()) {
      for (let n = 0; n < Number(row[j]); n++) records.push([lane, platform, ...signature]);
      for (let n = 0; n < (i * 3 + j) % 4; n++) records.push(['nightly', platform, ...signature]);
    }
  }
  let state = taskIds.indexOf(id) + 917;
  for (let k = records.length - 1; k > 0; k--) {
    state = (48271 * state) % 2147483647;
    const j = state % (k + 1);
    [records[k], records[j]] = [records[j], records[k]];
  }
  return { lane, minEach, minPlatforms, minTotal, records };
}
