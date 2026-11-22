# -*- coding: utf-8 -*-
import os, re, json, time
import xml.etree.ElementTree as ET
from functools import lru_cache
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
import threading

from informe_runtime import (
    _progress_init, _progress_update, _progress_done,
    _make_cache_key, _build_etag, _fresh_enough,
    get_progress_state, get_report_cache, store_report_cache,
    start_progress_once, fail_progress,
)
from informe_catalogs import (
    first_existing_mtime as _catalog_first_existing_mtime,
    try_paths_for_medicos as _catalog_try_paths_for_medicos,
    load_medicos_index_file as _catalog_load_medicos_index_file,
    load_tipo_usuario_index_file as _catalog_load_tipo_usuario_index_file,
    load_municipio_catalog_file as _catalog_load_municipio_catalog_file,
    load_codigos_json_file as _catalog_load_codigos_json_file,
    load_finalidades_catalog_file as _catalog_load_finalidades_catalog_file,
    load_causa_externa_catalog_file as _catalog_load_causa_externa_catalog_file,
    load_grupo_servicio_catalog_file as _catalog_load_grupo_servicio_catalog_file,
    normalize_nit as _catalog_normalize_nit,
    try_paths_for_entidad_nits as _catalog_try_paths_for_entidad_nits,
    load_entidad_nits_file as _catalog_load_entidad_nits_file,
)
from flask import Blueprint, current_app, flash, jsonify, make_response, redirect, render_template, request, session, url_for
from proteccion_entradas import PathValidationError, resolve_allowed_directory
from factura_parsers import (
    discover_facturas, find_invoice_files,
    parse_xml_invoice, parse_rips_json, parse_cuv_json,
)

# ===== (opc) catÃ¡logos desde BD (deshabilitado si RIPS_DISABLE_DB=1)
def _empty_dict_map():
    return {}


def _empty_text(*_args, **_kwargs):
    return ""


get_medicos_map = _empty_dict_map
get_tipo_usuario_map = _empty_dict_map
get_finalidades_map = _empty_dict_map
get_cuv_codes_map = _empty_dict_map
get_causa_externa_map = _empty_dict_map
get_cie10_desc = _empty_text
_DB_CATALOGS = False

informe_bp = Blueprint("informe_bp", __name__)

# ---------------------------------------------------------------------
# Helpers anulaciones / formatos
# ---------------------------------------------------------------------
def _norm_factura(s: str) -> str:
    return (s or "").strip().upper()

def _parse_reference_ids_from_xml(xml_path: str):
    out = []
    try:
        tree = ET.parse(xml_path)
        root = tree.getroot()
        for el in root.iter():
            if isinstance(el.tag, str) and el.tag.endswith("ReferenceID"):
                if el.text:
                    out.append(_norm_factura(el.text))
    except Exception:
        pass
    return out

@lru_cache(maxsize=64)
def get_annulled_invoices(base_dir: str, yyyymm: str) -> set[str]:
    anuladas = set()
    carpeta_notas = os.path.join(base_dir, yyyymm, "FACTURAS_NOTA")
    if not os.path.isdir(carpeta_notas):
        return anuladas
    for root, _dirs, files in os.walk(carpeta_notas):
        for fname in files:
            if not fname.lower().endswith(".xml"):
                continue
            xml_path = os.path.join(root, fname)
            for rid in _parse_reference_ids_from_xml(xml_path):
                if rid:
                    anuladas.add(rid)
    return anuladas

def _to_float_amount(val):
    if val is None:
        return None
    s = str(val).strip().replace(" ", "").replace("\u00A0", "")
    if not s:
        return None
    has_dot = "." in s
    has_comma = "," in s
    try:
        if has_dot and has_comma:
            if s.rfind(".") > s.rfind(","):
                return float(s.replace(",", ""))
            return float(s.replace(".", "").replace(",", "."))
        if has_comma:
            if s.count(",") == 1 and len(s.split(",")[-1]) in (2, 3):
                return float(s.replace(".", "").replace(",", "."))
            return float(s.replace(",", ""))
        return float(s)
    except Exception:
        try:
            return float(s.replace(".", ""))
        except Exception:
            return None

def _fmt_money(n):
    if n is None:
        return ""
    txt = f"{n:,.2f}"
    return txt.replace(",", "x").replace(".", ",").replace("x", ".")

def _normalize_docnum(s: str) -> str:
    if not s:
        return ""
    return re.sub(r"\D+", "", str(s))

def _fix_mojibake(s: str) -> str:
    """
    Repara texto tipo 'ValidaciÃ³n' -> 'Validación' cuando aplica.
    Si el texto ya está bien, lo deja intacto.
    """
    t = str(s or "")
    if not any(ch in t for ch in ("Ã", "Â", "â")):
        return t
    try:
        return t.encode("latin-1").decode("utf-8")
    except Exception:
        return t

def _coerce_int(x, default=0):
    try:
        return int(x)
    except Exception:
        try:
            s = str(x).strip().replace(",", "")
            if not s:
                return default
            return int(float(s))
        except Exception:
            return default


_PATH_SEG_RE = re.compile(r"^([A-Za-z_][A-Za-z0-9_]*)(?:\[(\d+)\])?$")

def _iter_path_segments(path: str):
    for raw in str(path or "").split("."):
        seg = raw.strip()
        if not seg:
            continue
        m = _PATH_SEG_RE.match(seg)
        if not m:
            continue
        key = m.group(1)
        idx = m.group(2)
        yield key, (int(idx) if idx is not None else None)

def _dict_get_ci(d: dict, key: str):
    if key in d:
        return d.get(key)
    lk = str(key).lower()
    for dk, dv in d.items():
        if str(dk).lower() == lk:
            return dv
    return None

def _stringify_rips_value(v, max_len: int = 220) -> str:
    if v is None:
        return ""
    if isinstance(v, bool):
        s = "true" if v else "false"
    elif isinstance(v, (int, float)):
        s = str(v)
    elif isinstance(v, (dict, list)):
        try:
            s = json.dumps(v, ensure_ascii=False)
        except Exception:
            s = str(v)
    else:
        s = str(v)
    s = _fix_mojibake(s).strip()
    if not s:
        return "(vacio)"
    if len(s) > max_len:
        return s[: max_len - 3] + "..."
    return s

def _rips_value_from_path(users, path: str) -> str:
    if not isinstance(users, list) or not users:
        return ""
    if not str(path or "").strip():
        return ""
    node = {"usuarios": users}
    for key, idx in _iter_path_segments(path):
        if not isinstance(node, dict):
            return ""
        node = _dict_get_ci(node, key)
        if node is None:
            return ""
        if idx is not None:
            if not isinstance(node, list):
                return ""
            if idx < 0 or idx >= len(node):
                return ""
            node = node[idx]
    return _stringify_rips_value(node)

def _cuv_ref_value(obs: str, *needle_tokens: str) -> str:
    txt = _fix_mojibake(str(obs or ""))
    pairs = re.findall(r"([A-Za-z0-9_ ]{2,38})\(([^)]+)\)", txt)
    for k, v in pairs:
        kk = re.sub(r"\s+", "", str(k)).lower()
        for token in needle_tokens:
            if token and token.lower() in kk:
                return str(v).strip()
    return ""

def _suggest_fix_for_cuv_example(code: str, obs: str) -> str:
    code_u = str(code or "").upper().strip()
    obs_t = _fix_mojibake(str(obs or "")).strip()

    if code_u == "RVC005":
        return "Revise tipoUsuario en RIPS y deje un valor coherente con cobertura/plan del XML."

    if code_u == "RVC019":
        ref = _cuv_ref_value(obs_t, "dato", "codconsulta", "codprocedimiento")
        if ref:
            return f"Valide que el CUPS del campo coincida con el diagnostico principal. Referencia CUV: {ref}."
        return "Valide CUPS vs diagnostico principal y actualice el dato en RIPS."

    if code_u == "RVC059":
        ref_code = _cuv_ref_value(obs_t, "codconsulta", "codprocedimiento", "dato")
        ref_fin  = _cuv_ref_value(obs_t, "finalidad")
        ref_cau  = _cuv_ref_value(obs_t, "causa")
        refs = []
        if ref_code:
            refs.append(f"codigo {ref_code}")
        if ref_fin:
            refs.append(f"finalidad {ref_fin}")
        if ref_cau:
            refs.append(f"causa {ref_cau}")
        if refs:
            return "Ajuste CUPS y atributos relacionados segun tabla de referencia: " + ", ".join(refs) + "."
        return "Ajuste CUPS con grupo de servicio/finalidad/causa segun la tabla de referencia."

    if code_u == "RVC063":
        return "Reemplace codTecnologiaSalud por un codigo IUM/CUM valido (catalogo SISPRO)."

    if code_u == "RVC065":
        return "Valide regla de concentracion/unidad segun concepto. Para 01, 02 o 04 normalmente puede ir null."

    if obs_t:
        return "Use la referencia CUV y corrija el campo en RIPS para que cumpla la regla."
    return "Corrija el dato reportado en RIPS y vuelva a procesar."


def _safe_int_arg(name: str, default: int, min_v: int | None = None, max_v: int | None = None) -> int:
    n = _coerce_int(request.args.get(name, default), default)
    if min_v is not None:
        n = max(min_v, n)
    if max_v is not None:
        n = min(max_v, n)
    return n


def _sane_count(x, max_reasonable=1000000):
    n = _coerce_int(x, 0)
    return n if 0 <= n <= max_reasonable else 0

def _norm_code2(v) -> str | None:
    """Devuelve '00'..'99' tomado SOLO del JSON."""
    s = str(v or "").strip()
    m = re.search(r"\b(\d{1,2})\b", s)
    return m.group(1).zfill(2) if m else None

# ---------------------------------------------------------------------
# NORMALIZACIÃ“N DE MESES (solo fechas; sin tocar el resto)
# ---------------------------------------------------------------------
def _normalize_month_token(tok: str) -> str | None:
    """
    Acepta: '202508', '2025-08', '2025/8', '2025 08', '2025_8' y devuelve 'YYYY-MM'.
    """
    if not tok:
        return None
    s = str(tok).strip()

    # Si viene como YYYYMM (solo dÃ­gitos)
    only_digits = re.sub(r"\D+", "", s)
    if len(only_digits) == 6 and only_digits[:4].isdigit() and only_digits[4:].isdigit():
        y, m = only_digits[:4], only_digits[4:]
        if "01" <= m <= "12":
            return f"{y}-{m}"

    # YYYY con separador + M o MM
    m2 = re.match(r"^\s*(\d{4})\D+(\d{1,2})\s*$", s)
    if m2:
        y, m = m2.group(1), m2.group(2).zfill(2)
        if "01" <= m <= "12":
            return f"{y}-{m}"

    return None


def _normalize_months_for_base(months_in: list[str], base_dir: Path) -> list[str]:
    """
    Para cada token genera 'YYYY-MM' y, si existe, tambiÃ©n su variante 'YYYYMM'.
    Devuelve primero las que existan fÃ­sicamente; si ninguna existe, devuelve las 'YYYY-MM'.
    """
    if not months_in:
        return []

    out, seen = [], set()

    for tok in months_in:
        norm = _normalize_month_token(tok) or (tok.strip() if tok else "")
        if not norm:
            continue
        yyyymm = norm.replace("-", "")

        added = False
        for candidate in (norm, yyyymm):
            if candidate and candidate not in seen and (base_dir / candidate).exists():
                out.append(candidate)
                seen.add(candidate)
                added = True
        if not added and norm not in seen:
            out.append(norm)
            seen.add(norm)

    return out

# ---------------------------------------------------------------------
# CARGA DE CATÃLOGOS (JSON/BD)
# ---------------------------------------------------------------------
def _try_paths_for_medicos():
    return _catalog_try_paths_for_medicos()

def _first_existing_mtime(paths: list[Path]) -> int:
    return _catalog_first_existing_mtime(paths)

def _load_medicos_index(custom_path: Path = None):
    if _DB_CATALOGS:
        try:
            m = get_medicos_map() or {}
            idx = {}
            for k, v in m.items():
                kk = _normalize_docnum(k)
                if kk:
                    idx[kk] = str(v).strip()
            if idx:
                return idx
        except Exception:
            pass
    return _catalog_load_medicos_index_file(custom_path)

def _load_tipo_usuario_index(custom_path: Path = None):
    if _DB_CATALOGS:
        try:
            m = get_tipo_usuario_map() or {}
            if m:
                idx = {}
                for k, v in m.items():
                    kk = str(k).strip()
                    if kk.isdigit():
                        kk = kk.zfill(2)
                    idx[kk] = str(v).strip()
                return idx
        except Exception:
            pass
    return _catalog_load_tipo_usuario_index_file(custom_path)

def _load_municipio_catalog(custom_path: Path = None) -> dict:
    return _catalog_load_municipio_catalog_file(custom_path)

def _load_codigos_json(custom_path: Path = None):
    return _catalog_load_codigos_json_file(custom_path)

def _load_finalidades_catalog() -> dict:
    if _DB_CATALOGS:
        try:
            m = get_finalidades_map() or {}
            if m:
                out = {}
                for k, v in m.items():
                    k2 = str(k).zfill(2) if str(k).isdigit() else str(k)
                    out[k2] = str(v).strip()
                return out
        except Exception:
            pass
    return _catalog_load_finalidades_catalog_file()

def _load_causa_externa_catalog() -> dict:
    if _DB_CATALOGS:
        try:
            m = get_causa_externa_map() or {}
            if m:
                out = {}
                for k, v in m.items():
                    kk = str(k).strip()
                    if kk.isdigit():
                        kk = kk.zfill(2)
                    out[kk] = str(v).strip()
                return out
        except Exception:
            pass
    return _catalog_load_causa_externa_catalog_file()

def _load_grupo_servicio_catalog() -> dict:
    return _catalog_load_grupo_servicio_catalog_file()

@lru_cache(maxsize=1)
def _get_cuv_catalog() -> dict:
    if _DB_CATALOGS:
        try:
            m = get_cuv_codes_map() or {}
            if m:
                return {str(k).strip().upper(): {"explicacion": (v or "").strip()} for k, v in m.items()}
        except Exception:
            pass
    return _load_codigos_json()

# ---------------------------------------------------------------------
# NITs de entidades
# ---------------------------------------------------------------------
def _normalize_nit(s):
    return _catalog_normalize_nit(s)

def _try_paths_for_entidad_nits():
    return _catalog_try_paths_for_entidad_nits()

def _load_entidad_nits(custom_path=None):
    return _catalog_load_entidad_nits_file(custom_path)

# ---------------------------------------------------------------------
# Filtro Jinja (solo anota si el texto YA trae cÃ³digos)
# ---------------------------------------------------------------------
@informe_bp.app_template_filter("format_rips")
def _format_rips(rips_text: str) -> str:
    if not rips_text:
        return rips_text or ""
    out = rips_text

    # Finalidad
    fin_idx = _load_finalidades_catalog() or {}
    def _fin_repl(m):
        prefix = m.group(1)
        code_raw = (m.group(2) or "").strip()
        code = code_raw.zfill(2) if code_raw.isdigit() else code_raw
        desc = fin_idx.get(code)
        return f"{prefix}{code} ({desc})" if desc else f"{prefix}{code_raw}"
    out = re.sub(
        r"(?i)(\bfin(?:alidad|dalidad)?\s*[:=]\s*)(\d{1,2})(?!\d)(?!\s*\()",
        _fin_repl,
        out,
    )

    # Causa externa
    causa_idx = _load_causa_externa_catalog() or {}
    def _causa_repl(m):
        prefix = m.group(1)
        code_raw = (m.group(2) or "").strip()
        code = code_raw.zfill(2) if code_raw.isdigit() else code_raw
        desc = causa_idx.get(code)
        return f"{prefix}{code} ({desc})" if desc else f"{prefix}{code_raw}"
    out = re.sub(
        r"(?i)(\bcausa(?:\s*externa)?\s*[:=]\s*)(\d{1,2})(?!\d)(?!\s*\()",
        _causa_repl,
        out,
    )

    # Grupo de servicio
    grp_idx = _load_grupo_servicio_catalog() or {}
    def _grp_repl(m):
        prefix = m.group(1)
        code_raw = (m.group(2) or "").strip()
        code = code_raw.zfill(2) if code_raw.isdigit() else code_raw
        desc = grp_idx.get(code) or (grp_idx.get(code.zfill(2)) if code_raw.isdigit() else None)
        return f"{prefix}{code} ({desc})" if desc else f"{prefix}{code_raw}"
    out = re.sub(
        r"(?im)(\b(?:GS|G\.S\.|GRUPO(?:\s*DE)?\s*SERVICIO(?:S)?)\s*[:=]\s*)(\d{1,2})(?!\d)(?!\s*\()",
        _grp_repl,
        out,
    )

    return out


# ---------------------------------------------------------------------
@informe_bp.route('/informe-progress', methods=['GET'])
def informe_progress():
    if "usuario" not in session:
        return jsonify({"error": "auth required"}), 381
    key = (request.args.get('key') or '').strip()
    current_user = str(session.get("usuario") or "")
    stored = get_progress_state(key, current_user)
    data = (
        {key: value for key, value in stored.items() if key != "user"}
        if stored
        else {'pct': 0, 'phase': 'pendiente', 'done': 0}
    )
    return jsonify(data)

@informe_bp.route("/informe-facturas", methods=["GET"])
def informe_facturas():
    if "usuario" not in session:
        flash("Debes iniciar sesion primero.", "warning")
        return redirect(url_for("login"))

    base = (request.args.get("base") or str(current_app.config["ALLOWED_DATA_ROOTS"][0])).strip()
    try:
        base_dir = resolve_allowed_directory(
            base, current_app.config.get("ALLOWED_DATA_ROOTS", []), must_exist=False
        )
    except PathValidationError as exc:
        return make_response(f"Ruta no autorizada: {exc}", 403)
    base = str(base_dir)

    # --- MESES: aceptar 202508, 2025-08, 2025/8, etc. ---
    months_list_param = request.args.getlist("months")
    raw_months = (request.args.get("months") or "").strip()
    tokens = []
    for t in (months_list_param or []):
        tokens.extend([x.strip() for x in re.split(r"[,;\s]+", str(t)) if x.strip()])
    if raw_months:
        tokens.extend([x.strip() for x in re.split(r"[,;\s]+", raw_months) if x.strip()])
    seen = set()
    months_list_param = [x for x in tokens if not (x in seen or seen.add(x))]

    months_norm = _normalize_months_for_base(months_list_param, base_dir)
    months_text = ", ".join(months_norm)

    # ParÃ¡metros y flags


    run = (request.args.get("run") == "1")
    as_async = (request.args.get("async", "0") == "1")
    async_worker = (request.args.get("async_worker", "0") == "1")
    refresh = (request.args.get("refresh", "0") == "1")
    page = _safe_int_arg("page", 1, min_v=1, max_v=10_000_000)
    per_page = _safe_int_arg("per_page", 50_000, min_v=1, max_v=200_000)
    workers = _safe_int_arg("workers", 8, min_v=1, max_v=32)
    medicos_stamp = _first_existing_mtime(_try_paths_for_medicos()) if run else 0
    csrf_cache_scope = str(session.get("_csrf_token") or "")
    if not csrf_cache_scope:
        csrf_factory = current_app.jinja_env.globals.get("csrf_token")
        if callable(csrf_factory):
            csrf_cache_scope = str(csrf_factory() or "")

    # Clave de progreso (y de cachÃ©)
    key_for_progress = _make_cache_key(
        schema="2026-11-20-listado-v3",
        base=base, months=months_text,
        page=page, per_page=per_page, workers=workers, usuario=str(session.get("usuario", "")),
        medicos_stamp=medicos_stamp, session_scope=csrf_cache_scope,
    )

    # --- ASYNC: lanzar en segundo plano y devolver key ---
    if as_async and run and months_text and not async_worker:
        current_user = str(session.get("usuario") or "")
        if not refresh and get_report_cache(key_for_progress, current_user):
            return jsonify({"key": key_for_progress, "status": "ready"})
        if not start_progress_once(key_for_progress, user=current_user):
            return jsonify({"key": key_for_progress, "status": "running"})
        app_obj = current_app._get_current_object()
        user_for_worker = str(session.get("usuario", "") or "Admin")
        csrf_for_worker = csrf_cache_scope

        def _worker(app=app_obj):
            try:
                
                from urllib.parse import urlencode
                qs = urlencode({
                    "base": base, "months": months_text,
                    "run": "1", "refresh": "1" if refresh else "0",
                    "workers": workers, "async": "0", "async_worker": "1",
                    "page": page, "per_page": per_page
                }, doseq=True)
                with app.app_context():
                    with app.test_request_context(f"/informe-facturas?{qs}"):
                        session['usuario'] = user_for_worker
                        session['_csrf_token'] = csrf_for_worker
                        _progress_update(key_for_progress, 5, 'Meses listos')
                        try:
                            result = app.make_response(informe_facturas())
                            if result.status_code != 200:
                                fail_progress(key_for_progress)
                                return
                            # También conserva respuestas vacías o con avisos;
                            # abrir el resultado no debe repetir la lectura de red.
                            body = result.get_data(as_text=True)
                            store_report_cache(key_for_progress, body, _build_etag(body), user_for_worker)
                            _progress_done(key_for_progress)
                        except Exception as error:
                            app.logger.error(
                                "event=informe_worker_failed exception=%s",
                                type(error).__name__,
                            )
                            fail_progress(key_for_progress)
            except Exception as error:
                app.logger.error(
                    "event=informe_worker_context_failed exception=%s",
                    type(error).__name__,
                )
                fail_progress(key_for_progress)
        threading.Thread(target=_worker, daemon=True).start()
        return jsonify({"key": key_for_progress, "status": "started"})

    # ---- CACHÃ‰ (si run y months y no refresh) ----
    if run and months_text and not refresh:
        key = _make_cache_key(
            schema="2026-11-20-listado-v3",
            base=base, months=months_text,
            page=page, per_page=per_page, workers=workers, usuario=str(session.get("usuario", "")),
            medicos_stamp=medicos_stamp, session_scope=csrf_cache_scope,
        )
        cached = get_report_cache(key, str(session.get("usuario") or ""))
        if cached:
            inm = request.headers.get("If-None-Match")
            ims = request.headers.get("If-Modified-Since")
            if inm and inm.strip('"') == cached["etag"]:
                resp = make_response("", 304)
                resp.headers["ETag"] = f'"{cached["etag"]}"'
                resp.headers["Last-Modified"] = time.strftime("%a, %d %b %Y %H:%M:%S GMT", time.gmtime(cached["last"]))
                resp.headers["Cache-Control"] = "no-store"
                return resp
            if ims and _fresh_enough(cached["last"], ims):
                resp = make_response("", 304)
                resp.headers["ETag"] = f'"{cached["etag"]}"'
                resp.headers["Last-Modified"] = time.strftime("%a, %d %b %Y %H:%M:%S GMT", time.gmtime(cached["last"]))
                resp.headers["Cache-Control"] = "no-store"
                return resp
            resp = make_response(cached["html"], 200)
            resp.headers["Content-Type"] = "text/html; charset=utf-8"
            resp.headers["ETag"] = f'"{cached["etag"]}"'
            resp.headers["Last-Modified"] = time.strftime("%a, %d %b %Y %H:%M:%S GMT", time.gmtime(cached["last"]))
            resp.headers["Cache-Control"] = "no-store"
            return resp

    # --- Primer render (sin ejecutar informe) ---
    if not (run and months_text):
        try:
            _progress_update(key_for_progress, 85, 'Renderizando')
        except Exception:
            pass
        return render_template("informe_facturas.html", rows=[], base=base, months_text=months_text)

    # --- EjecuciÃ³n real del informe ---
    entity_nits = _load_entidad_nits()

    if not base_dir.exists():
        flash(f"No puedo acceder a la ruta base: {base_dir}", "danger")
        return render_template("informe_facturas.html", rows=[], base=base, months_text=months_text)

    months = [m.strip() for m in months_text.split(",") if m.strip()]
    _progress_update(key_for_progress, 25, 'Explorando facturas')
    facturas = discover_facturas(base_dir, months)

    # Excluir anuladas por NOTAS
    if refresh:
        clear_annulled_cache = getattr(get_annulled_invoices, "cache_clear", None)
        if callable(clear_annulled_cache):
            clear_annulled_cache()
    anuladas_total = set()
    for ym in months:
        anuladas_total |= get_annulled_invoices(base, ym)
    if anuladas_total:
        facturas = [f for f in facturas if _norm_factura(f) not in anuladas_total]

    _progress_update(key_for_progress, 38, 'Filtrando anuladas')
    if not facturas:
        flash("No encontrÃ© carpetas de factura en los meses indicados.", "warning")
        return render_template("informe_facturas.html", rows=[], base=base, months_text=months_text)

    

    medicos_idx = _load_medicos_index()
    tipo_idx = _load_tipo_usuario_index() or {}
    grp_idx = _load_grupo_servicio_catalog() or {}

    def _build_row(factura):
        xml_file = rips_file = cuv_file = None
        for m in months:
            x, r, c = find_invoice_files(base_dir / m, factura)
            if x or r or c:
                xml_file, rips_file, cuv_file = x, r, c
                break

        eps = "(sin EPS)"; fecha = "(sin fecha)"
        xml_txt = "No disponible"; rips_txt = "No disponible"; cuv_txt = "No disponible"

        # -------- XML --------
        total_xml = None; xml_data = {}
        allow_evento_if_entity = False  # PERMITE mantener EVENTO/CAPITA si el NIT es ENTIDAD
        if xml_file:
            xml_data = parse_xml_invoice(xml_file) or {}
            eps = xml_data.get("EPS_Nombre") or eps
            fecha = xml_data.get("FechaEmision") or fecha
            total_xml = _to_float_amount(xml_data.get("ValorTotal"))
            # NIT -> prioridad absoluta
            eps_nit_norm = _normalize_nit(xml_data.get("EPS_NIT"))
            allow_evento_if_entity = bool(eps_nit_norm and (eps_nit_norm in entity_nits))
            lines = [
                f"Factura: {xml_data.get('NumeroFactura','')}",
                f"Fecha emision: {xml_data.get('FechaEmision','')}",
                f"Total: {_fmt_money(total_xml) if total_xml is not None else (xml_data.get('ValorTotal',''))}",
                f"EPS: {xml_data.get('EPS_Nombre','')} (NIT {xml_data.get('EPS_NIT','')})",
            ]
            if xml_data.get("NumeroContrato"):
                lines.append(f"Contrato: {xml_data.get('NumeroContrato')}")
            if xml_data.get("Paciente"):
                lines.append(f"Paciente (XML): {xml_data.get('Paciente')}")
            xml_txt = "\n".join(lines)

        # -------- RIPS (SOLO JSON) --------

        medicos_doc = []

        usuarios_cnt = 0

        tipos_usuario_all = []
        rips_users = []
        rips_raw_users = []

        if rips_file:
            rips_info = parse_rips_json(rips_file, medicos_map=medicos_idx) or {}

            # Texto para mostrar
            rips_txt = rips_info.get("texto") or "No disponible"


            medicos_doc = rips_info.get("medicos") or []
            usuarios_cnt = _sane_count(
                rips_info.get("usuarios_cnt") if rips_info.get("usuarios_cnt") is not None
                else len(rips_info.get("usuarios") or rips_info.get("pacientes") or [])
            )





            # usuarios_slim
            rips_users = rips_info.get("usuarios_slim") or []
            rips_raw_users = rips_info.get("usuarios") or []

            # Enriquecer usuarios con catÃ¡logos y sobreescribir claves visibles

            def _enrich_user(u):
                u2 = dict(u or {})

                # Tipo de Usuario
                tc = None
                for k in ("tipoUsuario", "tipo_usuario", "tipo_de_usuario", "tipo"):
                    if k in u2 and u2[k] is not None:
                        tc = _norm_code2(u2[k]); 
                        if tc: break
                tdesc = tipo_idx.get(tc, "") if tc else ""
                tfmt  = f"{tc} ({tdesc})" if tc and tdesc else (tc or "")

                # Grupo de Servicio
                gc = None
                for k in ("grupoServicio", "grupo_servicio", "GS", "gs", "grupo"):
                    if k in u2 and u2[k] is not None:
                        gc = _norm_code2(u2[k]); 
                        if gc: break
                gdesc = grp_idx.get(gc, "") if gc else ""
                gfmt  = f"{gc} ({gdesc})" if gc and gdesc else (gc or "")

                # Guardar campos normalizados
                u2["tipoUsuario_raw"] = tc
                u2["tipoUsuario_code"] = tc
                u2["tipoUsuario_desc"] = tdesc
                u2["tipoUsuario_fmt"]  = tfmt

                u2["grupoServicio_raw"] = gc
                u2["grupoServicio_code"] = gc
                u2["grupoServicio_desc"] = gdesc
                u2["grupoServicio_fmt"]  = gfmt

                # Sobrescribir posibles claves que el template imprime
                for k in ("tipoUsuario", "tipo_usuario", "tipo_de_usuario", "tipo"):
                    if k in u2 or k in ("tipoUsuario", "tipo"):
                        u2[k] = tfmt
                for k in ("grupoServicio", "grupo_servicio", "GS", "gs", "grupo"):
                    if k in u2 or k in ("grupoServicio", "GS"):
                        u2[k] = gfmt

                return u2

            rips_users = [_enrich_user(u) for u in (rips_users or [])]

            # Tipos de usuario (para copago) SOLO desde JSON
            usuarios_list = rips_info.get("usuarios") or rips_info.get("pacientes") or []
            if isinstance(usuarios_list, list):
                for u in usuarios_list:
                    for k in ("tipoUsuario", "tipo_usuario", "tipo_de_usuario", "tipo"):
                        code = str((u or {}).get(k) or "").strip()
                        if code:
                            m = re.search(r"\b(\d{1,2})\b", code)
                            if m:
                                tipos_usuario_all.append(m.group(1).zfill(2))
                                break
            if not tipos_usuario_all:
                for k in ("tipoUsuario", "tipo_usuario", "tipo_de_usuario", "tipo"):
                    code = str(rips_info.get(k) or "").strip()
                    if code:
                        m = re.search(r"\b(\d{1,2})\b", code)
                        if m:
                            tipos_usuario_all.append(m.group(1).zfill(2))
                            break

        # MÃ©dicos mapeados CC->Nombre

        medicos_det = []
        for md in sorted(set(medicos_doc)):
            raw_md = str(md or "").strip()
            key = _normalize_docnum(raw_md)
            nombre = (medicos_idx.get(key) or "").strip()

            medicos_det.append({
                "doc": raw_md,
                "doc_num": key,
                "nombre": nombre,
            })

        # -------- CUV --------
        cuv_codes = []
        if cuv_file:
            cuv_info = parse_cuv_json(cuv_file) or {}
            cuv_txt = cuv_info.get("texto", "No disponible")
            codes_from_parser = cuv_info.get("codes") or []
            if not codes_from_parser:
                try:
                    data = json.loads(Path(cuv_file).read_text(encoding="utf-8", errors="ignore") or "{}")
                    notifs = data.get("ResultadosValidacion") or []
                    buckets = {}
                    for n in notifs:
                        code = str(n.get("Codigo", "")).strip().upper()
                        if not code:
                            continue
                        item = {
                            "fuente": n.get("Fuente", ""),
                            "descripcion": (n.get("Descripcion", "") or "").strip(),
                            "obs": n.get("Observaciones", ""),
                            "path": n.get("PathFuente", "")
                        }
                        b = buckets.setdefault(code, {"code": code, "count": 0, "items": []})
                        b["count"] += 1
                        b["items"].append(item)
                    codes_from_parser = sorted(buckets.values(), key=lambda x: (-x["count"], x["code"]))
                except Exception:
                    codes_from_parser = []

            examples_by_code = {e["code"]: (e.get("items") or []) for e in codes_from_parser if e.get("code")}
            for entry in (codes_from_parser or []):
                code = (entry.get("code") or "").upper()
                count = _sane_count(entry.get("count", 0) or 0)
                raw_examples = entry.get("items") or entry.get("examples") or examples_by_code.get(code, [])
                ejemplos = []
                for ex in (raw_examples or []):
                    if isinstance(ex, dict):
                        ex2 = dict(ex)
                    else:
                        ex2 = {"descripcion": str(ex or "")}
                    ex2["fuente"] = _fix_mojibake(str(ex2.get("fuente", "") or ""))
                    ex2["descripcion"] = _fix_mojibake(str(ex2.get("descripcion", "") or ""))
                    ex2["obs"] = _fix_mojibake(str(ex2.get("obs", "") or ""))
                    ex2["path"] = _fix_mojibake(str(ex2.get("path", "") or ""))
                    val_rips = _rips_value_from_path(rips_raw_users, ex2.get("path", ""))
                    if val_rips:
                        ex2["valor_rips"] = val_rips
                    ex2["correccion_sugerida"] = _suggest_fix_for_cuv_example(
                        code=code,
                        obs=ex2.get("obs", ""),
                    )
                    ejemplos.append(ex2)
                base_info = (_get_cuv_catalog() or {}).get(code, {})
                if isinstance(base_info, str):
                    base_info = {"explicacion": base_info}
                titulo = _fix_mojibake(base_info.get("titulo", "") or "") or {
                    "FED": "Factura electrónica",
                    "RVC": "Validación por campo",
                    "RVG": "Validación general"
                }.get(code[:3], "Código")
                mensaje_oficial = _fix_mojibake(base_info.get("mensaje") or base_info.get("explicacion") or "")
                regla = _fix_mojibake(base_info.get("regla", "") or "")
                ai_txt = mensaje_oficial or "Revisa la regla en el origen (XML/RIPS)."
                cuv_codes.append({
                "code": code, "count": count, "title": titulo,
                "explain": (_fix_mojibake(base_info.get("explicacion") or "") or mensaje_oficial or "(sin explicación)"),
                "rule": regla, "ai": ai_txt, "examples": ejemplos,})

        # -------- Tipo de factura --------
        # Base: si NO hay archivos rips/cuv -> PARTICULAR; si hay -> CAPITA si >1 usuario, si no -> EVENTO
        if (not rips_file) and (not cuv_file):
            fact_tipo = "PARTICULAR"; usuarios_cnt = 0
        else:
            fact_tipo = "CAPITA" if usuarios_cnt > 1 else "EVENTO"

        # Copagos (tipo 12) detectado desde RIPS JSON
        copago_cnt = sum(1 for t in tipos_usuario_all if str(t).zfill(2) == "12")
        copago_flag = copago_cnt > 0

        # --- PRIORIDAD ABSOLUTA POR NIT ---
        # Si el NIT del XML NO estÃ¡ en la lista de entidades (o no hay XML/NIT) => PARTICULAR
        if not allow_evento_if_entity:
            fact_tipo = "PARTICULAR"

        # --- PRIORIDAD COPAGOS (mantiene tu lÃ³gica actual) ---
        fact_tipo = "COPAGOS" if copago_flag else fact_tipo

        # Las facturas particulares no requieren RIPS ni CUV.
        if (fact_tipo or '').upper() == 'PARTICULAR':
            rips_txt = 'No aplica (particular)'
            cuv_txt  = 'No aplica (particular)'
            cuv_codes = []

            medicos_det = []
            medicos_doc = []
            usuarios_cnt = 0






    

        return {
            "EPS": eps, "FACTURA": factura, "FECHA": fecha,
            "XML": xml_txt, "RIPS": rips_txt, "CUV": cuv_txt, "CUV_CODES": cuv_codes,
            "FACT_TIPO": fact_tipo, "USUARIOS_CNT": usuarios_cnt,
            "COPAGO_FLAG": copago_flag, "COPAGO_CNT": copago_cnt,
            "MEDICOS_DET": medicos_det, "RIPS_USERS": rips_users,
        }

    _progress_update(key_for_progress, 55, 'Leyendo archivos')
    with ThreadPoolExecutor(max_workers=workers) as ex:
        ordered_invoices = sorted(facturas)
        rows_all = [None] * len(ordered_invoices)
        pending = {ex.submit(_build_row, invoice): index for index, invoice in enumerate(ordered_invoices)}
        for completed, future in enumerate(as_completed(pending), 1):
            rows_all[pending[future]] = future.result()
            if completed % max(1, len(pending) // 100) == 0 or completed == len(pending):
                _progress_update(key_for_progress, 55 + 15 * completed // len(pending),
                                 f"Leyendo archivos ({completed} de {len(pending)} facturas)")
    start, end = (page - 1) * per_page, (page - 1) * per_page + per_page
    rows = rows_all[start:end]

    _progress_update(key_for_progress, 85, 'Preparando tablas')
    html = render_template(
        "informe_facturas.html",
        rows=rows, base=base, months_text=months_text, municipio_catalog=_load_municipio_catalog(),
        rows_json=[{k: r[k] for k in ("FACTURA", "FACT_TIPO", "CUV_CODES", "MEDICOS_DET", "RIPS_USERS")} for r in rows],
    )

    if run and months_text:
        key = _make_cache_key(
            schema="2026-11-20-listado-v3",
            base=base, months=months_text,
            page=page, per_page=per_page, workers=workers, usuario=str(session.get("usuario", "")),
            medicos_stamp=medicos_stamp, session_scope=csrf_cache_scope,
        )
        etag = _build_etag(html)
        cache_time = time.time()
        store_report_cache(
            key,
            html,
            etag,
            str(session.get("usuario") or ""),
            now=cache_time,
        )

        _progress_update(key_for_progress, 95, 'Cacheando')
        resp = make_response(html, 200)
        resp.headers["Content-Type"] = "text/html; charset=utf-8"
        resp.headers["ETag"] = f'"{etag}"'
        resp.headers["Last-Modified"] = time.strftime("%a, %d %b %Y %H:%M:%S GMT", time.gmtime(cache_time))
        resp.headers["Cache-Control"] = "no-store"
        return resp

    return html
