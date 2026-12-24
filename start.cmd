@echo off
rem Double-click to launch Malfezier. Keep this window open while you use it.
setlocal
cd /d "%~dp0"

rem 1) Node on the Windows PATH.
set "NODE="
for /f "delims=" %%N in ('where node 2^>nul') do if not defined NODE set "NODE=%%N"

rem 2) Otherwise, find an installed Node (nvm, nvm-windows, fnm, Volta, installer).
if not defined NODE (
  for /f "delims=" %%N in ('powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\find-node.ps1"') do set "NODE=%%N"
)

if not defined NODE (
  echo Node.js 20 or newer was not found on this computer.
  echo Install it from https://nodejs.org/ and double-click start.cmd again,
  echo or use Malfezier online, with nothing to install: https://indigosoul85.github.io/malfezier/
  pause
  exit /b 1
)

echo Using Node at %NODE%
"%NODE%" server.mjs %*
pause
