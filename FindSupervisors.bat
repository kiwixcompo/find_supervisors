@echo off
setlocal
cd /d "%~dp0"

set "URL=http://127.0.0.1:3000"
set "HEALTH=%URL%/api/health"

echo FindSupervisors
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found. Install it from https://nodejs.org and run this file again.
  pause
  exit /b 1
)

rem If the app is already running, only open the browser.
curl -s -m 2 "%HEALTH%" >nul 2>nul
if not errorlevel 1 (
  echo The app is already running. Opening the browser.
  start "" "%URL%"
  exit /b 0
)

if not exist "node_modules\next\package.json" (
  echo Installing packages. This can take a few minutes.
  call npm install
  if errorlevel 1 (
    echo Package install failed. Check your internet connection and run this file again.
    pause
    exit /b 1
  )
)

if not exist ".next\BUILD_ID" (
  echo Building the app. This takes about 30 seconds.
  call npm run build
  if errorlevel 1 (
    echo Build failed. Run "npm run build" in this folder to see the error.
    pause
    exit /b 1
  )
)

rem Wait for the server in a hidden window, then open the browser.
start "" powershell -NoProfile -WindowStyle Hidden -Command "for ($i = 0; $i -lt 90; $i++) { try { $r = Invoke-WebRequest -UseBasicParsing -Uri '%HEALTH%' -TimeoutSec 2; if ($r.StatusCode -eq 200) { Start-Process '%URL%'; break } } catch {}; Start-Sleep -Seconds 1 }"

echo Starting the server at %URL%
echo Keep this window open while you use the app. Press Ctrl+C to stop the server.
echo.
call npm run start
if errorlevel 1 (
  echo.
  echo The server stopped with an error.
  pause
)
