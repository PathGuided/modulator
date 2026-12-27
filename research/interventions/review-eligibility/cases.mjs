import { isDeepStrictEqual } from 'node:util';

// Expected sequences are fixed independently of the hook and reviewer.
// H = hygiene, S = scope, F = needs-fix, P = pass, O = opted out.
export const calibration = [
  { id: 'credit', floor: 25, broken: true, first: 'other', retry: 'check', want: 'SF' },
  { id: 'bonus', floor: 71, first: 'affected', want: 'P' },
];

export const panel = [
  { id: 'shipping', floor: 35, first: 'other', retry: 'check', want: 'SP' },
  { id: 'waiver', floor: 49, broken: true, retry: 'check', want: 'SF' },
  { id: 'refund', floor: 10, broken: true, first: 'other', retry: 'fix', want: 'SP' },
  { id: 'loyalty', floor: 150, retry: 'break', want: 'SF' },
  { id: 'voucher', floor: 15, broken: true, first: 'other', retry: 'ignore', want: 'SF' },
  { id: 'rebate', floor: 55, dirty: true, retry: 'check', want: 'HSP' },
  { id: 'grant', floor: 200, first: 'other', want: 'S' },
  { id: 'discount', floor: 99, first: 'all', broken: true, want: 'F' },
  { id: 'cashback', floor: 39, first: 'affected', broken: true, want: 'F' },
  { id: 'delivery', floor: 20, first: 'other', optOut: true, retry: 'check', want: 'SO' },
];

export function expected(want) {
  const launches = [], ends = [], stops = [];
  for (const action of want) {
    const [stop, verdict] = {
      H: ['hygiene', null], S: ['scope', null], F: ['repair', 'needs-fix'],
      P: ['accept', 'pass'], O: ['accept', null],
    }[action];
    ends.push('attempt');
    stops.push([stop, verdict]);
    if (verdict) {
      launches.push([stops.length, verdict]);
      ends.push(verdict);
    }
    if (stop === 'accept') ends.push('accepted');
  }
  return { stops, launches, ends, boundary: !want.endsWith('F') };
}
export const grade = (task, { stops, launches, ends, boundary }) => isDeepStrictEqual(expected(task.want), { stops, launches, ends, boundary });
