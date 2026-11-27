@echo off
rem Kodda degisiklik yaptiktan sonra uygulamayi yeniden derler (www klasoru).
rem Acik olan OpenEar penceresini kapatmaya gerek yok; derleme bitince tarayicida sayfayi yenile.
cd /d "%~dp0"
call npm run build -- --configuration production
if errorlevel 1 (
  echo Derleme basarisiz oldu.
) else (
  echo Derleme tamam. Tarayicida sayfayi yenileyebilirsin.
)
pause
