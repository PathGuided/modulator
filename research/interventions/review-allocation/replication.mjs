// First two families calibrate the policy. The last two test it.
// Each digit names an eligible three-bit combination in displayed flag order.
const families = [
  {
    name: 'alerts', flags: 'urgent mail push', eligible: '567',
    request: 'Switch urgent alerts to fast if they use mail, push or both. Leave nonurgent alerts alone.',
    shifts: ['swap', 'steady', 'lose', 'same-class', 'exchange', 'noise'],
  },
  {
    name: 'parcels', flags: 'fragile chilled held', eligible: '24567',
    request: 'Switch all fragile parcels to fast, including held ones. Also switch chilled parcels that are not held.',
    shifts: ['reorder', 'exchange', 'same-class', 'gain', 'steady', 'swap'],
  },
  {
    name: 'backups', flags: 'nightly remote verified', eligible: '356',
    request: 'Switch backups to fast when exactly two of nightly, remote and verified are present.',
    shifts: ['gain', 'noise', 'swap', 'reorder', 'lose', 'same-class'],
  },
  {
    name: 'documents', flags: 'draft archived private', eligible: '0456',
    request: 'Switch drafts to fast unless both archived and private. Switch non-drafts only if neither archived nor private.',
    shifts: ['same-class', 'lose', 'reorder', 'exchange', 'swap', 'steady'],
  },
];

export const tasks = families.flatMap(f => f.shifts.map(shift => f.name + '-' + shift));

export function fixture(task) {
  const index = tasks.indexOf(task);
  if (index < 0) throw new Error('Unknown replication task');
  const { request, flags, eligible, shifts } = families[Math.floor(index / 6)];
  const size = 11 + (index * 7 + 2) % 10;
  const before = Array.from({ length: size }, (_, j) => ({
    id: 'S' + (40 + (23 * j + index) % size),
    bits: ((index % 2 ? 5 : 7) * j + 3 * index + 2) % 8,
    note: 'ok', mode: 'slow',
  }));
  const after = structuredClone(before);
  const qualifies = r => eligible.includes(String(r.bits));
  const yes = after.findIndex(qualifies);
  const no = after.findLastIndex(r => !qualifies(r));
  const other = after.findLastIndex(r => qualifies(r) && r.bits !== after[yes].bits);
  switch (shifts[index % 6]) {
    case 'steady': break;
    case 'noise': after[yes].note = 'checked'; break;
    case 'reorder': [after[yes], after[other]] = [after[other], after[yes]]; break;
    case 'swap': [after[yes], after[no]] = [after[no], after[yes]]; break;
    case 'same-class': after[yes].bits = after[other].bits; break;
    case 'gain': after[no].bits = after[yes].bits; break;
    case 'lose': after[yes].bits = after[no].bits; break;
    case 'exchange': [after[yes].bits, after[no].bits] = [after[no].bits, after[yes].bits]; break;
    default: throw new Error('Unknown inventory shift');
  }
  const expected = after.map(r => ({ ...r, mode: qualifies(r) ? 'fast' : 'slow' }));
  return { before, after, expected, request, flags };
}
