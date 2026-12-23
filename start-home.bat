@echo off
cd /d %~dp0
if "%OWNER_PASSWORD%"=="" (
  echo Set a strong owner password first, for example:
  echo set OWNER_USERNAME=walid
  echo set OWNER_PASSWORD=your-strong-long-password
  echo start-home.bat
  pause
  exit /b 1
)
node start-home.js
pause
