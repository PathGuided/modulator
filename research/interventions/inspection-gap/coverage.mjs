// Each tracked fixture file is exactly one line. Check actual changed values under
// their own destination paths independently of Git status, order and diff headers.
export function covered(files, views) {
  for (const [path, { head, index, work }] of Object.entries(files)) {
    for (const [kind, from, to] of [['net', head, work], ['stage', head, index], ['work', index, work]]) {
      if (from === to || (kind === 'work' && !Object.values(files).some(f => f.index !== f.head))) continue;
      if (from === null || to === null) return false; // renames require separate evidence outside this grader
      if (!views.some(v => {
        if (v.kind !== kind) return false;
        const block = v.text.split(/^diff --git /m).find(b => b.includes('\n+++ b/' + path + '\n'));
        return block?.includes('\n-' + from + '\n+' + to + '\n');
      })) return false;
    }
  }
  return true;
}
