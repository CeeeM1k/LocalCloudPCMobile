@echo off
echo === LocalCloud Windows EXE Builder ===
call npm install || exit /b 1
call npm run build || exit /b 1
cd desktop
call npm install || exit /b 1
call npm run dist:win || exit /b 1
echo Done! Find your .exe inside desktop\dist-exe\
pause

