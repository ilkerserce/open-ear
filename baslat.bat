@echo off
cd /d "%~dp0"
if not exist "www\index.html" (
  echo Uygulama ilk kez derleniyor, bu birkac dakika surebilir...
  call npm run build -- --configuration production
  if errorlevel 1 (
    echo Derleme basarisiz oldu.
    pause
    exit /b 1
  )
)
start "" cmd /c "timeout /t 1 >nul && start http://localhost:8100/"
node sunucu.mjs 8100
