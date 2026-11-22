"""La carpeta se elige en la PC local; el navegador nunca suministra una ruta para autorizar."""
import json
import os
import subprocess
import threading
from pathlib import Path

PROGRAMA = Path(__file__).resolve().parent
PAQUETE = PROGRAMA.parent
AJUSTES = PROGRAMA / "config" / "carpeta-usb.json"
PREDETERMINADA = PAQUETE / "FACTURACION"
_DIALOGO = threading.Lock()
_PICKER = """
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$ventana = New-Object Windows.Forms.Form
$ventana.TopMost = $true
$dialogo = New-Object Windows.Forms.FolderBrowserDialog
try {
    $dialogo.Description = 'Elige la carpeta que contiene los meses, no una factura individual.'
    $dialogo.ShowNewFolderButton = $false
    if ($dialogo.ShowDialog($ventana) -eq [Windows.Forms.DialogResult]::OK) {
        [Console]::Write($dialogo.SelectedPath)
    }
} finally { $dialogo.Dispose(); $ventana.Dispose() }
"""


def validar(ruta, *, comprobar=True):
    p = Path(ruta)
    if not p.is_absolute():
        raise ValueError("Selecciona una carpeta absoluta.")
    p = p.resolve(strict=comprobar)
    # Permitir una carpeta compartida de facturación; nunca una unidad completa ni un recurso administrativo.
    unc = p.drive.startswith("\\\\")
    if (not unc and p == Path(p.anchor)) or (unc and p.drive.endswith("$")):
        raise ValueError("Selecciona una carpeta dedicada a facturación, no una unidad completa.")
    if (PAQUETE.is_relative_to(p) or p.is_relative_to(PROGRAMA)
            or p.is_relative_to(PAQUETE / "runtime")):
        raise ValueError("Selecciona la carpeta de facturas, no la del programa.")
    if comprobar and not p.is_dir():
        raise ValueError("La ruta elegida no es una carpeta.")
    return p


def cargar_carpeta():
    if not AJUSTES.is_file():
        return PREDETERMINADA
    try:
        cfg = json.loads(AJUSTES.read_text(encoding="utf-8"))
        p = Path(cfg["ruta"])
        if cfg["modo"] == "portable" and not p.is_absolute() and not p.drive and not p.root and ".." not in p.parts:
            return validar(PAQUETE / p, comprobar=False)
        if cfg["modo"] == "externa" and p.is_absolute():
            return validar(p, comprobar=False)
    except (OSError, KeyError, TypeError, ValueError):
        pass
    print("No se pudo recuperar la carpeta guardada. Se usará FACTURACION; puedes elegir otra.", flush=True)
    return PREDETERMINADA


def guardar_carpeta(ruta):
    p = validar(ruta)
    local = p.is_relative_to(PAQUETE)
    valor = {"modo": "portable" if local else "externa", "ruta": str(p.relative_to(PAQUETE) if local else p)}
    AJUSTES.parent.mkdir(parents=True, exist_ok=True)
    tmp = AJUSTES.with_suffix(".tmp")
    tmp.write_text(json.dumps(valor, ensure_ascii=False), encoding="utf-8")
    tmp.replace(AJUSTES)
    return p


def elegir_y_guardar_carpeta():
    if not _DIALOGO.acquire(blocking=False):
        raise RuntimeError("Ya hay una ventana para elegir carpeta abierta en este equipo.")
    try:
        ps = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
        try:
            resultado = subprocess.run([str(ps), "-NoProfile", "-STA", "-Command", _PICKER],
                capture_output=True, encoding="utf-8", errors="replace", timeout=300,
                creationflags=subprocess.CREATE_NO_WINDOW, check=True)
        except (subprocess.SubprocessError, OSError) as exc:
            raise RuntimeError("No se pudo completar la selección. Vuelve a pulsar «Elegir carpeta de facturas».") from exc
        ruta = resultado.stdout.strip()
        return guardar_carpeta(ruta) if ruta else None
    finally:
        _DIALOGO.release()
