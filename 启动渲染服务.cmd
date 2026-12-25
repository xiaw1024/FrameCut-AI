@echo off
setlocal
cd /d "%~dp0"
where.exe node.exe >nul 2>nul
if errorlevel 1 (
  echo Node.js 24 is recommended. Install Node.js and Google Chrome first.
  goto fail
)
if not exist "node_modules\playwright-core\package.json" (
  call npm.cmd ci --no-audit --no-fund --include=dev
  if errorlevel 1 goto fail
)
if not exist "dist\render.html" (
  call npm.cmd run build
  if errorlevel 1 goto fail
)
echo For local use only. Open the URL below. Press Ctrl+C to stop.
node.exe server/render-service.mjs
if errorlevel 1 goto fail
exit /b 0
:fail
echo Unable to start. Check the requirements in server\README.md.
pause
exit /b 1
