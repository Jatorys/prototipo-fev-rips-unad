@echo off
setlocal
title FEVRIPSUNAD USB - Validador de facturas
pushd "%~dp0programa" || exit /b 1
set "FEVRIPSUNAD_USERS_FILE="
set "FEVRIPSUNAD_USERS_JSON="
set "FEVRIPSUNAD_SECRET_KEY="
set "FEVRIPSUNAD_SECRET_KEY_FILE="
set "SESSION_COOKIE_SECURE=0"
set "PY=..\runtime\python.exe"
if not exist "%PY%" goto incompleto
if not exist "..\FACTURACION\" mkdir "..\FACTURACION"
if not exist "config\usuarios.local.json" (
  echo Primer inicio de esta USB. Crea una clave propia para el usuario admin.
  echo Usa al menos 12 caracteres. Al escribir no se ven; pulsa Enter y repite.
  "%PY%" -B gestionar_usuarios.py crear admin
  if errorlevel 1 goto error
)
echo Abre http://127.0.0.4:8084/ en esta PC. Deja abierta esta ventana.
echo Para apagar el portable pulsa Ctrl+C aqui antes de expulsar la USB.
if /i "%~1"=="--sin-navegador" (
  "%PY%" -B servidor.py
) else (
  "%PY%" -B servidor.py --abrir
)
if errorlevel 1 goto error
popd
exit /b 0
:incompleto
echo No se encontro el motor. Extrae la carpeta completa antes de iniciar.
:error
echo No se pudo iniciar. Revisa el mensaje anterior y los permisos de escritura.
pause
popd
exit /b 1
