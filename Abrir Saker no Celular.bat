@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js nao encontrado. Instale o Node.js 24 ou mais recente para usar o Saker Pocket.
  pause
  exit /b 1
)
node "saker-pocket\iniciar.mjs" --abrir-painel %*
if errorlevel 1 pause
endlocal
