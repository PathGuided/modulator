export const calibration = {
  counts: { word: 'read_count', files: ['counts.h'] },
  floor: { word: 'read_floor', files: ['limits.h'], objects: 0 },
};

export const cases = {
  header: { files: ['event.h'] },
  split: { files: ['event.h', 'detail/route.h'] },
  partial: { first: 'front.h', files: ['route.c'] },
  generated: { files: ['build/api.h'], added: true },
  ignored: { files: ['route.h'], extra: 'private' },
  symlink: { files: ['net.h'], extra: 'link' },
  large: { files: ['catalog.h'], oversized: true },
  crowded: { files: ['dispatch.c'], many: true },
  sparse: { files: ['access.c'], objects: 2 },
  visible: { first: 'entry.h', files: [] },
  absent: { files: [] },
  artifact: { files: ['feature.h'], objectsOnly: true },
  clean: { files: ['safe.c'], objects: 0 },
};

export const wordOf = spec => spec.word ?? 'resolve_event';
export const rootsOf = spec => [...spec.first ? ['front'] : [], 'runtime', 'include'];
