@echo off
rem CHEESE RAM trader - Windows launcher. Double-click to start live trading.
rem It only starts the trader that is already set up in this folder: it never
rem creates a trading record, never creates or reads a key, and sends nothing itself.
setlocal
title CHEESE RAM Trader
cd /d "%~dp0"

rem The trading account. Change it here, or pass another one: start-trader.bat my.account
set "ACCOUNT=rambo.chz"
if not "%~1"=="" set "ACCOUNT=%~1"

where bun >nul 2>nul
if errorlevel 1 goto nobun
if not exist "run.ts" goto nofiles
if not exist "..\shared\herdcheck.ts" goto noshared
if not exist "state.local\state.json" goto nostate
if defined RAM_TRADER_KEY goto keyok
if not exist "key.local" goto nokey
:keyok

if exist "node_modules\@wharfkit\antelope\package.json" goto run
echo First start: installing the trader's locked dependencies...
call bun install --frozen-lockfile
if errorlevel 1 goto installfailed

:run
echo.
echo Starting the RAM trader for %ACCOUNT%. It checks once now, then every hour.
echo.
echo TO STOP: press Ctrl+C once in this window and wait for it to finish its step.
echo Do not close this window with the X while a transaction is being sent or confirmed.
echo If it asks "Terminate batch job (Y/N)?" either answer is fine.
echo.
call bun run.ts --live --account "%ACCOUNT%"
echo.
echo The trader has stopped. Read the last lines above for the reason.
goto end

:nobun
echo Bun is not installed. Install it from https://bun.sh then open this file again.
goto end

:nofiles
echo run.ts is missing. Keep start-trader.bat inside the "ram-trader" folder.
goto end

:noshared
echo The "shared" folder is missing. It must sit next to the "ram-trader" folder.
goto end

:nostate
echo No trading record was found at state.local\state.json.
echo If this is the very first start, open a terminal in this folder and run once:
echo     bun run init --account %ACCOUNT%
echo If you have traded before, do NOT start over. Restore your state.local folder first.
goto end

:nokey
echo No key file was found. Create a text file named key.local in this folder
echo that holds only the private key of the dedicated trading permission.
echo Never use an owner or active key.
goto end

:installfailed
echo Installing the dependencies failed. Check your internet connection and try again.
goto end

:end
echo.
pause
endlocal
