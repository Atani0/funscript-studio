# Funscript Studio — Windows agent guide

给安装助手：默认从源码运行；用户明确要求时再做便携包。只用合成素材和离线模拟验证，不连接实体设备。用用户的语言说明结果。

Use PowerShell from the directory containing `package.json`. Target Windows 10/11 x64.
This is a source-only release. A successful build is not an installed app, a tested
portable ZIP, or permission to publish anything.

## Pick the requested outcome

- **Run locally**: follow steps 1–3, then launch as in step 4. No portable Python needed.
- **Compile or check only**: stop after the requested build/checks. Do not leave a server running.
- **Portable ZIP**: follow steps 1–3 and 5. Test the extracted copy, not only the build directory.
- **Source review**: read the code. Don't install, launch, package or change files unless asked.

Use a clean, short, writable path. Never overwrite an existing checkout or user data.
Record the Git revision if available. If the user requested a particular tag, respect it.
For an existing clone inspect `git status --short` first. Do not reset, switch branches,
change lockfiles, update dependencies, create shortcuts or push changes just to run the app.

## 1. Check prerequisites

Use Node.js 24 x64, pnpm 11.25.0 and CPython 3.12 x64 (the CI baseline).
The first install needs network access for packages, Electron and FFmpeg.

```powershell
node -p "process.version + ' ' + process.platform + ' ' + process.arch"
pnpm.cmd --version
py -3.12 -c "import sys,struct; print(sys.version, struct.calcsize('P')*8)"
```

If the Windows Python launcher is missing, check `python.exe` and use the verified
3.12 interpreter instead. Obtain approval before installing missing system tools
or changing global settings. If pnpm is absent and global installation is authorized,
use `npm.cmd install --global pnpm@11.25.0`. Don't change PowerShell execution policy.

## 2. Install without prompts

Run commands individually and stop at the first failure (check `$LASTEXITCODE` for
native commands). The interactive `install.bat` ends in `pause` and may install pnpm
globally. Use the following equivalent steps for unattended setup. Create a venv
only if absent; check an existing one rather than deleting or replacing it.

```powershell
pnpm.cmd install --frozen-lockfile
if (!(Test-Path -LiteralPath .\.venv)) { py -3.12 -m venv .venv }
.\.venv\Scripts\python.exe -c "import sys; print(sys.version); assert sys.version_info >= (3,12)"
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
.\.venv\Scripts\python.exe -c "import cv2, numpy, sqlite3; print(cv2.__version__, numpy.__version__)"
node -e "require('@serialport/bindings-cpp'); require('koffi'); require('node:fs').accessSync(require('electron')); require('node:child_process').execFileSync(require('ffmpeg-static'), ['-version'], {windowsHide:true})"
```

Do not mix npm and pnpm installs in the project. Keep the build approvals in
`pnpm-workspace.yaml`. If binaries are missing, check download errors and proxy
access before retrying. Do not bypass TLS checks, allow every build script, or
treat an install with skipped native downloads as a working install.

## 3. Build and validate

```powershell
pnpm.cmd run typecheck
pnpm.cmd run build
```

The build compiles React, Electron and the output worker, then generates
`dist-electron/preview.html`. It does **not** produce a standalone EXE.
For a full verification or after code changes, run the suites after compilation:

```powershell
node --test tests/device_output_test.cjs tests/media_preview_test.cjs tests/media_files_test.cjs tests/project_test.cjs tests/scheduler_test.cjs tests/package_policy_test.cjs
$env:PYTHONUTF8 = '1'
$env:FFMPEG_PATH = (Resolve-Path .\node_modules\ffmpeg-static\ffmpeg.exe).Path
$env:TEST_WORKER_PYTHON = (Resolve-Path .\.venv\Scripts\python.exe).Path
$testTmp = Join-Path $env:TEMP ('fs-tests-' + [guid]::NewGuid().ToString('N'))
.\.venv\Scripts\python.exe -m pytest tests --basetemp $testTmp
```

Always generate a new test path: pytest can clear the directory passed to
`--basetemp`. Never point it at an existing profile, project or shared temp folder.

**Offline desktop smoke test** (requires a graphical Windows session):
use the block below after building. It runs the built UI with synthetic media, a
temporary profile and simulated output. It must not open a real serial port.
For a packaged test replace the first two lines as described in step 5.

```powershell
$exe = node -p "require('electron')"
$arguments = @('.', '--studio-check')
$oldTemp = $env:TEMP
$oldTmp = $env:TMP
$check = New-Item -ItemType Directory -Path (Join-Path $oldTemp ([guid]::NewGuid().ToString('N')))
try {
    $env:TEMP = $env:TMP = $check.FullName
    $p = Start-Process -FilePath $exe -ArgumentList $arguments -WorkingDirectory $PWD.Path -WindowStyle Hidden -PassThru
    if (!$p.WaitForExit(180000)) { throw "Smoke test timeout; inspect only PID $($p.Id)" }
    $reports = @(Get-ChildItem -LiteralPath $check.FullName -Directory -Filter 'studio-check-*' |
        ForEach-Object { Join-Path $_.FullName 'result.json' } | Where-Object { Test-Path -LiteralPath $_ })
    if ($reports.Count -ne 1) { throw 'Missing or ambiguous smoke test report' }
    $result = Get-Content -LiteralPath $reports[0] -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($p.ExitCode -ne 0 -or $result.ok -ne $true) { throw "Smoke test failed: $($result.error)" }
    $result.steps
} finally {
    $env:TEMP = $oldTemp
    $env:TMP = $oldTmp
}
```

A missing report is not a pass. If no desktop session is available, report that
the UI was not tested. Never use personal videos, profiles or hardware as fixtures.

## 4. Launch for the user

Use `pnpm.cmd run dev` in a long-lived terminal, or double-click `start.bat`
(interactive, pauses on exit). The launcher starts Vite and Electron; Electron
manages the authenticated loopback Python backend. Do not start a second backend
or expose its token. The normal window and an active terminal are expected.
Keep the app in preview mode. Close the window to end the session.

If the user asked for a shortcut, target the absolute `start.bat` path with the
repo root as its working directory, or the extracted portable EXE with its own
directory. Keep the source tree and venv for the former. Never replace an existing
shortcut without confirmation. Source and portable profiles are separate; do not
copy, delete or migrate them as part of setup.

## 5. Optional local Windows portable build

Use a **clean standalone CPython 3.12 x64 runtime** outside the repo and `outputs`.
This folder is copied into the ZIP. Never point at a system install, a developer
venv or a directory with personal files. If missing, ask before downloading it.
A reproducible layout is the official Windows embeddable Python distribution,
with `python.exe`, `python312.zip`, standard DLLs, license and `Lib\site-packages`.
In that fresh runtime only, `python312._pth` should list `python312.zip`, `.`,
`Lib\site-packages` and `import site` on separate lines. Use the matching 3.12
development venv to install only the runtime wheels. Set `$env:PYTHON_RUNTIME_DIR`
to the verified directory containing `python.exe` in this shell. For a **new**
embeddable distribution only (skip if already provisioned):

```powershell
if (!$env:PYTHON_RUNTIME_DIR) { throw 'Set the portable Python directory first' }
$packages = Join-Path $env:PYTHON_RUNTIME_DIR 'Lib\site-packages'
if (Test-Path -LiteralPath $packages) { throw 'Not a fresh runtime; check its packages first' }
.\.venv\Scripts\python.exe -m pip install --only-binary=:all: --target $packages opencv-python numpy
```

Use a fresh build tree: the scripts replace their same-named staging folders and
ZIPs in `outputs`. Stop if those paths contain previous deliverables.

```powershell
if (!$env:PYTHON_RUNTIME_DIR) { throw 'Set the portable Python directory first' }
& (Join-Path $env:PYTHON_RUNTIME_DIR 'python.exe') -B -c "import cv2, numpy, sqlite3, sys; print(sys.version, cv2.__version__, numpy.__version__)"
.\build-preview.bat
```

Expect `outputs\FunscriptStudio-Personal-6.0-Windows-x64.zip`. Extract the **entire**
archive into a new folder. Repeat the smoke test above with `$exe` set to the
absolute extracted `Funscript Studio.exe` and `$arguments = @('--studio-check')`.
Do not substitute `build:win`, NSIS or a lone EXE. If the runtime is missing,
report the blocker and offer source launch instead.

For source packaging only, `pnpm.cmd run package:source` writes a source ZIP
(default `outputs\FunscriptStudio-Source-Review.zip`). When both ZIPs are requested,
run `.\.venv\Scripts\python.exe tests\package_integrity.py <portable.zip> <source.zip>`
with the actual paths in that order. Keep private files out of archives. See
[third-party notices](docs/third-party.md) before considering redistribution.

## Handoff

Report the revision, installed prerequisites, exact launch command or artifact
path, passed/failed/skipped checks, and the first actionable problem if blocked.
Do not claim that offline simulation verifies hardware or that local packaging
publishes a release. Never post tokens, personal paths, media, logs or databases.
