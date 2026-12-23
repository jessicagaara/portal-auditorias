@echo off
chcp 65001 >nul
title Robo WMS
rem Roda a partir da pasta onde este arquivo esta (funciona em qualquer computador/pasta)
cd /d "%~dp0"

where py >nul 2>nul
if %errorlevel%==0 (set PY=py) else (set PY=python)

%PY% -c "import gspread, playwright, openpyxl, google.oauth2" >nul 2>nul
if not %errorlevel%==0 (
    echo Bibliotecas nao encontradas. Rode primeiro o INSTALAR.bat
    pause
    exit /b 1
)

if not exist "token_google.json" (
    echo token_google.json nao encontrado nesta pasta. Rode o INSTALAR.bat
    pause
    exit /b 1
)

%PY% automacao_wms.py
pause
