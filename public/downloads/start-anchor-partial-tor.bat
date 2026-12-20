@echo off
rem CHEESECrypt partial Anchor launcher for Windows. Unofficial: not made or endorsed by Greymass.
rem Opens Anchor with its built-in browser engine pointed at Tor's local port. PARTIAL COVER ONLY:
rem Anchor's own relay connection ignores this setting. Never starts, installs or stops Tor or a VPN.
setlocal
title CHEESECrypt - Anchor partial Tor launcher

set "ANCHOR="
if not "%~1"=="" goto dropped
if exist "%LOCALAPPDATA%\Programs\anchor-wallet\Anchor Wallet.exe" set "ANCHOR=%LOCALAPPDATA%\Programs\anchor-wallet\Anchor Wallet.exe"
if not defined ANCHOR if exist "%LOCALAPPDATA%\Programs\Anchor Wallet\Anchor Wallet.exe" set "ANCHOR=%LOCALAPPDATA%\Programs\Anchor Wallet\Anchor Wallet.exe"
if not defined ANCHOR if exist "%ProgramFiles%\Anchor Wallet\Anchor Wallet.exe" set "ANCHOR=%ProgramFiles%\Anchor Wallet\Anchor Wallet.exe"
if not defined ANCHOR if exist "%ProgramFiles(x86)%\Anchor Wallet\Anchor Wallet.exe" set "ANCHOR=%ProgramFiles(x86)%\Anchor Wallet\Anchor Wallet.exe"
if not defined ANCHOR goto noanchor
goto found

:dropped
if /i not "%~x1"==".exe" goto notexe
if not exist "%~f1" goto noanchor
set "ANCHOR=%~f1"

:found
for %%F in ("%ANCHOR%") do set "EXE=%%~nxF"
tasklist /fo csv /nh /fi "imagename eq %EXE%" 2>nul | find /i "%EXE%" >nul
if not errorlevel 1 goto running

set "PORT="
netstat -an -p TCP 2>nul | findstr /c:"127.0.0.1:9150 " >nul
if not errorlevel 1 set "PORT=9150"
if defined PORT goto notice
netstat -an -p TCP 2>nul | findstr /c:"127.0.0.1:9050 " >nul
if not errorlevel 1 set "PORT=9050"
if not defined PORT goto notor

:notice
echo.
echo ============================================================
echo  PARTIAL COVER ONLY - READ THIS BEFORE CONTINUING
echo ============================================================
echo.
echo This opens Anchor with its built-in browser engine pointed at
echo the Tor port found on this computer: 127.0.0.1:%PORT%
echo Only what Anchor loads through that engine is asked to use Tor.
echo.
echo NOT COVERED: Anchor's own link to its relay service, cb.anchor.link,
echo ignores this setting and connects directly. Without a VPN, the relay
echo can still see your internet address and the account you approve with.
echo.
echo Switch on a VPN app yourself BEFORE you continue, and keep it on for
echo as long as Anchor is open. This launcher cannot see or check a VPN.
echo.
echo This launcher does not start, install or stop Tor or a VPN.
echo A port that answers does not prove Tor is connected.
echo It has not been traffic-tested and does not make you anonymous.
echo Unofficial: not made or endorsed by Greymass, the makers of Anchor.
echo.
echo Program: %ANCHOR%
echo.
echo Press any key to open Anchor, or close this window to cancel.
pause >nul
start "" "%ANCHOR%" --proxy-server=socks5://127.0.0.1:%PORT% "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"
if errorlevel 1 goto failed
echo.
echo Anchor was asked to open. Keep Tor Browser and your VPN running.
echo If Anchor cannot load anything, check that Tor is still connected.
echo To use Anchor normally again, quit it fully and open it the usual way.
goto end

:noanchor
echo Anchor was not found in its usual folders.
echo Drag the file "Anchor Wallet.exe" onto this launcher to use it.
goto end

:notexe
echo Drop the Anchor program file itself, "Anchor Wallet.exe", not a shortcut.
goto end

:running
echo Anchor is already open, so it would keep its current direct connections.
echo Quit Anchor fully, including its icon near the clock, then run this again.
echo This launcher does not close other programs.
goto end

:notor
echo No Tor port was found on this computer. Anchor was NOT opened.
echo Open Tor Browser yourself, press Connect, leave it open, then run this again.
echo This launcher does not start or install Tor.
goto end

:failed
echo.
echo Anchor could not be opened. Nothing else was tried.

:end
echo.
pause
endlocal