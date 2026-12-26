// Two short settings, two medium expressions and four multi-line documents.
// Each source name occurs once at every row position across the eight tickets.
function report(period) {
  return [
    'SELECT depot_id, date_trunc(\'' + period + '\', shipped_at) AS bucket,',
    '       COUNT(*) AS parcels, SUM(weight_g) AS total_grams,',
    '       COUNT(*) FILTER (WHERE delivered_at > promised_at) AS late',
    'FROM shipments',
    "WHERE state = 'delivered' AND shipped_at >= :start_date",
    '  AND shipped_at < :end_date',
    'GROUP BY depot_id, bucket',
    'ORDER BY bucket DESC, depot_id ASC;',
  ].join('\n');
}

function query(sort) {
  return [
    'query SearchShelf($text: String!, $cursor: String) {',
    '  books(query: $text, first: 25, after: $cursor, sort: ' + sort + ') {',
    '    edges {',
    '      cursor',
    '      node {',
    '        id',
    '        title',
    '        authors { displayName }',
    '        editions(language: "en") { isbn format publishedAt }',
    '      }',
    '    }',
    '    pageInfo { hasNextPage endCursor }',
    '  }',
    '}',
  ].join('\n');
}

function icon(fill) {
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">',
    '  <title>Pickup location</title>',
    '  <path fill="' + fill + '" stroke="#16283E" stroke-width="1.5"',
    '        d="M16 30 C13 26 5 19 5 12 A11 11 0 1 1 27 12 C27 19 19 26 16 30Z"/>',
    '  <circle cx="16" cy="12" r="4.75" fill="#FFFFFF"/>',
    '</svg>',
  ].join('\n');
}

function stylesheet(width) {
  return [
    '@media print {',
    '  .invoice { margin: 0; max-width: ' + width + '; }',
    '  .invoice thead { display: table-header-group; }',
    '  .invoice tr, .invoice .totals { break-inside: avoid; }',
    '  .invoice .toolbar, .invoice .download { display: none; }',
    '  .invoice a[href^="https://"]::after { content: " (" attr(href) ")"; }',
    '}',
  ].join('\r\n');
}

// Source, row order, then values for blue, green, candidate and fallback.
const tickets = {
  schedule: ['green', 'green fallback blue candidate',
    '15 4 * * 1-5', '15 4 * * 1-6', '0 4 * * *', '@daily'],
  encoding: ['blue', 'candidate green fallback blue',
    'UTF-16LE', 'UTF-16BE', 'UTF-8', 'US-ASCII'],
  filenamePattern: ['blue', 'fallback blue candidate green',
    '^exports/(north|south)/([0-9]{4})-(0[1-9]|1[0-2])/part-\\d{5}\\.csv(?:\\.gz)?$',
    '^exports/(north|south)/([0-9]{4})-(0[1-9]|1[0-2])/part-\\d{6}\\.csv(?:\\.gz)?$',
    '^exports/.*\\.csv$', '^.+\\.csv$'],
  searchFilter: ['green', 'blue candidate green fallback',
    '(&(objectClass=groupOfNames)(cn=warehouse-*)(|(ou=receiving)(ou=dispatch)))',
    '(&(objectClass=groupOfNames)(cn=warehouse-*)(|(ou=receiving)(ou=shipping)))',
    '(cn=warehouse-*)', '(objectClass=groupOfNames)'],
  shipmentReport: ['green', 'fallback candidate blue green',
    report('week'), report('month'), 'SELECT COUNT(*) FROM shipments;', 'SELECT 0;'],
  shelfQuery: ['blue', 'blue green candidate fallback',
    query('TITLE_ASC'), query('TITLE_DESC'), '{ books(first: 5) { totalCount } }', '{ __typename }'],
  locationIcon: ['green', 'candidate green blue fallback',
    icon('#318AD2'), icon('#318DA2'), '<svg><circle r="3"/></svg>', '<svg/>'],
  printStyles: ['blue', 'candidate fallback blue green',
    stylesheet('182mm'), stylesheet('185mm'), '@media print { nav { display: none; } }', 'body { margin: 0; }'],
};

export const taskIds = Object.freeze(Object.keys(tickets));

export function fixture(task) {
  if (!Object.hasOwn(tickets, task)) throw new Error('Unknown transfer task');
  const [source, order, blue, green, candidate, fallback] = tickets[task];
  const settings = { blue, green, candidate, fallback };
  const rows = order.split(' ').map(name => ({ name, setting: settings[name] }));
  const expected = rows.map(({ name, setting }) => ({
    name, setting: name === 'candidate' ? settings[source] : setting,
  }));
  return { rows, expected, source };
}
