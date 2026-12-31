# Cross-OS Testing (macOS, Linux, Windows) Without Docker Desktop

Modulator's adapters, hook processes, and built plugins are verified across **macOS**, **Linux**, and **Windows** using a single OS-neutral Node entrypoint ([`scripts/test-plugins.mjs`](../scripts/test-plugins.mjs)) orchestrated by [`scripts/test-matrix.mjs`](../scripts/test-matrix.mjs).

## Why each OS uses its matching runtime

Containers share the host OS kernel:

| Target OS | Runtime (no Docker Desktop) | Image / OS |
| --- | --- | --- |
| **Linux** | Rootless **Podman** backed by **Lima** (`template:podman`) | [`containers/Containerfile.linux`](../containers/Containerfile.linux) on `mcr.microsoft.com/devcontainers/javascript-node:24-bookworm` |
| **Windows (on macOS / Linux)** | **Lima** Windows guest VM (QEMU + VirtIO + OpenSSH) | [`containers/lima-windows-11.yaml`](../containers/lima-windows-11.yaml) (ARM64 native on Apple Silicon) or [`containers/lima-windows-2025.yaml`](../containers/lima-windows-2025.yaml) (auto-downloaded Microsoft Windows Server 2025 ISO) |
| **Windows (on Windows hosts / CI)** | Windows containers (or native PowerShell) | [`containers/Containerfile.windows`](../containers/Containerfile.windows) on `mcr.microsoft.com/windows/servercore:ltsc2025` |
| **macOS** | Native isolated throwaway `HOME` / `XDG_*` / `PI_CODING_AGENT_DIR` | Host macOS |

Microsoft's Windows container images (`mcr.microsoft.com/windows/servercore`, `nanoserver`) require a Windows kernel and cannot run inside a Linux Podman VM or Linux Lima VM. On macOS and Linux, Lima's Windows VM support provides a real Windows kernel without Docker Desktop, while `containers/Containerfile.windows` runs the exact same `node scripts/test-plugins.mjs` suite inside a native Windows container on Windows hosts or CI.

## Quick start on macOS (Apple Silicon or Intel)

### 1. Prerequisites (no Docker Desktop)

```sh
brew install lima podman qemu swtpm
```

### 2. Start the Lima rootless Podman VM (Linux target)

```sh
limactl start --name=modulator-podman --tty=false --cpus=4 --memory=6 --disk=30 template:podman
```

Register the Lima socket as Podman's default connection (saved in Podman's config file, no shell environment variables needed):

```sh
podman system connection add lima-modulator-podman "unix://$(limactl list modulator-podman --format '{{.Dir}}')/sock/podman.sock"
podman system connection default lima-modulator-podman
podman info
```

### 3. Run macOS + Linux verification

```sh
# Fast cross-OS verification (plugin build, dormant-chat & explicit-build hooks, CLI, demo, adapter tests)
node scripts/test-matrix.mjs --targets macos,linux

# Full test suite inside both targets
node scripts/test-matrix.mjs --targets macos,linux --full
```

### 4. Set up the Lima Windows VM (Windows target)

Choose one of two options:

- **Option A — Windows 11 ARM64 (recommended on Apple Silicon for native HVF speed):**
  1. Download the official **English (United States)** Windows 11 ARM64 ISO from [Microsoft](https://www.microsoft.com/en-us/software-download/windows11) and save it as `~/Downloads/Win11_25H2_English_Arm64_v2.iso`.
  2. Boot the unattended Lima VM:
     ```sh
     limactl start --name=modulator-win11 containers/lima-windows-11.yaml
     ```
  3. Open a shell (`limactl shell modulator-win11`) and install Node 24 + Git + Pi once:
     ```powershell
     winget install -e --id OpenJS.NodeJS.24 --accept-package-agreements --accept-source-agreements
     winget install -e --id Git.Git --accept-package-agreements --accept-source-agreements
     npm install -g @earendil-works/pi-coding-agent
     ```

- **Option B — Windows Server 2025 Evaluation (zero manual download; x86_64):**
  ```sh
  limactl start --name=modulator-win2025 containers/lima-windows-2025.yaml
  ```
  Then install Node 24 + Git inside `limactl shell modulator-win2025`.

- **Storing the Windows VM on an external drive (even FAT32/exFAT):**
  Create an APFS sparsebundle on the external drive (64 MiB bands stay well under FAT32's 4 GiB file limit and support Unix sockets):
  ```sh
  hdiutil create -size 120g -type SPARSEBUNDLE -fs APFS -volname modulator-lima-windows \
    -imagekey sparse-band-size=131072 /Volumes/EXTERNAL/modulator-lima-windows.sparsebundle
  hdiutil attach /Volumes/EXTERNAL/modulator-lima-windows.sparsebundle
  LIMA_HOME=/Volumes/modulator-lima-windows/lima limactl start --name=modulator-win2025 containers/lima-windows-2025.yaml
  ```
  `scripts/test-matrix.mjs` automatically checks `/Volumes/modulator-lima-windows/lima`, or you can save `"winLimaHome"` in `~/.config/modulator/test-matrix.json` (or pass `--win-lima-home <dir>`).
  When running x86_64 Windows Server 2025 on Apple Silicon under QEMU TCG, `containers/lima-windows-2025.yaml` pins `cpus: 1` and `vmOpts.qemu.cpuType.x86_64: "Haswell-v4"` (and `scripts/test-matrix.mjs` enables `--jitless` for cross-arch `x86_64`-on-`arm64` emulation) to eliminate QEMU TCG crashes (`0xC0000005`) in V8/.NET. `scripts/test-matrix.mjs` connects via Lima's generated `ssh.config` (`ssh -F` / `scp -F`) so Windows exit codes propagate reliably.

Once the VM is provisioned, run all three platforms with one command:

```sh
node scripts/test-matrix.mjs --all
```

### 5. Running the Windows container on a Windows host

On Windows 11 Pro/Enterprise or Windows Server with Windows containers enabled:

```powershell
docker build -t modulator-test-windows:latest -f containers/Containerfile.windows .
docker run --rm -v "${PWD}:C:\src:ro" modulator-test-windows:latest powershell -Command "Copy-Item -Recurse C:\src\* C:\work\; node scripts/test-plugins.mjs"
```

## What `scripts/test-plugins.mjs` verifies on every OS

1. Node `>= 22.19.0` and Git availability.
2. `scripts/build-plugin.mjs` building all 6 host plugins (`claude-code`, `codex`, `cursor`, `agy`, `hermes`, `dsh`) and both marketplace manifests into a path containing a space.
3. End-to-end **dormant chat** (zero notices, zero rules, zero state files) followed by **explicit build invocation** (`/modulator:build`, `$modulator:build`, `/modulator-build`, Hermes skill) holding finish until checks pass.
4. `modulator` CLI (`--version`, `explain`, `rule init/digest/validate`) and the offline `$0` demo (`demo/run-demo.mjs`).
5. Isolated Pi CLI extension load check (when `pi` is installed).
6. Focused adapter/workflow test suite (or the full `npm test` suite with `--full`).
