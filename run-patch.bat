@echo off
cd /d "D:\Vinus Agent\vinus-finance"
echo Running patch...
powershell -ExecutionPolicy Bypass -File scripts\patch-cached-user.ps1
echo.
pause
