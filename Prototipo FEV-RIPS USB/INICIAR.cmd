@echo off
setlocal
title Prototipo FEV-RIPS USB
pushd "%~dp0programa" || exit /b 1
set "FEV_RIPS_USERS_FILE="
set "FEV_RIPS_USERS_JSON="
set "FEV_RIPS_SECRET_KEY="
set "FEV_RIPS_SECRET_KEY_FILE="
if not exist "..\runtime\python.exe" goto incompleto
if not exist "config\usuarios.local.json" (
  echo Primer inicio: crea una clave para admin de 12 caracteres o mas.
  echo Mientras la escribes no se muestra en pantalla. Presiona Enter y repitela.
  "..\runtime\python.exe" -B gestionar_usuarios.py crear admin
  if errorlevel 1 goto error
)
echo Deja abierta esta ventana. Para detener el portable pulsa Ctrl+C.
echo Direccion solo en esta PC: http://127.0.0.2:8082/
"..\runtime\python.exe" -B servidor.py --abrir
if errorlevel 1 goto error
popd
exit /b 0
:incompleto
echo Falta el motor del programa. Extrae o copia la carpeta completa.
:error
echo No se pudo iniciar. Revisa el mensaje anterior y que puedas escribir en la carpeta.
pause
popd
exit /b 1
