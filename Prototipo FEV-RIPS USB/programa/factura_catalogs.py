# -*- coding: utf-8 -*-
import json
import re
from collections import OrderedDict
from functools import wraps
from pathlib import Path
from threading import RLock
from typing import Dict, Optional, List


# Solo catálogos de referencia: nunca RIPS, facturas ni datos de pacientes.
# Se comprueba la versión del archivo en cada acceso, incluso si antes faltaba.
_CATALOG_CACHE = OrderedDict()
_CATALOG_CACHE_LOCK = RLock()
_CATALOG_CACHE_LIMIT = 24
_CATALOG_DATA_DIR = Path(__file__).resolve().parent / "data"


def _cached_catalog(paths_for_call):
    def decorate(loader):
        @wraps(loader)
        def load(*args, **kwargs):
            signature = []
            seen_paths = set()
            for raw_path in paths_for_call(*args, **kwargs):
                path = Path(raw_path).absolute()
                if path in seen_paths:
                    continue
                seen_paths.add(path)
                try:
                    stat = path.stat()
                    version = (stat.st_mtime_ns, stat.st_size, stat.st_ctime_ns)
                except OSError:
                    version = None
                signature.append((str(path), version))
            key = (loader.__name__, tuple(signature))
            # Una sola carga en frío también cuando hay varias facturas en paralelo.
            with _CATALOG_CACHE_LOCK:
                if key in _CATALOG_CACHE:
                    _CATALOG_CACHE.move_to_end(key)
                    return _CATALOG_CACHE[key].copy()
                result = loader(*args, **kwargs)
                if result:
                    _CATALOG_CACHE[key] = result.copy()
                    while len(_CATALOG_CACHE) > _CATALOG_CACHE_LIMIT:
                        _CATALOG_CACHE.popitem(last=False)
                # Cada consumidor recibe su propio diccionario.
                return result
        return load
    return decorate


def read_text_safe(p: Path) -> Optional[str]:
    try:
        return p.read_text(encoding="utf-8", errors="ignore")
    except Exception:
        return None


def _paths_json_txt(base: str) -> List[Path]:
    return [
        _CATALOG_DATA_DIR / f"{base}.json",
        Path(f"data/{base}.json"),
        _CATALOG_DATA_DIR / f"{base}.txt",
        Path(f"data/{base}.txt"),
    ]


@_cached_catalog(lambda base: _paths_json_txt(base))
def _load_catalog_json_txt(base: str) -> Dict[str, str]:
    idx: Dict[str, str] = {}
    paths = _paths_json_txt(base)
    for p in paths:
        if p.suffix.lower() != ".json":
            continue
        try:
            if p.exists():
                data = json.loads(read_text_safe(p) or "[]")
                for row in (data or []):
                    code = str(row.get("codigo", "")).strip()
                    desc = str(row.get("descripcion", "")).strip()
                    if not code or not desc:
                        continue
                    idx[code] = desc
                    if code.isdigit():
                        idx[code.zfill(2)] = desc
                if idx:
                    return idx
        except Exception:
            pass
    for p in paths:
        if p.suffix.lower() != ".txt":
            continue
        try:
            if p.exists():
                for raw in (read_text_safe(p) or "").splitlines():
                    s = raw.strip()
                    if not s or s.startswith("#"):
                        continue
                    parts = re.split(r"[;,|\t]\s*", s, maxsplit=1)
                    if len(parts) != 2:
                        continue
                    code, desc = parts[0].strip(), parts[1].strip()
                    if not code or not desc:
                        continue
                    idx[code] = desc
                    if code.isdigit():
                        idx[code.zfill(2)] = desc
                if idx:
                    return idx
        except Exception:
            pass
    return idx


def load_tipo_usuario_db(path: Optional[Path] = None) -> Dict[str, str]:
    if path:
        return _load_catalog_json_txt(path.stem)
    return _load_catalog_json_txt("USUARIO")


def load_grupo_servicio_db(path: Optional[Path] = None) -> Dict[str, str]:
    if path:
        return _load_catalog_json_txt(path.stem)
    return _load_catalog_json_txt("GRUPOSERVICIOS")


def load_cups_db(path: Optional[Path] = None) -> Dict[str, str]:
    if path:
        return _load_catalog_json_txt(path.stem)
    return _load_catalog_json_txt("CUPS")


@_cached_catalog(lambda path=None: [path] if path else _paths_json_txt("FINALIDADES"))
def load_finalidades_db(path: Optional[Path] = None) -> Dict[str, str]:
    idx: Dict[str, str] = {}
    paths = [path] if path else _paths_json_txt("FINALIDADES")
    for p in paths:
        try:
            if not p.exists():
                continue
            if p.suffix.lower() == ".json":
                data = json.loads(read_text_safe(p) or "[]")
                for row in (data or []):
                    c = str(row.get("codigo", "")).strip()
                    d = str(row.get("descripcion", "")).strip()
                    if c and d:
                        idx[str(c).zfill(2) if str(c).isdigit() else c] = d
            else:
                for raw in (read_text_safe(p) or "").splitlines():
                    s = raw.strip()
                    if not s or s.startswith("#"):
                        continue
                    m = re.match(r"^\s*0*([0-9]{1,2})\s*[,;\s]\s*(.+?)\s*$", s)
                    if not m:
                        continue
                    idx[m.group(1).zfill(2)] = m.group(2).strip()
        except Exception:
            pass
    return idx


@_cached_catalog(lambda path=None: [path] if path else _paths_json_txt("CAUSAEXTERNA"))
def load_causa_externa_db(path: Optional[Path] = None) -> Dict[str, str]:
    idx: Dict[str, str] = {}
    paths = [path] if path else _paths_json_txt("CAUSAEXTERNA")
    for p in paths:
        try:
            if not p.exists():
                continue
            if p.suffix.lower() == ".json":
                data = json.loads(read_text_safe(p) or "[]")
                for row in (data or []):
                    c = str(row.get("codigo", "")).strip()
                    d = str(row.get("descripcion", "")).strip()
                    if c and d:
                        idx[str(c).zfill(2) if str(c).isdigit() else c] = d
            else:
                for raw in (read_text_safe(p) or "").splitlines():
                    s = raw.strip()
                    if not s or s.startswith("#"):
                        continue
                    m = re.match(r"^\s*0*([0-9]{1,2})\s*[,;\s-]\s*(.+?)\s*$", s)
                    if not m:
                        continue
                    idx[m.group(1).zfill(2)] = m.group(2).strip()
        except Exception:
            pass
    return idx


def _cie10_paths():
    return [_CATALOG_DATA_DIR / "CIE10.json", Path("data/CIE10.json"), _CATALOG_DATA_DIR / "CIE10.txt", Path("data/CIE10.txt")]


@_cached_catalog(lambda path=None: [path] if path else _cie10_paths())
def load_cie10_db(path: Optional[Path] = None) -> Dict[str, str]:
    idx: Dict[str, str] = {}
    ps = [path] if path else _cie10_paths()
    for p in ps:
        try:
            if not p.exists():
                continue
            if p.suffix.lower() == ".json":
                data = json.loads(read_text_safe(p) or "[]")
                for row in (data or []):
                    code = str(row.get("codigo", "")).upper().replace(".", "").strip()
                    name = str(row.get("descripcion", "")).strip()
                    if code and name:
                        idx[code] = name
                if idx:
                    return idx
            else:
                for raw in (read_text_safe(p) or "").splitlines():
                    s = raw.strip()
                    if not s or s.startswith("#"):
                        continue
                    parts = re.split(r"[;,|\t]", s, maxsplit=1)
                    if len(parts) != 2:
                        continue
                    c0 = str(parts[0]).upper().replace(".", "").strip()
                    if c0.lower() in ("codigo", "código", "code"):
                        continue
                    idx[c0] = parts[1].strip()
                if idx:
                    return idx
        except Exception:
            pass
    return idx
