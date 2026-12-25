@echo off
setlocal
cd /d "%~dp0"
where.exe node.exe >nul 2>nul
if errorlevel 1 (
  echo Install Node.js 24 with npm and try again.
  pause
  exit /b 1
)
node -e "fetch('http://127.0.0.1:5177/',{signal:AbortSignal.timeout(1500)}).then(r=>r.text()).then(html=>process.exit(html.includes('/src/main.tsx') && html.includes('./icon.svg') ? 0 : 1)).catch(()=>process.exit(1))"
if not errorlevel 1 (
  start "" "http://127.0.0.1:5177/"
  exit /b 0
)
if not exist ".\node_modules\.bin\vite.cmd" (
  call npm.cmd ci --no-audit --no-fund
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
call npm.cmd run dev -- --strictPort --open
if errorlevel 1 pause
