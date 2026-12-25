@echo off
chcp 65001 >nul
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
    echo [Error] Node.js not found. Please install Node.js 20+ from https://nodejs.org/
    pause
    exit /b 1
)

if not exist "node_modules" (
    echo Installing dependencies...
    call npm install
    if errorlevel 1 (
        echo [Error] npm install failed.
        pause
        exit /b 1
    )
)

rem Use port 3080 locally to avoid conflicting with reverse proxies on port 3000
if "%PORT%"=="" set PORT=3080
rem Enable local reverse proxy access (localhost / 127.0.0.1 / LAN) when running locally
set ALLOW_LOCAL_PROXY=true

echo Starting server on http://localhost:%PORT% ...
start "" "http://localhost:%PORT%"
call npm run dev
pause
