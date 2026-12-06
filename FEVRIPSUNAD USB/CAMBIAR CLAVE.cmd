@echo off
setlocal
title FEVRIPSUNAD USB - Cambiar clave
pushd "%~dp0programa" || exit /b 1
if not exist "config\usuarios.local.json" (
  echo Para crear el primer usuario abre INICIAR.cmd.
  goto fin
)
echo Cambiaras la clave de admin de ESTA memoria USB.
"..\runtime\python.exe" -B gestionar_usuarios.py cambiar-clave admin
if errorlevel 1 goto fin
echo Si el portable estaba abierto, detenlo con Ctrl+C y vuelve a iniciarlo.
:fin
pause
popd
