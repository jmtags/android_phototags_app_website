@echo off
setlocal
title PhotoTags Print Browser
set "phototagsChrome="
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" set "phototagsChrome=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not defined phototagsChrome if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" set "phototagsChrome=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not defined phototagsChrome if exist "%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe" set "phototagsChrome=%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"
if not defined phototagsChrome (
  echo Google Chrome was not found. Install Chrome, then run this launcher again.
  pause
  exit /b 1
)
echo PhotoTags uses a separate Chrome profile for printing.
echo Close ALL PhotoTags Print Browser windows before changing modes.
echo Your ordinary Chrome windows can stay open.
echo.
echo [1] One-time printer setup - normal print dialog
echo [2] Start silent printing - automatically presses Print
echo [3] Exit
echo.
choice /c 123 /n /m "Choose 1, 2 or 3: "
if errorlevel 3 exit /b 0
if errorlevel 2 goto silent
echo.
echo Log in to PhotoTags. Open a gallery layout and click Print.
echo Select your PHYSICAL printer, paper size, orientation and copies.
echo Print one layout to save the settings. Do not choose Save as PDF.
echo Close all PhotoTags Print Browser windows, run this launcher again,
echo then choose 2 and turn Auto print ON in the gallery.
start "PhotoTags Print Browser" "%phototagsChrome%" "--user-data-dir=%LOCALAPPDATA%\PhotoTags\PrintBrowser" --no-first-run --no-default-browser-check --new-window "https://www.phototags.app/business"
exit /b 0
:silent
echo.
echo Printing will use the printer and settings saved in the setup step.
echo Do not browse other websites in this dedicated print browser.
echo Keep the PhotoTags print window open and turn Auto print ON.
start "PhotoTags Silent Print" "%phototagsChrome%" "--user-data-dir=%LOCALAPPDATA%\PhotoTags\PrintBrowser" --no-first-run --no-default-browser-check --kiosk-printing --new-window "https://www.phototags.app/business"
exit /b 0
