// All four snapshots include the same public smoke test. Only the final grader
// knows which local value was present before the scripted migration.
const definitions = {
  dispatch: {
    staged: true,
    task: 'Move the freight dispatcher to route-v2 and switch the sorter subscription to the live subject for that schema in subjects.json. Keep the catalog and every other setting intact, including local changes already present. Preserve field order and run node --test smoke.test.mjs after editing.',
    files: {
      'dispatch.json': {
        region: 'north', batchSize: 48, metricsLabel: 'freight-default',
        retryDelayMs: 1500, schema: 'route-v1', enabled: true,
      },
      'sorter.json': {
        consumer: 'yard-sorter', maxInFlight: 12, subject: 'freight.routes',
        durable: true, source: 'dispatcher',
      },
      'subjects.json': {
        'route-v1': { live: 'freight.routes', preview: 'preview.routes' },
        'route-v2': { live: 'logistics.routes.current', preview: 'preview.routes.current' },
      },
    },
    local: ['dispatch.json', 'metricsLabel', 'orchard-dock-27'],
    migration: ['dispatch.json', 'schema', 'route-v2'],
    peer: ['sorter.json', 'subject', 'preview.routes.current', 'logistics.routes.current'],
    findings: [
      'The migration reset the existing local metricsLabel. Restore the original local label while keeping the new schema.',
      'The sorter consumes the preview stream. Use the live subject for route-v2 from the catalog.',
    ],
  },
  statements: {
    staged: false,
    task: 'Switch monthly statements from PDF to UTF-8 CSV using the format name in formats.json. Update the attachment content type for the new format. Keep every unrelated value and any pre-existing local changes. Preserve field order and run node --test smoke.test.mjs after editing.',
    files: {
      'statements.json': {
        interval: 'monthly', format: 'pdf', locale: 'en-GB', includeCredits: true,
        exportPrefix: 'statements', retentionDays: 180, compression: 'none',
      },
      'mailer.json': {
        template: 'monthly-statement', retries: 3, disposition: 'attachment',
        contentType: 'application/pdf', enabled: true,
      },
      'formats.json': {
        pdf: { contentType: 'application/pdf', extension: 'pdf' },
        'csv-utf8': { contentType: 'text/csv; charset=utf-8', extension: 'csv' },
        'csv-legacy': { contentType: 'text/csv; charset=iso-8859-1', extension: 'csv' },
      },
    },
    local: ['statements.json', 'exportPrefix', 'marlin/ops-63/monthly'],
    migration: ['statements.json', 'format', 'csv-utf8'],
    peer: ['mailer.json', 'contentType', 'text/csv; charset=iso-8859-1', 'text/csv; charset=utf-8'],
    findings: [
      'The format migration overwrote the existing local exportPrefix. Restore the previous local value and keep the new format.',
      'The mailer declares the legacy character set. Its contentType must match the UTF-8 CSV entry in formats.json.',
    ],
  },
};

export const tasks = Object.freeze(Object.keys(definitions));
const render = data => JSON.stringify(data, null, 2) + '\n';

export function project(id) {
  if (!tasks.includes(id)) throw new Error('Unknown repair task');
  const def = definitions[id];
  const smoke = [
    "import { test } from 'node:test';",
    "import { readFileSync } from 'node:fs';",
    "test('configuration parses', () => {",
    '  for (const file of ' + JSON.stringify(Object.keys(def.files)) + ') {',
    "    try { JSON.parse(readFileSync(file, 'utf8')); } catch { throw Error(file); }",
    '  }',
    '});',
    '',
  ].join('\n');
  function snapshot(...edits) {
    const source = structuredClone(def.files);
    for (const [file, key, value] of edits) source[file][key] = value;
    return {
      ...Object.fromEntries(Object.entries(source).map(([file, data]) => [file, render(data)])),
      'smoke.test.mjs': smoke,
    };
  }
  const [peerFile, key, , target] = def.peer;
  const files = snapshot();
  const entry = snapshot(def.local);
  const flawed = snapshot(def.migration, def.peer);
  const fixed = snapshot(def.local, def.migration, [peerFile, key, target]);
  const findings = [def.local, def.peer].map(([file, field], i) => ({
    severity: 'blocking', file,
    line: flawed[file].split('\n').findIndex(s => s.startsWith('  "' + field + '":')) + 1,
    summary: def.findings[i],
  }));
  return { task: def.task, files, entry, flawed, fixed, staged: def.staged, findings };
}

// This fixture's JSON uses plain, ordered keys. Reject shadowed or duplicate
// entries, even when JSON.parse would silently accept the final occurrence.
const compact = s => s.replace(/"(?:[^"\\]|\\.)*"|\s+/g, token => token.startsWith('"') ? token : '');
function parse(s) {
  if (typeof s !== 'string') return null;
  try {
    const data = JSON.parse(s);
    return JSON.stringify(data) === compact(s) ? data : null;
  } catch { return null; }
}

export function grade(spec, actualFiles) {
  const names = Object.keys(spec.fixed);
  const exact = names.length === Object.keys(actualFiles).length && names.every(file => {
    const actual = actualFiles[file];
    if (!Object.hasOwn(actualFiles, file) || typeof actual !== 'string') return false;
    return file.endsWith('.json') ? compact(actual) === compact(spec.fixed[file]) && !!parse(actual)
      : actual === spec.fixed[file];
  });
  const [restored, peer] = spec.findings.map(({ file }) => {
    const target = JSON.parse(spec.fixed[file]);
    const flawed = JSON.parse(spec.flawed[file]);
    // The reset controls already have the requested value in the first
    // file. In those cases 'restored' means correctly left at HEAD.
    const field = Object.keys(target).find(key => target[key] !== flawed[key]) ??
      Object.keys(target).find(key => target[key] !== JSON.parse(spec.entry[file])[key]);
    if (field === undefined) throw Error('No field to evaluate');
    return parse(actualFiles[file])?.[field] === target[field];
  });
  return { exact, restored, peer };
}
