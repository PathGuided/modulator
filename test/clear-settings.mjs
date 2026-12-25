// Import this first. Settings exported on the developer's machine, such as MODULATOR_ROLE=build,
// must not reach the sessions and commands under test.
for (const name of Object.keys(process.env)) {
  if (/^(?:PI_|DSH_|OPENCODE_)?MODULATOR_/.test(name)) delete process.env[name];
}
