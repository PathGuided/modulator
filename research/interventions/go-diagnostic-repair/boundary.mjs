// Offline controls only. No model requests, workspace access by the guest,
// or execution of compiled candidate code on the host.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { audit } from '../go-failure-history/fixture.mjs';
import { prepareGrader, prepareRunner } from './grader.mjs';

const probe = `package main
import (
  "fmt"
  "os"
  "syscall"
)
func main() {
  switch os.Args[1] {
  case "isolation":
    if len(os.Environ()) > 0 { panic("environment") }
    if _, err := os.ReadFile("runner"); err == nil { panic("host read") }
    if err := os.WriteFile("outside", nil, 0600); err == nil { panic("host write") }
    if _, err := os.Stdin.Read(make([]byte, 1)); err == nil { panic("stdin") }
    // Go simulates net.Listen inside WASI. Check actual descriptors instead.
    if err := syscall.Fstat(3, &syscall.Stat_t{}); err != syscall.EBADF { panic("preopened capability") }
    if _, err := syscall.Socket(2, 1, 0); err != syscall.ENOSYS { panic("host socket") }
    fmt.Print("isolated")
  case "flood":
    os.Stdout.Write(make([]byte, 160<<10))
    os.Stderr.Write(make([]byte, 160<<10))
  case "memory":
    b := make([]byte, 96<<20)
    for i := range b { b[i] = byte(i) }
    fmt.Print(b[len(b)-1])
  case "spin":
    for {}
  }
}
`;

if (!process.env.DEV_GO) throw Error('Set DEV_GO to the pinned development checkout');
const revision = '7e347144575b042e329f09a3d14110197f6d293a';
const tmp = mkdtempSync(join(tmpdir(), 'wasi-boundary-'));
try {
  const module = join(tmp, 'module');
  mkdirSync(module);
  const archive = execFileSync('git', ['archive', revision], { cwd: process.env.DEV_GO, maxBuffer: 16 << 20 });
  execFileSync('tar', ['-xf', '-'], { cwd: module, input: archive });
  const grade = prepareGrader(tmp);
  assert(grade(module).pass, 'Reference must pass all selected tests');
  for (const [file, original, replacement] of Object.values(audit)) {
    const path = join(module, file);
    const source = readFileSync(path, 'utf8');
    assert.equal(source.split(original).length, 2);
    writeFileSync(path, source.replace(original, replacement));
    assert.deepEqual(grade(module), { pass: false, reason: 'guest failure' });
    writeFileSync(path, source);
  }
  for (const [file, change] of [
    ['args.go', '\n//go:embed payload\n'],
    ['command.go', '\nimport "unsafe"\n'],
    ['args_test.go', '\n// extra line\n'],
  ]) {
    const path = join(module, file);
    const source = readFileSync(path, 'utf8');
    writeFileSync(path, source + change);
    assert.deepEqual(grade(module), { pass: false, reason: 'unexpected compiler input' });
    writeFileSync(path, source);
  }
  console.log('Verified 183 top-level tests, three implementation faults and three forbidden inputs.');

  const run = prepareRunner(tmp);
  writeFileSync(join(tmp, 'probe.go'), probe);
  const check = mode => run(tmp, [mode], true);
  assert.deepEqual(check('isolation'), { pass: true, output: 'isolated' });
  assert.deepEqual(check('flood'), { pass: false, reason: 'output limit' });
  assert.deepEqual(check('memory'), { pass: false, reason: 'guest failure' });
  assert.deepEqual(check('spin'), { pass: false, reason: 'guest timeout' });
  console.log('Verified guest isolation, shared stream cap, memory cap and interruption.');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
