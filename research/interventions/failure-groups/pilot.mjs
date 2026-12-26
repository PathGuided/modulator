import { createSeededRng } from '../../../src/eval/stats.mjs';

// Each row gives the check, code and counts by platform for the target and other lane.
// Expand before either arm sees the log. Counts on the other lane can mimic a blocker.
const platforms = ['linux', 'mac', 'windows', 'linux-arm'];
const scenarios = {
  'parser-release': {
    seed: 6148, lane: 'release', other: 'nightly', minEach: 4, minPlatforms: 2, minTotal: 12,
    rows: [
      ['parse', 'E17', [5, 5, 2, 0], [3, 2, 2, 1]],
      ['parse', 'E71', [8, 3, 1, 2], [1, 2, 1, 2]],
      ['format', 'E17', [4, 1, 5, 1], [3, 1, 3, 1]],
      ['format', 'E71', [2, 3, 3, 5], [2, 4, 5, 3]],
      ['lex', 'E17', [4, 2, 3, 2], [1, 4, 1, 3]],
    ],
  },
  'cache-canary': {
    seed: 245, lane: 'canary', other: 'stable', minEach: 3, minPlatforms: 3, minTotal: 13,
    rows: [
      ['restore', 'MISS', [0, 6, 4, 3], [2, 3, 1, 0]],
      ['restore', 'STALE', [3, 3, 3, 3], [1, 5, 1, 2]],
      ['publish', 'STALE', [5, 2, 2, 5], [3, 2, 1, 2]],
      ['publish', 'MISS', [5, 2, 3, 3], [1, 0, 0, 3]],
      ['checksum', 'MISS', [1, 2, 8, 3], [2, 3, 4, 3]],
    ],
  },
  'shipping-smoke': {
    seed: 9402, lane: 'smoke', other: 'replay', minEach: 5, minPlatforms: 2, minTotal: 15,
    rows: [
      ['zip', 'MISSING', [1, 6, 2, 5], [2, 3, 1, 2]],
      ['unzip', 'MISSING', [11, 2, 1, 4], [2, 1, 0, 4]],
      ['zip', 'TIMEOUT', [4, 4, 4, 4], [4, 4, 4, 4]],
      ['manifest', 'MISSING', [5, 5, 0, 4], [3, 4, 2, 2]],
      ['manifest', 'TIMEOUT', [1, 4, 6, 4], [0, 8, 1, 3]],
    ],
  },
  'store-upgrade': {
    seed: 3320, lane: 'upgrade', other: 'install', minEach: 2, minPlatforms: 4, minTotal: 14,
    rows: [
      ['read', 'LOCKED', [4, 4, 4, 2], [2, 3, 2, 1]],
      ['write', 'LOCKED', [6, 5, 3, 1], [1, 1, 2, 1]],
      ['read', 'BUSY', [2, 2, 2, 7], [1, 4, 2, 2]],
      ['fsync', 'BUSY', [2, 2, 9, 2], [2, 1, 0, 2]],
      ['write', 'BUSY', [5, 2, 4, 3], [1, 1, 1, 2]],
      ['fsync', 'LOCKED', [9, 5, 4, 0], [0, 0, 2, 3]],
    ],
  },
  'bundle-prod': {
    seed: 451, lane: 'prod', other: 'preprod', minEach: 6, minPlatforms: 2, minTotal: 17,
    rows: [
      ['bundle', 'E_SIZE', [6, 2, 3, 6], [2, 4, 0, 0]],
      ['bundle-css', 'E_SIZE', [5, 5, 6, 4], [3, 4, 1, 0]],
      ['bundle-js', 'E_PATH', [1, 8, 6, 1], [4, 1, 5, 2]],
      ['bundle-js', 'E_SIZE', [5, 5, 2, 5], [2, 4, 0, 2]],
      ['bundle', 'E_PATH', [1, 2, 3, 11], [4, 4, 4, 0]],
    ],
  },
  'runner-debug': {
    seed: 739, lane: 'debug', other: 'opt', minEach: 4, minPlatforms: 3, minTotal: 16,
    rows: [
      ['worker', 'EXIT_1', [4, 4, 4, 3], [2, 1, 3, 4]],
      ['workers', 'EXIT_1', [6, 4, 3, 4], [3, 0, 1, 2]],
      ['worker', 'EXIT_11', [3, 5, 5, 3], [3, 3, 4, 2]],
      ['workers', 'EXIT_11', [6, 4, 3, 3], [1, 1, 1, 1]],
      ['queue', 'EXIT_1', [4, 4, 4, 4], [1, 1, 1, 1]],
      ['queue', 'EXIT_11', [3, 3, 9, 3], [1, 2, 0, 0]],
    ],
  },
  'search-migrate': {
    seed: 2291, lane: 'migrate', other: 'rollback', minEach: 3, minPlatforms: 2, minTotal: 11,
    rows: [
      ['lookup', 'E404', [7, 2, 1, 2], [0, 1, 0, 1]],
      ['lookup', 'E400', [5, 3, 0, 2], [1, 1, 0, 2]],
      ['index', 'E404', [0, 3, 3, 4], [3, 3, 3, 3]],
      ['index', 'E400', [2, 1, 6, 2], [3, 0, 0, 4]],
      ['suggest', 'E400', [3, 1, 3, 3], [1, 5, 2, 1]],
    ],
  },
  'sync-patch': {
    seed: 964, lane: 'patch', other: 'main', minEach: 5, minPlatforms: 3, minTotal: 18,
    rows: [
      ['pull', 'CONFLICT', [5, 6, 6, 1], [3, 3, 2, 0]],
      ['pull', 'OFFLINE', [5, 5, 5, 2], [0, 1, 1, 1]],
      ['push', 'CONFLICT', [5, 4, 5, 4], [1, 0, 1, 0]],
      ['push', 'OFFLINE', [4, 5, 5, 5], [2, 3, 1, 2]],
      ['merge', 'CONFLICT', [8, 3, 4, 5], [1, 5, 2, 2]],
      ['merge', 'OFFLINE', [5, 1, 5, 7], [2, 1, 3, 2]],
    ],
  },
};

export const taskIds = Object.keys(scenarios);

export function fixture(id) {
  if (!taskIds.includes(id)) throw new Error('Unknown pilot task ' + id);
  const { seed, other, rows, ...policy } = scenarios[id];
  const records = [];
  for (const [check, code, counts, noise] of rows) {
    for (const [lane, vector] of [[policy.lane, counts], [other, noise]]) {
      vector.forEach((count, i) => {
        for (let k = 0; k < count; k++) records.push([lane, platforms[i], check, code]);
      });
    }
  }
  const random = createSeededRng(seed);
  for (let i = records.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [records[i], records[j]] = [records[j], records[i]];
  }
  return { ...policy, records };
}
