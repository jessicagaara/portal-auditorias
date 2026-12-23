@echo off
chcp 65001 >nul
title Robo WMS - Instalacao
cd /d "%~dp0"
echo ============================================================
echo   Instalacao do Robo WMS (rodar uma vez em cada computador)
echo ============================================================

where py >nul 2>nul
if %errorlevel%==0 (set PY=py) else (
    where python >nul 2>nul
    if errorlevel 1 (
        echo Python nao encontrado. Instale em https://www.python.org/downloads/
        echo e marque "Add Python to PATH" na instalacao. Depois rode este arquivo de novo.
        pause
        exit /b 1
    )
    set PY=python
)

echo.
echo [1/2] Instalando bibliotecas...
%PY% -m pip install --upgrade gspread google-auth google-auth-oauthlib playwright openpyxl requests
if errorlevel 1 (
    echo Falha ao instalar as bibliotecas.
    pause
    exit /b 1
)

echo.
if exist "token_google.json" (
    echo [2/2] token_google.json ja existe nesta pasta. OK.
) else (
    echo [2/2] Gerando token do Google - o navegador vai abrir para autorizar a conta...
    %PY% gerar_token.py
)

echo.
echo Pronto! O robo usa o Chrome ou o Edge instalado no computador.
echo Para iniciar, de dois cliques em INICIAR.bat
pause
