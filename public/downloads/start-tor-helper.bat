@echo off
rem CHEESECrypt Tor helper - Windows launcher. Open and connect Tor yourself.
setlocal
title CHEESECrypt Tor Helper
cd /d "%~dp0"
if errorlevel 1 goto nofolder

where node >nul 2>nul
if errorlevel 1 goto nonode
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 18 ? 0 : 1)" >nul 2>nul
if errorlevel 1 goto oldnode
if not exist "cheesecrypt-tor-proxy-v1.8.mjs" goto nohelper

echo.
echo Open Tor Browser yourself, press Connect, and leave it open.
echo This launcher does not start, install or stop Tor.
echo A running helper alone does not prove Tor is connected.
echo.
echo Press any key once Tor is connected to start the helper.
pause >nul
echo.
echo Leave this window open. Press Ctrl+C to stop the helper.
echo Use the address printed by the helper in CHEESECrypt.
echo.
node "cheesecrypt-tor-proxy-v1.8.mjs"
if errorlevel 1 goto failed
echo.
echo The helper has stopped.
goto end

:nonode
echo Node.js was not found. Install Node.js 18 or newer from https://nodejs.org
echo Then close this window and double-click this launcher again.
goto end

:oldnode
echo Node.js 18 or newer is required. Update Node.js from https://nodejs.org
goto end

:nohelper
echo The helper file cheesecrypt-tor-proxy-v1.8.mjs was not found.
echo Download the helper and save it in the same folder as this launcher.
goto end

:nofolder
echo Unable to open the launcher's folder. Move both files to a local folder.
goto end

:failed
echo.
echo The helper stopped with an error. Read the message above.
echo If its port is already in use, check whether another helper is running.
echo This launcher does not retry or close other programs.

:end
echo.
pause
endlocal