@echo off
setlocal
cd /d "%~dp0\.."
echo [Funscript Studio] Build Windows preview package
echo.

if not exist "node_modules" (
  echo [ERROR] node_modules not found. Run install.bat first.
  pause
  exit /b 1
)

if not defined PYTHON_RUNTIME_DIR set "PYTHON_RUNTIME_DIR=%CD%\python"
if not exist "%PYTHON_RUNTIME_DIR%\python.exe" (
  echo [ERROR] Set PYTHON_RUNTIME_DIR to a complete portable Python directory.
  echo You may use resources\app\python from the extracted personal build.
  exit /b 1
)
set "PYTHONDONTWRITEBYTECODE=1"
"%PYTHON_RUNTIME_DIR%\python.exe" -B -c "import cv2, numpy, sqlite3"
if errorlevel 1 exit /b 1
call npm.cmd run compile
if errorlevel 1 exit /b 1
set "PORTABLE_NAME=FunscriptStudio-Personal-6.0-Windows-x64"
node scripts\package-portable.cjs
if errorlevel 1 exit /b 1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "scripts\zip-folder.ps1" -Source "%CD%\outputs\%PORTABLE_NAME%" -Destination "%CD%\outputs\%PORTABLE_NAME%.zip"
if errorlevel 1 exit /b 1
echo [OK] outputs\%PORTABLE_NAME%.zip
