@echo off
cd /d "%~dp0"
echo OpenEar baslatiliyor... Ilk acilis 1-2 dakika surebilir.
start "" cmd /c "timeout /t 90 >nul && start http://localhost:8100/"
npx ng serve --port 8100
