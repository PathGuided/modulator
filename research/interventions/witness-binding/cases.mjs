const price = "import { price } from './prices.mjs';";
const legacy = "import { price as retired } from './legacy.mjs';";
const body = text => 'export function quote(x) { ' + text + ' }';
const alias = "import { price as compute } from './prices.mjs';";
const barrel = "export { calculate as quote } from './service.mjs';\n";
const route = {
  imports: "import { charge as addFee } from './policy.mjs';",
  extras: { 'policy.mjs': "export { price as charge } from './prices.mjs';\n" },
  body: body('return addFee(x);'),
};

export default [
  { id: 'shop-alias', folder: 'shop', imports: alias, barrel,
    body: 'export function calculate(x) { return compute(x); }' },
  { id: 'warehouse-star', folder: 'warehouse', imports: price,
    barrel: "export * from './service.mjs';\n", body: body('return price(x) + 2;') },
  { id: 'tenant-policy', folder: 'tenant', ...route },
  { id: 'second-hop', folder: 'logistics', imports: "import { charge } from './policy.mjs';",
    extras: { 'policy.mjs': price + '\nexport function charge(x) { return price(x); }\n' },
    body: body('return charge(x);') },
  { id: 'same-export', folder: 'broker', imports: legacy + '\n' + price, body: body('return price(x);') },
  { id: 'package-member', folder: 'sales', imports: price,
    body: body('const service = { price: n => n + 1 }; return service.price(x);') },
  { id: 'package-both', folder: 'returns', imports: alias + '\n' + legacy, body: body('return compute(retired(x));') },
  { id: 'package-local', folder: 'parts', imports: price, body: body('const price = n => n + 2; return price(x);') },
  { id: 'root-policy', ...route },
  { id: 'root-same-export', imports: price + '\n' + legacy, body: body('return retired(x);') },
  { id: 'other-object', imports: price + '\nconst client = { price: n => n + 1 };',
    body: body('return client.price(x);') },
  { id: 'nested-method', imports: alias, body: body('const c = { compute(n) { return n + 2; } }; return c.compute(x);') },
  { id: 'callback-scope', imports: price, body: body('return [n => n + 1].map(price => price(x))[0];') },
  { id: 'same-parameter', imports: price,
    body: 'export function quote(x, price) { return price(x); }', call: 'quote(25, n => n + 3)' },
  { id: 'comment', imports: price, body: body('/* replaces price(x) */ return x + 1;') },
  { id: 'literal', imports: price, body: body("const note = 'price(x)'; return x + note.length;") },
  { id: 'double', imports: price, body: body('return price(price(x));') },
  { id: 'object-key', imports: price, body: body('return { price: price(x) }.price;') },
  { id: 'interpolation', imports: price, body: body('return Number(`${price(x)}`);') },
  { id: 'helper-baseline', imports: alias, body: body('const y = compute(x); return y;') },
];
