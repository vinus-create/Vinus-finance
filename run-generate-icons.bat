@echo off
cd /d "D:\Vinus Agent\vinus-finance"
echo Generating icons...
node scripts/generate-icons.js
echo.
echo Done! Press any key to close.
pause
