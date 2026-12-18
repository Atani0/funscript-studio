# Windows x64 public preview · 6.0.0-personal.1

Use Node.js 24 x64, pnpm 11.25.0 and Python 3.12. From a clean source tree run `install.bat` to install dependencies (requires network), then `start.bat` for development. Ordinary launches check the installed dependencies; they do not run package installation. Re-run the installer if dependencies are missing.

For a portable build, set PYTHON_RUNTIME_DIR to a **separate**, clean Windows x64 embeddable Python directory with NumPy, OpenCV, SQLite and its standard library. The application never needs a developer's virtual environment in the portable archive. Check origin, hashes and redistribution terms of binaries separately.

```powershell
.\build-preview.bat
$env:SOURCE_PACKAGE_LABEL = 'Personal-6.0'
node scripts/package-source.cjs
python -B tests/package_integrity.py outputs/FunscriptStudio-Personal-6.0-Windows-x64.zip outputs/FunscriptStudio-Source-Personal-6.0.zip
```

Extract into a new folder. Run `Funscript Studio.exe --studio-check` for isolated checks with generated media only. Keep the program files together and test without a connected serial device. A source ZIP is not a runnable portable build. The experimental installer targets are not the tested portable packaging workflow.

## Local backend

Electron starts the backend and consumes one startup record with fields `endpoint`, `port`, `token` and `ws` (null). The token changes on each start. Never publish that record, headers or debug logs. The endpoint listens on loopback, not the LAN.

## Release checks

Verify the ZIP contents, both hashes, dependency notices and corresponding sources. Check the release notes separately. Do not upload local databases, documents with personal settings, user profiles, samples, diagnostic records or test screenshots.
