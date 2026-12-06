# -*- coding: utf-8 -*-
import json
import re
from pathlib import Path


def _data_paths(*names) -> list[Path]:
    base_mod = Path(__file__).resolve().parent / "data"
    return [base_mod / name for name in names]


def _normalize_docnum(s: str) -> str:
    if not s:
        return ""
    return re.sub(r"\D+", "", str(s))


def _fix_mojibake(s: str) -> str:
    t = str(s or "")
    if not any(ch in t for ch in ("Ã", "Â", "â")):
        return t
    try:
        return t.encode("latin-1").decode("utf-8")
    except Exception:
        return t


def try_paths_for_medicos() -> list[Path]:
    return _data_paths("MEDICOS.json")


def try_paths_for_tipo_usuario() -> list[Path]:
    return _data_paths("USUARIO.json")


def try_paths_for_codigos_json() -> list[Path]:
    return _data_paths("CODIGOS.json")


def try_paths_for_municipio() -> list[Path]:
    return _data_paths("MUNICIPIO.json", "MUNIPIO.json")


def try_paths_for_entidad_nits() -> list[Path]:
    return _data_paths("NIT.json") + _data_paths("ENTIDADES_NIT.json") + _data_paths("ENTIDADES_NIT.txt")


def first_existing_mtime(paths: list[Path]) -> int:
    for p in paths:
        try:
            if p and p.exists():
                return int(p.stat().st_mtime)
        except Exception:
            continue
    return 0


_MEDICOS_IDX = None
_MEDICOS_IDX_MTIME = None


def load_medicos_index_file(custom_path: Path = None):
    global _MEDICOS_IDX, _MEDICOS_IDX_MTIME

    src_paths = [custom_path] if custom_path else try_paths_for_medicos()
    src_mtime = first_existing_mtime(src_paths)
    if _MEDICOS_IDX is not None and _MEDICOS_IDX_MTIME == src_mtime:
        return _MEDICOS_IDX

    idx = {}
    for p in src_paths:
        try:
            if p and p.exists() and p.suffix.lower() == ".json":
                data = json.loads(p.read_text(encoding="utf-8", errors="ignore"))
                for row in data:
                    code = _normalize_docnum(row.get("codigo", ""))
                    name = str(row.get("descripcion", "")).strip()
                    if code and name:
                        idx[code] = name
                if idx:
                    _MEDICOS_IDX = idx
                    _MEDICOS_IDX_MTIME = src_mtime
                    return idx
        except Exception:
            continue
    _MEDICOS_IDX = {}
    _MEDICOS_IDX_MTIME = src_mtime
    return {}


_TIPO_USUARIO_IDX = None


def load_tipo_usuario_index_file(custom_path: Path = None):
    global _TIPO_USUARIO_IDX
    if _TIPO_USUARIO_IDX is not None:
        return _TIPO_USUARIO_IDX

    idx = {}
    paths = [custom_path] if custom_path else try_paths_for_tipo_usuario()
    for p in paths:
        try:
            if p and p.exists() and p.suffix.lower() == ".json":
                data = json.loads(p.read_text(encoding="utf-8", errors="ignore"))
                for row in data:
                    code = str(row.get("codigo", "")).strip()
                    if code.isdigit():
                        code = code.zfill(2)
                    desc = str(row.get("descripcion", "")).strip()
                    if code and desc:
                        idx[code] = desc
                if idx:
                    _TIPO_USUARIO_IDX = idx
                    return idx
        except Exception:
            continue
    _TIPO_USUARIO_IDX = {}
    return {}


_MUNICIPIO_IDX = None


def load_municipio_catalog_file(custom_path: Path = None) -> dict:
    global _MUNICIPIO_IDX
    if _MUNICIPIO_IDX is not None:
        return _MUNICIPIO_IDX

    out = {}
    paths = [custom_path] if custom_path else try_paths_for_municipio()
    for p in paths:
        try:
            if not (p and p.exists() and p.suffix.lower() == ".json"):
                continue
            data = json.loads(p.read_text(encoding="utf-8", errors="ignore"))
            rows = []
            if isinstance(data, list):
                rows = data
            elif isinstance(data, dict):
                if isinstance(data.get("rows"), list):
                    rows = data.get("rows") or []
                elif isinstance(data.get("data"), list):
                    rows = data.get("data") or []
                else:
                    for k, v in data.items():
                        rows.append({"codigo": k, "descripcion": v})

            for row in rows:
                if not isinstance(row, dict):
                    continue
                raw_code = str(row.get("codigo", "") or row.get("code", "") or row.get("id", "")).strip()
                desc = _fix_mojibake(str(row.get("descripcion", "") or row.get("nombre", "") or row.get("name", "")).strip())
                digits = re.sub(r"\D+", "", raw_code)
                if not digits or not desc:
                    continue
                key5 = digits.zfill(5) if len(digits) <= 5 else digits[-5:]
                out[key5] = desc
                out[digits] = desc
                out[digits.lstrip("0") or "0"] = desc
            if out:
                _MUNICIPIO_IDX = out
                return out
        except Exception:
            continue

    _MUNICIPIO_IDX = {}
    return {}


def load_codigos_json_file(custom_path: Path = None):
    mapping = {}
    paths = [custom_path] if custom_path else try_paths_for_codigos_json()
    for p in paths:
        try:
            if p and p.exists() and p.suffix.lower() == ".json":
                data = json.loads(p.read_text(encoding="utf-8", errors="ignore"))
                for row in data:
                    code = str(row.get("codigo", "")).strip().upper()
                    msg = str(row.get("descripcion", "")).strip()
                    if code and msg:
                        mapping[code] = {"mensaje": msg, "explicacion": msg}
                if mapping:
                    return mapping
        except Exception:
            continue
    return mapping


def load_finalidades_catalog_file() -> dict:
    fin_map: dict = {}
    for p in _data_paths("FINALIDADES.json"):
        try:
            if p.exists() and p.suffix.lower() == ".json":
                data = json.loads(p.read_text(encoding="utf-8", errors="ignore"))
                for row in data:
                    code = str(row.get("codigo", "")).strip()
                    if code.isdigit():
                        code = code.zfill(2)
                    desc = str(row.get("descripcion", "")).strip()
                    if code and desc:
                        fin_map[code] = desc
                if fin_map:
                    return fin_map
        except Exception:
            continue
    if not fin_map:
        fin_map.update({"15": "DIAGNOSTICO", "44": "OTRA"})
    return fin_map


def load_causa_externa_catalog_file() -> dict:
    out = {}
    for p in _data_paths("CAUSAEXTERNA.json"):
        try:
            if p.exists() and p.suffix.lower() == ".json":
                data = json.loads(p.read_text(encoding="utf-8", errors="ignore"))
                for row in data:
                    code = str(row.get("codigo", "")).strip()
                    if code.isdigit():
                        code = code.zfill(2)
                    desc = str(row.get("descripcion", "")).strip()
                    if code and desc:
                        out[code] = desc
                if out:
                    return out
        except Exception:
            continue
    return out


def load_cie10_map_file() -> dict:
    m = {}
    for p in _data_paths("CIE10.json"):
        try:
            if p.exists() and p.suffix.lower() == ".json":
                data = json.loads(p.read_text(encoding="utf-8", errors="ignore"))
                for row in data:
                    code = str(row.get("codigo", "")).upper().replace(".", "").strip()
                    name = str(row.get("descripcion", "")).strip()
                    if code and name:
                        m[code] = name
                if m:
                    return m
        except Exception:
            continue
    return m


def load_cups_catalog_file() -> dict:
    out = {}
    for p in _data_paths("CUPS.json"):
        try:
            if p.exists() and p.suffix.lower() == ".json":
                data = json.loads(p.read_text(encoding="utf-8", errors="ignore"))
                for row in data:
                    code = str(row.get("codigo", "")).upper().replace(".", "").strip()
                    name = str(row.get("descripcion", "")).strip()
                    if code and name:
                        out[code] = name
                if out:
                    return out
        except Exception:
            continue
    return out


def load_grupo_servicio_catalog_file() -> dict:
    idx = {}
    for p in _data_paths("GRUPOSERVICIOS.json"):
        try:
            if p.exists() and p.suffix.lower() == ".json":
                data = json.loads(p.read_text(encoding="utf-8", errors="ignore"))
                for row in data:
                    code = str(row.get("codigo", "")).strip()
                    if code.isdigit():
                        code = code.zfill(2)
                    desc = str(row.get("descripcion", "")).strip()
                    if code and desc:
                        idx[code] = desc
                if idx:
                    return idx
        except Exception:
            continue
    return idx


def normalize_nit(s):
    return re.sub(r"\D+", "", (str(s) if s is not None else ""))


def load_entidad_nits_file(custom_path=None):
    nits = set()
    paths = [custom_path] if custom_path else try_paths_for_entidad_nits()
    for p in paths:
        try:
            p = Path(p)
            if not p.exists():
                continue
            if p.suffix.lower() == ".json":
                data = json.loads(p.read_text(encoding="utf-8", errors="ignore") or "[]")
                if isinstance(data, list):
                    for row in data:
                        if isinstance(row, dict):
                            nit = normalize_nit(row.get("id") if "id" in row else row.get("nit"))
                        else:
                            nit = normalize_nit(row)
                        if nit:
                            nits.add(nit)
            else:
                for line in p.read_text(encoding="utf-8", errors="ignore").splitlines():
                    s = line.strip()
                    if not s or s.startswith("#"):
                        continue
                    nit = normalize_nit(s.split(",", 1)[0])
                    if nit:
                        nits.add(nit)
        except Exception:
            continue
    return nits
