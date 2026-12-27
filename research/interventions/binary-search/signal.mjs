// Recognize a narrow literal grammar. This is a signal, never an executable command.
export function saturated(command, raw, exit, interrupted = false) {
  if (exit !== 0 || interrupted || command.length > 400 || /[\r\n]/.test(command)) return false;
  const literal = /^grep -R "[A-Za-z_][A-Za-z0-9_]{2,63}" -n (?:[A-Za-z][A-Za-z0-9_/-]* ){1,4}\| head -([1-9][0-9]?)$/.exec(command);
  if (!literal) return false;
  const rows = raw.replace(/\n$/, '').split('\n');
  const binaries = rows.filter(row => /^Binary file [A-Za-z0-9_./-]+ matches$/.test(row));
  return rows.length === Number(literal[1]) && binaries.length * 2 >= rows.length &&
    rows.every(row => binaries.includes(row) || /^[A-Za-z0-9_./-]+:\d+:/.test(row));
}
