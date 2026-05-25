@echo off
setlocal

set "APP_DIR=%~dp0"
set "NODE_EXE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"

if not exist "%NODE_EXE%" (
  set "NODE_EXE=node"
)

start "Club Election Server" /min "%NODE_EXE%" "%APP_DIR%server.js"
timeout /t 1 /nobreak >nul
start "" "http://localhost:8787"

