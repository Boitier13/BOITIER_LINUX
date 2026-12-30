@echo off
setlocal
title Boitier Linux Test Lab
cd /d "%~dp0"

echo Verification de Node.js...
where node >nul 2>nul
if errorlevel 1 goto :no_node

node -e "const [a,b]=process.versions.node.split('.').map(Number); if(a<18||(a===18&&b<13)) process.exit(1);" >nul 2>nul
if errorlevel 1 goto :old_node

where npm >nul 2>nul
if errorlevel 1 goto :no_node

for /f "delims=" %%v in ('node -v') do echo Node.js detecte : %%v

if not exist "node_modules" (
	echo Installation des dependances...
	call npm ci --no-audit --no-fund || goto :err
)

if not exist "build\index.html" (
	echo Compilation de l'interface...
	call npm run build || goto :err
)

echo.
echo Demarrage du serveur local sur http://127.0.0.1:4173/
echo Laissez cette fenetre ouverte pendant les tests.
echo Pour arreter : fermez cette fenetre ou appuyez sur Ctrl+C.
echo.

set "EDGE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not exist "%EDGE%" set "EDGE=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
if exist "%EDGE%" (
	start "" "%EDGE%" "http://127.0.0.1:4173/"
) else (
	echo Microsoft Edge introuvable au chemin habituel : ouvrez http://127.0.0.1:4173/ manuellement.
)

node server.mjs
goto :eof

:no_node
echo.
echo Node.js est introuvable sur ce PC.
echo Installez Node.js LTS 18.13 ou plus recent ^(sans compte ni carte bancaire^) depuis https://nodejs.org/
echo puis relancez ce fichier. Aucune modification de Windows n'est effectuee automatiquement.
echo.
pause
exit /b 1

:old_node
echo.
echo Node.js est trop ancien : version 18.13 ou plus recente requise.
echo Installez Node.js LTS depuis https://nodejs.org/ puis relancez ce fichier.
echo.
pause
exit /b 1

:err
echo.
echo Echec de l'installation ou de la compilation.
pause
exit /b 1
