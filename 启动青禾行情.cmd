@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Please install Node.js 22.13 or newer (Node.js 24 recommended).
  pause
  exit /b 1
)
if not exist node_modules/express/package.json (
  call npm ci
  if errorlevel 1 goto failed
)
if not exist frontend/dist/index.html (
  call npm --prefix frontend ci
  if errorlevel 1 goto failed
  call npm run build
  if errorlevel 1 goto failed
)
echo Open http://localhost:8787 in your browser.
echo Keep this window running during the demonstration.
node backend/server.js
if errorlevel 1 goto failed
exit /b 0
:failed
echo The previous command did not complete. Read the output above.
pause
exit /b 1
