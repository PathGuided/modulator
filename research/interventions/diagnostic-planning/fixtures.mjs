// Each probe lists the indices of individual defects predicted to make it fail.
// Each family includes a clean program (index 0) and six possible defects.
// Programs execute independently of predictions, including with two defects.
const widths = [0, 2, 3, 4, 5, 6, 8];
const archive = {
  names: ['clean', 'two', 'three', 'four', 'five', 'six', 'eight'],
  probes: [
    [30, '36'], [24, '4'], [15, '1356'], [12, '46'], [8, '245'],
    [6, '346'], [5, '12356'], [4, '2456'], [3, '13456'], [2, '23456'],
  ].map(([size, fails]) => ({ name: String(size), size, fails })),
  // An exporter accidentally omits the last partial page of a chunked write.
  failed({ size }, defects) {
    let rows = Array.from({ length: size }, (_, i) => i);
    for (const defect of defects) {
      const page = widths[defect];
      const written = [];
      for (let i = 0; i + page <= rows.length; i += page) written.push(...rows.slice(i, i + page));
      rows = written;
    }
    return rows.length !== size;
  },
};

const valid = { sku: 'A', units: 1, region: 'eu', tenant: 'shop', archived: false, price: 2 };
const invalid = {
  a: { sku: '' }, b: { units: -1 }, c: { region: 'test' },
  d: { tenant: 'other' }, e: { archived: true }, f: { price: 0 },
};
const checks = [
  row => row.sku.length > 0, row => row.units > 0, row => ['eu', 'us'].includes(row.region),
  row => row.tenant === 'shop', row => !row.archived, row => row.price > 0,
];
const importer = {
  names: ['clean', 'sku', 'units', 'region', 'tenant', 'archive', 'price'],
  probes: [
    ['abc', '123'], ['def', '456'], ['ade', '145'], ['bcf', '236'], ['ac', '13'],
    ['bf', '26'], ['de', '45'], ['a', '1'], ['b', '2'], ['d', '4'],
  ].map(([name, fails]) => ({ name, size: name.length, fails })),
  // Every row violates one requirement. A missing guard lets some through.
  failed({ name }, defects) {
    const rows = [...name].map(key => ({ ...valid, ...invalid[key] }));
    return rows.filter(row => checks.every((check, i) => defects.includes(i + 1) || check(row))).length > 0;
  },
};

const modules = ['clean', 'auth', 'stock', 'locale', 'icons', 'theme', 'docs'];
const imports = {
  account: ['auth', 'stock'], copy: ['locale', 'docs'], brand: ['icons', 'theme'],
  help: ['copy', 'icons'], checkout: ['account', 'brand'], login: ['auth', 'icons'],
  console: ['stock', 'locale', 'theme'],
};
const build = {
  names: modules,
  probes: [
    ['account', 3, '12'], ['copy', 3, '36'], ['brand', 3, '45'], ['help', 5, '346'],
    ['checkout', 7, '1245'], ['login', 3, '14'], ['console', 4, '235'],
  ].map(([name, size, fails]) => ({ name, size, fails })),
  // Each affected module is absent from the build environment.
  failed({ name }, defects) {
    const missing = defects.map(i => modules[i]);
    function resolves(module) {
      return !missing.includes(module) && (imports[module] ?? []).every(resolves);
    }
    return !resolves(name);
  },
};

export const fixtures = { archive, importer, build };
