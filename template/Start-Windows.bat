@echo off
setlocal
cd /d "%~dp0"
title Copilot POC Starter

where node >nul 2>nul
if errorlevel 1 goto :nonode

if exist "node_modules\@microsoft\copilot-sdk\package.json" goto :launch
echo.
echo  Installing dependencies - first run only, takes a minute or two...
echo.
call npm install --no-fund --no-audit
if errorlevel 1 goto :installfailed

:launch
node scripts\launch.mjs
echo.
pause
exit /b 0

:nonode
echo.
echo  Node.js is not installed.
echo  Opening the download page - install the LTS version, then double-click this file again.
echo.
start "" "https://nodejs.org/en/download"
pause
exit /b 1

:installfailed
echo.
echo  npm install failed. Check your internet connection or company proxy, then try again.
echo.
pause
exit /b 1
