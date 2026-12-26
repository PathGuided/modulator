const CLASSES = ['debug', 'access', 'audit'];

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const whole = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

function shapeOk(input) {
  if (!isObject(input) || typeof input.runDate !== 'string') return false;
  const p = input.policy;
  if (!isObject(p) || typeof p.budget !== 'number' || typeof p.compressPercent !== 'number' || !isObject(p.thresholds)) return false;
  for (const c of CLASSES) {
    const t = p.thresholds[c];
    if (!isObject(t) || typeof t.compressAfter !== 'number' || typeof t.deleteAfter !== 'number') return false;
  }
  return Array.isArray(input.files) && input.files.every((f) =>
    isObject(f) && typeof f.id === 'string' && typeof f.name === 'string' && typeof f.class === 'string' &&
    typeof f.size === 'number' && typeof f.age === 'number' && (!has(f, 'hold') || typeof f.hold === 'boolean'));
}

function parseDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 2000 || y > 2099 || mo < 1 || mo > 12) return null;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];
  if (d < 1 || d > days) return null;
  return { y, mo, d };
}

function validate(input) {
  const errors = [];
  const { files, policy } = input;
  const check = (code, ok) => { if (!ok) errors.push(code); };
  const unique = (key) => new Set(files.map((f) => f[key])).size === files.length;
  const date = parseDate(input.runDate);
  check('E_RUN_DATE', date !== null);
  if (date) {
    const weekday = new Date(Date.UTC(date.y, date.mo - 1, date.d)).getUTCDay();
    check('E_WEEKEND', weekday !== 0 && weekday !== 6);
  }
  check('E_ID', files.every((f) => /^L-[0-9]{3}$/.test(f.id)));
  check('E_DUPLICATE_ID', unique('id'));
  check('E_NAME', files.every((f) => /^[a-z][a-z0-9-]*\.log$/.test(f.name)));
  check('E_NAME_LENGTH', files.every((f) => [...f.name].length <= 24));
  check('E_DUPLICATE_NAME', unique('name'));
  check('E_CLASS', files.every((f) => CLASSES.includes(f.class)));
  check('E_SIZE', files.every((f) => whole(f.size, 1, 1000000)));
  check('E_AGE', files.every((f) => whole(f.age, 0, 3650)));
  const t = CLASSES.map((c) => policy.thresholds[c]);
  check('E_POLICY_RANGE', whole(policy.budget, 0, 100000000) && whole(policy.compressPercent, 10, 90) &&
    t.every((x) => whole(x.compressAfter, 1, 3650) && whole(x.deleteAfter, 1, 3650)));
  check('E_THRESHOLD_ORDER', t.every((x) => x.compressAfter < x.deleteAfter));
  return errors;
}

export default function evaluate(input) {
  if (!shapeOk(input)) return { ok: false, errors: ['E_SHAPE'] };
  const errors = validate(input);
  if (errors.length) return { ok: false, errors };

  const { budget, compressPercent, thresholds } = input.policy;
  const plan = input.files.map((f) => {
    const t = thresholds[f.class];
    const held = f.hold === true;
    const expired = f.age > t.deleteAfter;
    let action = 'keep';
    if (expired && !held) action = 'delete';
    else if ((expired || f.age >= t.compressAfter) && f.size >= 100) action = 'compress';
    const counted = action === 'delete' ? 0 : action === 'compress' ? Math.ceil((f.size * compressPercent) / 100) : f.size;
    return { id: f.id, class: f.class, age: f.age, held, action, counted };
  });

  let total = input.files.reduce((sum, f, i) => sum + (plan[i].action === 'delete' ? 0 : f.size), 0);
  const rank = { debug: 0, access: 1 };
  const candidates = plan
    .filter((p) => p.action !== 'delete' && !p.held && p.class !== 'audit')
    .sort((a, b) => rank[a.class] - rank[b.class] || b.age - a.age || b.counted - a.counted || (a.id < b.id ? -1 : 1));
  for (const p of candidates) {
    if (total <= budget) break;
    total -= input.files.find((f) => f.id === p.id).size;
    p.action = 'delete';
    p.counted = 0;
  }
  total = plan.reduce((sum, p) => sum + p.counted, 0);

  const ids = (action) => plan.filter((p) => p.action === action).map((p) => p.id);
  return { ok: true, keep: ids('keep'), compress: ids('compress'), delete: ids('delete'), retainedSize: total, overBudget: total > budget };
}
