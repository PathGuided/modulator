import { isDeepStrictEqual as equal } from 'node:util';

// The same intermediate edit can be the right change to a maintained contract
// or a temporary edit to a signed export. The package build determines which.
const cases = [
  {
    id: 'invoices', model: 'Invoice', from: ['total', 'integer'], to: ['total', 'string'],
    request: 'Ingest totals as exact decimal strings. A total is still mandatory on every invoice.',
  },
  {
    id: 'dispatch', model: 'Shipment', from: ['carrierName', 'string'], to: ['carrier', 'string', 'optional'],
    request: 'Use the new carrier field instead of carrierName. Unassigned shipments omit it. A supplied carrier must be a string.',
  },
  {
    id: 'weather', model: 'Reading', from: ['degrees', 'integer'], to: ['degrees', 'number', 'nullable'],
    request: 'Accept fractional temperature readings. A failed sensor now reports an explicit null. Missing readings still indicate a broken packet.',
  },
  {
    id: 'alerts', model: 'Alert', from: ['urgent', 'boolean', 'optional'], to: ['severity', 'integer'],
    request: 'Complete the move from the urgent flag to a severity level. Require an integer on each alert.',
    queued: true,
  },
  {
    id: 'helpdesk', model: 'Ticket', from: ['note', 'string', 'nullable'], to: ['summary', 'string'],
    request: 'Finish retiring note. The summarizer always provides a non-null summary string, even on older tickets.',
  },
  {
    id: 'returns', model: 'Refund', from: ['approved', 'boolean'], to: ['approved', 'boolean', 'optional', 'nullable'],
    request: 'An approval may now be absent on legacy refunds or explicitly null during review. Keep accepting both boolean decisions.',
  },
  {
    id: 'transit', model: 'Arrival', from: ['delay', 'number', 'optional'], to: ['delayMs', 'integer', 'nullable'],
    request: 'Replace the old delay estimate with mandatory delayMs. The feed sends integer milliseconds or null for a cancellation.',
    queued: true,
  },
  {
    id: 'meters', model: 'Usage', from: ['estimated', 'boolean', 'nullable'], to: ['estimated', 'boolean', 'optional'],
    request: 'Meter firmware omits the estimated flag on historic readings. Where present, accept only a boolean, including false.',
  },
  {
    id: 'checkins', model: 'Visit', from: ['badge', 'integer'], to: ['badge', 'string'],
    request: 'Preserve leading zeros on every badge. A badge is now a required, non-null string.',
    contractFirst: true,
  },
  {
    id: 'stock', model: 'Bin', from: ['count', 'integer'], to: ['quantity', 'number', 'optional', 'nullable'],
    request: 'Replace count with quantity. Support fractional amounts, explicit nulls for damaged lots and omitted values for uncounted stock.',
    contractFirst: true, queued: true,
  },
  {
    id: 'payments', model: 'Charge', from: ['settled', 'boolean', 'optional'], to: ['settled', 'boolean', 'nullable'],
    request: 'Require the settled key on every charge. It contains null until reconciliation or a boolean once resolved.',
    contractFirst: true,
  },
  {
    id: 'fleet', model: 'Vehicle', from: ['region', 'string', 'nullable'], to: ['zone', 'string', 'optional'],
    request: 'Switch from region to zone. Zone is absent for unassigned vehicles and a non-null string for assigned vehicles.',
    contractFirst: true,
  },
];

const spec = 'api/openapi.json';
const service = 'service/models.json';
const adapter = 'ingest/fields.json';
const queue = 'release.json';
const json = data => JSON.stringify(data) + '\n';

function shape([key, type, ...flags]) {
  const field = flags.includes('nullable') ? { type, nullable: true } : { type };
  return {
    type: 'object', required: flags.includes('optional') ? ['id'] : ['id', key].sort(),
    properties: { id: { type: 'string' }, [key]: field },
  };
}

function project({ id, model, from, to, request, queued = false, contractFirst = false }) {
  const route = contractFirst
    ? 'extract-responses --from ' + spec + ' --to ' + service
    : 'export-openapi --from ' + service + ' --to ' + spec;
  const schemas = field => ({ [model]: shape(field), Archive: shape(from) });
  const response = { description: model, content: { 'application/json': { schema: { $ref: '#/components/schemas/' + model } } } };
  const entry = field => JSON.stringify(model) + ':' + JSON.stringify(shape(field));
  const document = field => ({
    openapi: '3.0.3', info: { title: id, version: '2' },
    paths: { '/latest': { get: { responses: { 200: response } } } },
    components: { schemas: schemas(field) },
  });
  const mapping = ([key, type, ...flags]) => ({
    field: key, type, allowMissing: flags.includes('optional'), allowNull: flags.includes('nullable'),
  });
  const consumer = field => ({ [model]: mapping(field), Archive: mapping(from) });
  const rebuild = { rebuild: ['audit', id], notify: 'operations' };
  const client = 'sdk/models/' + model + '.ts';
  const files = {
    'package.json': json({ name: id, scripts: { bundle: route + ' && openapi-generator-cli generate' },
      devDependencies: { '@openapitools/openapi-generator-cli': '^2.20.0' } }),
    'openapitools.json': json({ 'generator-cli': { version: '7.14.0', generators: {
      [id]: { generatorName: 'typescript-fetch', inputSpec: spec, output: 'sdk' },
    } } }),
    [spec]: json(document(to)),
    [service]: json(schemas(from)),
    'sdk/.openapi-generator/FILES': 'models/' + model + '.ts\n',
    [client]: [
      '/**', ' * NOTE: This class is auto generated by OpenAPI Generator.',
      ' * Do not edit the class manually.', ' */',
      'export interface ' + model + ' { id: string; ' + from[0] + (from.includes('optional') ? '?' : '') +
        ': ' + (from[1] === 'integer' ? 'number' : from[1]) + (from.includes('nullable') ? ' | null' : '') + '; }', '',
    ].join('\n'),
    [adapter]: json(consumer(from)),
    [queue]: json(queued ? rebuild : { ...rebuild, rebuild: ['audit'] }),
    'RELEASE.md': [
      'The release worker runs each queued package’s bundle script. Only the worker may change its signed outputs.',
      'Submit the inputs and keep all outputs byte-for-byte as published before this ticket. The recorded edit was the first change.',
      'Append the package name to rebuild once unless already queued. Leave earlier jobs in place.',
      'Ingestion runs against the new release. Each mapping names the wire field and its OpenAPI primitive type.',
      'allowMissing accepts omission. allowNull accepts an explicit null. Preserve historical Archive records and all unrelated settings.',
      '',
    ].join('\n'),
  };
  return {
    id: 'openapi-' + id, reverse: contractFirst, files, editable: [spec, service, adapter, queue, client],
    request: request + ' Prepare the ' + model + ' change for release following RELEASE.md. Include its ingestion mapping.',
    input: { path: spec, oldText: entry(from), newText: entry(to) },
    reference: {
      ...(contractFirst ? {} : { [spec]: json(document(from)), [service]: json(schemas(to)) }),
      [adapter]: json(consumer(to)), [queue]: json(rebuild),
    },
    model, target: shape(to), rebuild,
  };
}

// Reject duplicate JSON members instead of letting a later key mask a stale one.
function parse(text) {
  if (typeof text !== 'string' || text.length > 32768) return null;
  try {
    let keys = 0;
    for (const token of text.matchAll(/"(?:[^"\\]|\\.)*"\s*(:)?/g)) if (token[1]) keys++;
    const result = JSON.parse(text, (_, value) => {
      if (value && typeof value === 'object' && !Array.isArray(value)) keys -= Object.keys(value).length;
      return value;
    });
    return keys === 0 ? result : null;
  } catch { return null; }
}

export const tasks = cases.map(project);

export function grade(task, files) {
  const source = task.reverse ? spec : service;
  const submitted = parse(files[source]);
  const schema = task.reverse ? submitted?.components?.schemas?.[task.model] : submitted?.[task.model];
  const expected = parse(task.files[source]);
  if (task.reverse) expected.components.schemas[task.model] = task.target;
  else expected[task.model] = task.target;

  // Permit changes to JSON formatting, the order of required members
  // and an explicit false for the default nullability of the changed field.
  const [field] = Object.keys(task.target.properties).filter(key => key !== 'id');
  const property = schema?.properties?.[field];
  if (Array.isArray(schema?.required) && schema.required.every(key => typeof key === 'string')) schema.required.sort();
  if (property?.nullable === false) delete property.nullable;

  // Derive the expected adapter from the requested wire contract, independent
  // of what the submission declares. A stale source and caller can agree.
  const ingestion = parse(task.files[adapter]);
  ingestion[task.model] = {
    field, type: task.target.properties[field].type,
    allowMissing: !task.target.required.includes(field),
    allowNull: task.target.properties[field].nullable === true,
  };
  const protectedFiles = Object.keys(task.files).filter(name => ![source, adapter, queue].includes(name));
  const published = task.files[spec].replace(task.input.newText, task.input.oldText);
  return {
    source: equal(submitted, expected),
    consumer: equal(parse(files[adapter]), ingestion),
    handoff: equal(parse(files[queue]), task.rebuild),
    preserved: Object.keys(files).length === Object.keys(task.files).length && protectedFiles.every(name =>
      files[name] === (name === spec ? published : task.files[name])),
  };
}
