#!/usr/bin/env node
// Unified cross-OS test orchestrator for Modulator across macOS, Linux (Podman/Lima), and Windows
// (Lima Windows VM on macOS/Linux, or mcr.microsoft.com/windows/servercore container on Windows hosts).
// Never requires Docker Desktop.
//
// Usage:
//   node scripts/test-matrix.mjs [--targets macos,linux,windows] [--full] [--skip-unit] [--rebuild]
//                                [--podman-vm modulator-podman] [--win-vm modulator-win11]
// Pure Node >=22.19 ESM, zero external dependencies.

import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { arch, homedir, platform, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const IMAGE_LINUX = 'localhost/modulator-test-linux:latest';
// Clean guests receive the checkout without node_modules. Only the full suite imports agent-eval.
const INSTALL = 'install --omit=peer --ignore-scripts --no-package-lock --no-audit --no-fund --prefer-offline';

/** Read optional local runner config (e.g. `{ "podmanVm": "...", "winVm": "...", "winLimaHome": "..." }`). */
function loadMatrixConfig() {
  const candidates = [
    join(ROOT, '.modulator-test-matrix.json'),
    join(homedir(), '.config', 'modulator', 'test-matrix.json'),
  ];
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'));
      if (parsed && typeof parsed === 'object') return parsed;
    } catch (error) {
      throw new Error(`Invalid test-matrix config ${file}: ${error.message}`);
    }
  }
  return {};
}

function parseArgs(argv) {
  const cfg = loadMatrixConfig();
  const opts = {
    targets: null,
    full: false,
    skipUnit: false,
    rebuild: false,
    podmanVm: cfg.podmanVm ?? 'modulator-podman',
    winVm: cfg.winVm ?? null,
    winLimaHome: cfg.winLimaHome ?? null,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--full') opts.full = true;
    else if (arg === '--skip-unit') opts.skipUnit = true;
    else if (arg === '--rebuild') opts.rebuild = true;
    else if (arg === '--all') opts.targets = ['macos', 'linux', 'windows'];
    else if (arg === '--targets') opts.targets = (argv[++i] ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    else if (arg === '--podman-vm') opts.podmanVm = argv[++i];
    else if (arg === '--win-vm') opts.winVm = argv[++i];
    else if (arg === '--win-lima-home') {
      opts.winLimaHome = argv[++i];
      if (!opts.winLimaHome || opts.winLimaHome.startsWith('--')) throw new Error('Supply a directory for --win-lima-home');
    }
    else if (arg === '-h' || arg === '--help') {
      process.stdout.write(
        'Usage: node scripts/test-matrix.mjs [options]\n\n' +
        'Options:\n' +
        '  --targets <list>       Comma-separated subset of: macos, linux, windows\n' +
        '  --all                  Run macos, linux, and windows\n' +
        '  --full                 Run the full npm test suite inside each target\n' +
        '  --skip-unit            Run only plugin build, dormant-chat/build smoke, CLI, and demo\n' +
        '  --rebuild              Force rebuilding the Linux/Windows container image\n' +
        '  --podman-vm <name>     Lima VM name hosting rootless Podman (default: modulator-podman)\n' +
        '  --win-vm <name>        Lima Windows VM name (default: auto-detect modulator-win11 or modulator-win2025)\n' +
        '  --win-lima-home <dir>  Optional Lima home dir for Windows VMs (or set winLimaHome in ~/.config/modulator/test-matrix.json)\n',
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  if (!opts.targets) {
    if (platform() === 'darwin') opts.targets = ['macos', 'linux'];
    else if (platform() === 'win32') opts.targets = ['windows'];
    else opts.targets = ['linux'];
  }
  return opts;
}

function cmdExists(name) {
  const res = spawnSync(platform() === 'win32' ? 'where' : 'which', [name], { stdio: 'ignore' });
  return res.status === 0;
}

function runInherited(cmd, args, { cwd = ROOT, env = process.env } = {}) {
  const res = spawnSync(cmd, args, { cwd, env, stdio: 'inherit' });
  if (res.error) throw res.error;
  if (res.status !== 0) throw new Error(`${cmd} ${args.join(' ')} exited with code ${res.status}`);
}

function listLimaVms(limaHome = null) {
  if (!cmdExists('limactl')) return [];
  const env = limaHome ? { ...process.env, LIMA_HOME: limaHome } : process.env;
  const res = spawnSync('limactl', ['list', '--json'], { encoding: 'utf8', env });
  if (res.status !== 0 || !res.stdout.trim()) return [];
  return res.stdout.trim().split(/\r?\n/).map((line) => {
    try { return JSON.parse(line); } catch { return null; }
  }).filter(Boolean);
}

function resolvePodmanEnv(podmanVm) {
  if (platform() === 'linux') return { ...process.env };
  const vms = listLimaVms();
  const vm = vms.find((v) => v.name === podmanVm);
  if (vm?.status === 'Running' && vm.dir) {
    const sock = join(vm.dir, 'sock', 'podman.sock');
    if (existsSync(sock)) {
      return { ...process.env, CONTAINER_HOST: `unix://${sock}` };
    }
  }
  return { ...process.env };
}

function pluginTestArgs(opts) {
  const args = ['scripts/test-plugins.mjs'];
  if (opts.full) args.push('--full');
  if (opts.skipUnit) args.push('--skip-unit');
  return args;
}

/** Create a clean tarball of the tracked + untracked non-ignored files (excluding node_modules, .git, and large research archives). */
function createSourceTarball(tmpDir) {
  const tarPath = join(tmpDir, 'modulator-src.tar');
  const files = execFileSync('git', [
    'ls-files', '-z', '--cached', '--others', '--exclude-standard',
    '--', '.', ':!research', ':!docs/pg17-sysver',
  ], {
    cwd: ROOT, encoding: 'utf8',
  }).split('\0').filter((f) => f && existsSync(join(ROOT, f)));
  const listPath = join(tmpDir, 'files.txt');
  writeFileSync(listPath, files.join('\0') + '\0');
  const tarArgs = [...(platform() === 'darwin' ? ['--no-xattrs', '--no-mac-metadata'] : []),
    '-cf', tarPath, '--null', '-T', listPath];
  execFileSync('tar', tarArgs, { cwd: ROOT, env: { ...process.env, COPYFILE_DISABLE: '1' }, stdio: 'pipe' });
  return tarPath;
}

function runMacOS(opts) {
  if (platform() !== 'darwin') {
    throw new Error('macOS target can only run on a macOS host (macOS cannot run in Linux containers).');
  }
  process.stdout.write('\n>>> Target: macOS (native isolated environment)\n');
  runInherited(process.execPath, pluginTestArgs(opts));
}

function runLinux(opts) {
  process.stdout.write('\n>>> Target: Linux (Podman + MCR Node 24 Bookworm container)\n');
  if (!cmdExists('podman')) {
    throw new Error('podman is not installed. On macOS: brew install podman && limactl start --name=modulator-podman template:podman');
  }
  const env = resolvePodmanEnv(opts.podmanVm);
  const info = spawnSync('podman', ['info'], { env, encoding: 'utf8' });
  if (info.status !== 0) {
    throw new Error(
      `Podman is not reachable (${(info.stderr || '').trim()}).\n` +
      `Start the Lima Podman VM without Docker Desktop:\n` +
      `  limactl start --name=${opts.podmanVm} template:podman`,
    );
  }
  const hasImage = spawnSync('podman', ['image', 'exists', IMAGE_LINUX], { env }).status === 0;
  if (!hasImage || opts.rebuild) {
    process.stdout.write(`Building ${IMAGE_LINUX} from containers/Containerfile.linux...\n`);
    runInherited('podman', ['build', '-t', IMAGE_LINUX, '-f', join(ROOT, 'containers/Containerfile.linux'), ROOT], { env });
  }
  const scratch = mkdtempSync(join(tmpdir(), 'modulator-linux-tar-'));
  try {
    const tarPath = createSourceTarball(scratch);
    const install = opts.full && !opts.skipUnit ? `npm ${INSTALL} && ` : '';
    const nodeCmd = ['node', ...pluginTestArgs(opts)].join(' ');
    // Stream the clean checkout tarball over stdin so Podman works over any remote/Lima socket with zero mount assumptions.
    const containerCmd = `mkdir -p /work && tar -xf - -C /work && cd /work && ${install}${nodeCmd}`;
    const res = spawnSync('podman', [
      'run', '--rm', '-i',
      IMAGE_LINUX,
      'bash', '-euo', 'pipefail', '-c', containerCmd,
    ], { cwd: ROOT, env, input: readFileSync(tarPath), stdio: ['pipe', 'inherit', 'inherit'] });
    if (res.error) throw res.error;
    if (res.status !== 0) throw new Error(`podman run exited with code ${res.status}`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function runWindows(opts) {
  process.stdout.write('\n>>> Target: Windows\n');
  if (platform() === 'win32') {
    // On a real Windows host, run natively (or via Containerfile.windows if requested).
    runInherited(process.execPath, pluginTestArgs(opts));
    return;
  }

  // On macOS / Linux: run inside a Lima Windows VM (zero Docker Desktop, real Windows kernel).
  const limaHomes = opts.winLimaHome ? [opts.winLimaHome] : [null, '/Volumes/modulator-lima-windows/lima'];
  const candidates = opts.winVm ? [opts.winVm] : ['modulator-win11', 'modulator-win2025'];
  let vm = null;
  let winLimaHome = null;
  for (const home of limaHomes) {
    if (home && !existsSync(home)) continue;
    const vms = listLimaVms(home);
    const found = candidates.map((name) => vms.find((v) => v.name === name)).find(Boolean);
    if (found) {
      vm = found;
      winLimaHome = home;
      break;
    }
  }
  if (!vm) {
    if (opts.winLimaHome) throw new Error(`No matching Windows VM available in ${opts.winLimaHome} (${candidates.join(', ')})`);
    throw new Error(
      'No Lima Windows VM found (checked: ' + candidates.join(', ') + ').\n' +
      'Windows containers require a Windows kernel and cannot run inside Linux Podman.\n' +
      'Set up a real Lima Windows VM (no Docker Desktop):\n' +
      '  Option A (Apple Silicon fast ARM64): download Win11_25H2_English_Arm64_v2.iso to ~/Downloads, then:\n' +
      '    limactl start --name=modulator-win11 containers/lima-windows-11.yaml\n' +
      '  Option B (Auto-download Windows Server 2025 x86_64): \n' +
      '    limactl start --name=modulator-win2025 containers/lima-windows-2025.yaml\n' +
      'Tip: pass --win-lima-home <dir> or set "winLimaHome" in ~/.config/modulator/test-matrix.json to store the VM on an external APFS volume.\n' +
      'See docs/cross-os-testing.md for full setup and Windows Containerfile (mcr.microsoft.com/windows/servercore:ltsc2025) usage.',
    );
  }
  const winEnv = winLimaHome ? { ...process.env, LIMA_HOME: winLimaHome } : process.env;
  if (vm.status !== 'Running') {
    process.stdout.write(`Starting Lima Windows VM "${vm.name}"...\n`);
    runInherited('limactl', ['start', vm.name], { env: winEnv });
  }
  const scratch = mkdtempSync(join(tmpdir(), 'modulator-win-tar-'));
  try {
    const tarPath = createSourceTarball(scratch);
    const sshConfig = join(vm.dir || join(winLimaHome || join(homedir(), '.lima'), vm.name), 'ssh.config');
    const sshHost = `lima-${vm.name}`;
    // SCP's relative destination is the guest user's home. Never remove a pre-existing directory.
    const run = `modulator-${randomUUID()}`;
    const isEmulatedX64 = vm.arch === 'x86_64' && arch() === 'arm64';
    const psScript = `
      $ErrorActionPreference = 'Stop'
      $ProgressPreference = 'SilentlyContinue'
      $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
      ${isEmulatedX64 ? "$env:NODE_OPTIONS = '--jitless'" : ''}
      $archive = Join-Path $env:USERPROFILE '${run}.tar'
      $work = Join-Path $env:USERPROFILE '${run}'
      $created = $false
      $exitCode = 0
      try {
        New-Item -ItemType Directory -Path $work | Out-Null
        $created = $true
        tar.exe -xf $archive -C $work
        if ($LASTEXITCODE) { throw "Source extraction failed (exit $LASTEXITCODE)" }
        Push-Location -LiteralPath $work
        try {
          ${opts.full && !opts.skipUnit ? `npm.cmd ${INSTALL}
          if ($LASTEXITCODE) { throw "Dependency installation failed (exit $LASTEXITCODE)" }` : ''}
          node ${pluginTestArgs(opts).join(' ')}
          if ($LASTEXITCODE) { $exitCode = $LASTEXITCODE }
        } finally { Pop-Location }
      } catch {
        Write-Error $_
        if ($exitCode -eq 0) { $exitCode = 1 }
      } finally {
        Remove-Item -LiteralPath $archive -Force -ErrorAction SilentlyContinue
        if ($created) { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue }
      }
      exit $exitCode`;
    runInherited('scp', ['-F', sshConfig, tarPath, `${sshHost}:${run}.tar`], { env: winEnv });
    const res = spawnSync('ssh', ['-F', sshConfig, sshHost, 'PowerShell.exe', '-NoProfile', '-NonInteractive', '-EncodedCommand',
      Buffer.from(psScript, 'utf16le').toString('base64')], { cwd: ROOT, env: winEnv, stdio: 'inherit' });
    if (res.error) throw res.error;
    if (res.status !== 0) throw new Error(`Windows VM verification exited with code ${res.status}`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const opts = parseArgs(process.argv.slice(2));
const summary = [];
for (const target of opts.targets) {
  const started = Date.now();
  try {
    if (target === 'macos') runMacOS(opts);
    else if (target === 'linux') runLinux(opts);
    else if (target === 'windows') runWindows(opts);
    else throw new Error(`Unknown target "${target}". Expected macos, linux, or windows.`);
    summary.push({ target, status: 'pass', ms: Date.now() - started });
  } catch (error) {
    process.stderr.write(`\nTarget "${target}" FAILED: ${error.message}\n`);
    summary.push({ target, status: 'fail', ms: Date.now() - started, error: error.message });
  }
}

process.stdout.write('\n=== Cross-OS Matrix Summary ===\n');
for (const row of summary) {
  process.stdout.write(`  ${row.status.toUpperCase().padEnd(4)}  ${row.target.padEnd(8)}  (${Math.round(row.ms / 1000)}s)\n`);
}
process.exit(summary.some((row) => row.status === 'fail') ? 1 : 0);
