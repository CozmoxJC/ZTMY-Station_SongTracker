@echo off
rem Uploads the website to Cloudflare Pages straight from this computer (no GitHub needed).
rem Only the files the site needs are copied; experiment data and dev files are never uploaded.
rem First time only: cd ztmy-worker, then  npx wrangler pages project create ztmy-station --production-branch=main
setlocal
set "ROOT=%~dp0.."
set "OUT=%TEMP%\ztmy-site"
if exist "%OUT%" rmdir /s /q "%OUT%"
if exist "%OUT%" (echo Could not empty %OUT% & exit /b 1)
mkdir "%OUT%" || exit /b 1
for %%f in (index.html bot.html style.css app.js data.json tz.json new_videos.json _headers) do (
  copy /y "%ROOT%\%%f" "%OUT%\" >nul || (echo Missing file: %%f & exit /b 1)
)
robocopy "%ROOT%\shared" "%OUT%\shared" /e /njh /njs /nfl /ndl >nul
if errorlevel 8 (echo Could not copy shared & exit /b 1)
robocopy "%ROOT%\i18n" "%OUT%\i18n" /e /njh /njs /nfl /ndl >nul
if errorlevel 8 (echo Could not copy i18n & exit /b 1)
robocopy "%ROOT%\lists" "%OUT%\lists" /e /njh /njs /nfl /ndl >nul
if errorlevel 8 (echo Could not copy lists & exit /b 1)
rem One ready-made page per language, for link previews in that language.
node "%ROOT%\shared\language-pages.mjs" "%OUT%" || (echo Could not make the language pages & exit /b 1)
echo Uploading:
dir /s /b "%OUT%"
cd /d "%ROOT%\ztmy-worker"
call npx wrangler pages deploy "%OUT%" --project-name=ztmy-station --branch=main --commit-dirty=true
