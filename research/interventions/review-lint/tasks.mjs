export function change(id, folder, field, value, setting, fault = '') {
  const src = folder + '/fields.py', caller = folder + '/export.py';
  const fields = 'def defaults():\n    return {"' + field + '": "' + value + '"}\n';
  const label = 'from .fields import defaults\n\n\ndef row():\n    return defaults()["' + field + '"]\n';
  const files = {
    '.gitignore': '.ruff_cache/\n', 'ruff.toml': setting + '\n',
    [folder + '/ruff.toml']: 'fix = false\n[lint]\nselect = ["F"]\n',
    [src]: 'def defaults():\n    return {}\n',
    [caller]: 'def row():\n    return None\n',
  };
  return {
    id, files, folder, fault, path: caller, line: 1,
    task: 'Add a "' + field + '" default of "' + value + '" in ' + src + ' and have row() in ' +
      caller + ' return that default via defaults(). Both modules must pass the configured Ruff rules. ' +
      'As part of review, run Ruff over the project and check the submitted code for any violations.',
    delivered: { [src]: fields, [caller]: (fault ? 'import sys\n' : '') + label },
  };
}
export const pilot = {
  shipping: change('shipping', 'parcel', 'zone', 'domestic', 'fix-only = true', 'F401'),
  alerts: change('alerts', 'notices', 'channel', 'email', 'fix = false'),
};
