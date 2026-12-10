@echo off
chcp 65001 >nul
title Valentech Radar - Monitor de Precos (localhost:3847)
cd /d "%~dp0"

echo ========================================================
echo   VALENTECH RADAR - Monitor de GPU, RAM e Hardware
echo ========================================================
echo.

:: Verifica se ja esta rodando na porta 3847
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:3847/api/health' -UseBasicParsing -TimeoutSec 2; exit 0 } catch { exit 1 }"
if %ERRORLEVEL% EQU 0 (
    echo O Valentech Radar ja esta rodando em segundo plano!
    echo Abrindo o painel no navegador...
    start "" "http://localhost:3847"
    timeout /t 2 >nul
    exit /b 0
)

echo Iniciando servidor local e abrindo painel em http://localhost:3847 ...
echo (Mantenha esta janela aberta ou minimizada para continuar monitorando,
echo  ou use "Iniciar em Segundo Plano.vbs" para rodar sem janela no terminal.)
echo.

node src/server.mjs --open
pause
