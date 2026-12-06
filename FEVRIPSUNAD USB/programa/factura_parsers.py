# -*- coding: utf-8 -*-
import re, json
import os
from fnmatch import fnmatch
from pathlib import Path
from typing import Dict, Any, List, Optional, Tuple
from collections import Counter
from factura_catalogs import (
    load_tipo_usuario_db,
    load_grupo_servicio_db,
    load_cups_db,
    load_finalidades_db,
    load_causa_externa_db,
    load_cie10_db,
)

# ===================== Utilidades bÃ¡sicas =====================

def read_text_safe(p: Path) -> Optional[str]:
    try:
        return p.read_text(encoding="utf-8", errors="ignore")
    except Exception:
        return None

def find_invoice_cdata(xml_text: str) -> Optional[str]:
    if not xml_text:
        return None
    blocks = re.findall(r"<!\[CDATA\[(.*?)\]\]>", xml_text, flags=re.DOTALL | re.IGNORECASE)
    for b in blocks:
        if "<Invoice" in b:
            return b
    return None

# --------------------- util: bÃºsqueda profunda ---------------------

def _deep_find_first_str(obj: Any, pred) -> str:
    """
    Recorre dict/list y devuelve el primer valor string cuyo nombre de clave
    cumpla pred(key). Si el valor tambiÃ©n es dict/list, sigue recorriendo.
    """
    if isinstance(obj, dict):
        for k, v in obj.items():
            if isinstance(v, str) and v.strip() and pred(str(k)):
                return v.strip()
        for _, v in obj.items():
            if isinstance(v, (dict, list)):
                res = _deep_find_first_str(v, pred)
                if res:
                    return res
    elif isinstance(obj, list):
        for it in obj:
            res = _deep_find_first_str(it, pred)
            if res:
                return res
    return ""

def _k(s: str) -> str:
    return re.sub(r"[_\s]", "", s.lower())


def _to_float_amount(val: Any, default: float = 0.0) -> float:
    if val is None:
        return default
    if isinstance(val, (int, float)):
        return float(val)
    s = str(val).strip().replace(" ", "").replace("\u00A0", "")
    if not s:
        return default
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
        return default


def is_particular_by_user_type(usuarios):
    """
    True si la factura debe tratarse como PARTICULAR porque al menos
    un usuario tiene tipo 05 (No afiliado).
    Acepta variantes de clave y formatos '5' / '05' / 'NO AFILIADO'.
    """
    for u in (usuarios or []):
        tu = (u.get('tipoUsuario') or
              u.get('tipo_usuario') or
              u.get('TipoUsuario') or
              u.get('tipo') or
              u.get('Tipo') or '')
        s = str(tu).strip().upper()
        dig = re.sub(r'\D', '', s)
        if dig in ('5', '05') or s == 'NO AFILIADO':
            return True
    return False

# ===================== XML de la factura =====================

def parse_xml_invoice(xml_path: Path) -> Dict[str, Any]:
    data = {
        "NumeroFactura": None, "FechaEmision": None, "ValorTotal": None,
        "EPS_Nombre": None, "EPS_NIT": None, "Paciente": None,
        "NumeroContrato": None
    }
    xml_text = read_text_safe(xml_path)
    if not xml_text:
        return data
    base = find_invoice_cdata(xml_text) or xml_text

    inv_block_match = re.search(r"<(?:\w+:)?Invoice\b.*?</(?:\w+:)?Invoice>", base, flags=re.DOTALL)
    invoice_scope = inv_block_match.group(0) if inv_block_match else base

    num = re.search(r"<cbc:ID>\s*([A-Z0-9-]+)\s*</cbc:ID>", invoice_scope)
    if not num:
        num = re.search(r"<cbc:ID>\s*([A-Z0-9-]+)\s*</cbc:ID>", base)

    fecha = re.search(r"<cbc:IssueDate>\s*([\d-]+)\s*</cbc:IssueDate>", base)
    total = re.search(
        r"<cac:LegalMonetaryTotal>.*?<cbc:PayableAmount[^>]*>([\d.,]+)</cbc:PayableAmount>",
        base, re.DOTALL
    )
    eps_name = re.search(
        r"<cac:AccountingCustomerParty>.*?<cac:PartyName>\s*<cbc:Name>(.*?)</cbc:Name>",
        base, re.DOTALL
    )
    eps_nit = re.search(
        r"<cac:AccountingCustomerParty>.*?<cac:PartyIdentification>.*?<cbc:ID[^>]*>([\d]+)</cbc:ID>",
        base, re.DOTALL
    )
    person = re.search(
        r"<cac:AccountingCustomerParty>.*?<cac:Person>.*?<cbc:ID[^>]*>(.*?)</cbc:ID>.*?<cbc:FirstName>(.*?)</cbc:FirstName>.*?<cbc:FamilyName>(.*?)</cbc:FamilyName>",
        base, re.DOTALL
    )

    # Soporta estructura tipo:
    # <Name>NUMERO_CONTRATO</Name><Value>CONTRATO-EJEMPLO</Value>
    # con o sin prefijo de namespace (cbc:, ext:, etc.).
    contrato = None
    for k, v in re.findall(
        r"<(?:\w+:)?Name>\s*([^<]+?)\s*</(?:\w+:)?Name>\s*<(?:\w+:)?Value>\s*([^<]+?)\s*</(?:\w+:)?Value>",
        base, re.DOTALL | re.IGNORECASE
    ):
        kk = re.sub(r"[^a-z0-9]+", "", str(k or "").lower())
        if kk in {"numerocontrato", "numcontrato", "numerodecontrato", "nrocontrato"}:
            vv = str(v or "").strip()
            if vv:
                contrato = vv
                break

    data["NumeroFactura"] = (num.group(1).strip()   if num   else None)
    data["FechaEmision"]  = (fecha.group(1).strip() if fecha else None)
    data["ValorTotal"]    = (total.group(1).strip() if total else None)
    data["EPS_Nombre"]    = (eps_name.group(1).strip() if eps_name else None)
    data["EPS_NIT"]       = (eps_nit.group(1).strip()  if eps_nit  else None)
    data["NumeroContrato"] = contrato

    if person:
        doc = person.group(1).strip()
        nombre = f"{person.group(2).strip()} {person.group(3).strip()}".strip()
        data["Paciente"] = f"{nombre} - {doc}"

    return data

# ===================== CatÃ¡logos =====================

def _map_tipo_usuario(code: Optional[str], mapping: Dict[str, str]) -> Optional[str]:
    if code is None: return None
    c = str(code).strip()
    return mapping.get(c) or mapping.get(c.zfill(2)) if c else None

def _map_grupo_servicio(code: Optional[str], mapping: Dict[str, str]) -> Optional[str]:
    if code is None: return None
    c = str(code).strip()
    return mapping.get(c) or mapping.get(c.zfill(2)) if c else None

def _map_finalidad(code: Optional[str], mapping: Dict[str, str]) -> Optional[str]:
    if code is None: return None
    c = str(code).strip()
    cz = c.zfill(2) if c.isdigit() else c
    d = mapping.get(cz)
    return f"{cz} ({d})" if d else None

def _map_causa_externa(code: Optional[str], mapping: Dict[str, str]) -> Optional[str]:
    if code is None: return None
    c = str(code).strip()
    cz = c.zfill(2) if c.isdigit() else c
    d = mapping.get(cz)
    return f"{cz} ({d})" if d else None


def _norm_catalog_label(raw: Any, mapping: Dict[str, str]) -> str:
    """
    Normaliza campos catalogados que a veces llegan sucios:
    ej: '04 (....)4 (OTRA)' o '02 (....)6 (...)'
    Regla: tomar el PRIMER cÃ³digo 1-2 dÃ­gitos y mapearlo una sola vez.
    """
    s = str(raw or "").strip()
    if not s:
        return ""
    m = re.search(r"\b(\d{1,2})\b", s)
    if m:
        code = m.group(1).zfill(2)
        desc = mapping.get(code, "")
        return f"{code} ({desc})" if desc else code
    return s

def _find_grupo_servicio_code(obj):
    if isinstance(obj, dict):
        for k, v in obj.items():
            if ("grupo" in _k(k)) and ("servicio" in _k(k)) and not isinstance(v, (dict, list)):
                return v
            got = _find_grupo_servicio_code(v)
            if got is not None:
                return got
    elif isinstance(obj, list):
        for it in obj:
            got = _find_grupo_servicio_code(it)
            if got is not None:
                return got
    return None

# ===================== CIE10 catÃ¡logo (fallback de nombre) =====================

def _norm_cie10(code: Optional[str]) -> str:
    return str(code).strip().upper().replace(".", "") if code else ""
# ===================== RIPS (JSON) =====================

def parse_rips_json(rips_path: Path, medicos_map: Optional[Dict[str, str]] = None) -> Dict[str, Any]:
    out: Dict[str, Any] = {"texto": "No disponible", "total": None, "medicos": [], "medicos_nombres": []}
    if not rips_path or not rips_path.exists():
        return out
    try:
        r = json.loads(read_text_safe(rips_path) or "{}")
    except Exception:
        return out

    # ==== NormalizaciÃ³n defensiva de RIPS ====
    # Puede venir como null, lista de usuarios o anidado bajo 'rips'/'datos'
    if r is None:
        r = {}
    elif isinstance(r, list):
        r = {"usuarios": r}
    elif not isinstance(r, dict):
        r = {}

    # Desanidar si viene como {"rips": {...}} o {"datos": {...}}
    for k in ("rips", "datos", "contenido", "archivoRips"):
        v = r.get(k) if isinstance(r, dict) else None
        if isinstance(v, dict):
            r = v
            break

    usuarios = (r.get("usuarios") or r.get("Usuarios") or r.get("USUARIOS") or [])
    if not usuarios:
        return out

    
    # ===== REGLA: si hay algÃºn usuario tipo 05 => PARTICULAR =====
    try:
        out["force_particular"] = is_particular_by_user_type(usuarios)
        if out["force_particular"]:
            out["fact_tipo"] = "PARTICULAR"
    except Exception:
        out["force_particular"] = False
# CatÃ¡logos
    tipo_idx   = load_tipo_usuario_db()
    grupo_idx  = load_grupo_servicio_db()
    fin_idx    = load_finalidades_db()
    causa_idx  = load_causa_externa_db()
    cie_idx    = load_cie10_db()
    cups_idx   = load_cups_db()

    sb: List[str] = []
    sb.append("Paciente(s):")

    total = 0.0
    cnt_cons, cnt_proc, cnt_meds, cnt_otros = 0, 0, 0, 0
    medicos_set: set = set()
    medicos_nombres_set: set = set()
    usuarios_cnt = len(usuarios)

    finalidades_codes: List[str] = []
    dx_principales: List[str] = []
    usuarios_slim: List[Dict[str, Any]] = []

    def _match_nombre(num_doc: Optional[str]) -> Optional[str]:
        if not medicos_map or not num_doc:
            return None
        key = re.sub(r"\D", "", str(num_doc))
        if not key:
            return None
        return medicos_map.get(key) or medicos_map.get(key.lstrip("0") or "0")

    def _get_medico(item: Dict[str, Any]) -> Tuple[str, Optional[str]]:
        tipo = item.get("tipoDocumentoIdentificacion") or item.get("tipoDocIdentificacion")
        num  = item.get("numDocumentoIdentificacion") or item.get("numeroDocumentoIdentificacion")
        id_txt = f"{tipo} {num}".strip() if (tipo and num) else ""
        nombre = _match_nombre(num)
        if id_txt:
            medicos_set.add(id_txt)
        if nombre:
            medicos_nombres_set.add(nombre)
        return id_txt, nombre

    def _med_label(id_txt: str, nombre: Optional[str]) -> str:
        return (nombre or id_txt or "").strip()

    def _fmt_gs_from_item(item: Dict[str, Any]) -> str:
        gs = (
            item.get("grupoServicios") or item.get("codGrupoServicios") or
            item.get("grupoServicio")  or item.get("codGrupoServicio") or
            item.get("modalidadGrupoServicioTecSal")
        )
        if not gs:
            gs = _find_grupo_servicio_code(item)
        if not gs:
            return "â€”"
        desc = _map_grupo_servicio(gs, grupo_idx)
        gs_s = str(gs).zfill(2) if str(gs).isdigit() else str(gs)
        return f"{gs_s} ({desc})" if desc else gs_s

    # === Recorrer usuarios ===
    for idx, u in enumerate(usuarios, start=1):
        if idx > 1:
            sb.append("")
        sb.append(f"Paciente {idx}:")
        sb.append(f"- Doc: {u.get('tipoDocumentoIdentificacion','')} {u.get('numDocumentoIdentificacion','')}")
        sb.append(f"- Sexo: {u.get('codSexo','')}  | Nacimiento: {u.get('fechaNacimiento','')}")
        _tu = u.get("tipoUsuario")
        _tu_desc = _map_tipo_usuario(_tu, tipo_idx)
        if _tu:
            sb.append(f"- Tipo de Usuario: {str(_tu).zfill(2) if str(_tu).isdigit() else _tu}{f' ({_tu_desc})' if _tu_desc else ''}")

        _gs_user = (
            u.get("codGrupoServicios") or u.get("grupoServicios") or u.get("grupoServicio")
            or u.get("codGrupoServicio") or u.get("grupoServiciosPaciente")
            or u.get("codGrupoServiciosPaciente") or u.get("grupoServicioAtencion")
        ) or _find_grupo_servicio_code(u)
        if _gs_user:
            _gs_user_desc = _map_grupo_servicio(_gs_user, grupo_idx)
            sb.append(f"- Grupo de Servicio: {str(_gs_user).zfill(2) if str(_gs_user).isdigit() else _gs_user}{f' ({_gs_user_desc})' if _gs_user_desc else ''}")

        sb.append(f"- Municipio: {u.get('codMunicipioResidencia','')}  | Zona: {u.get('codZonaTerritorialResidencia','')}")
        sb.append("")

        servicios = u.get("servicios") or {}
        u_meds_det: List[Dict[str, Any]] = []
        u_doc = f"{u.get('tipoDocumentoIdentificacion','')} {u.get('numDocumentoIdentificacion','')}".strip()
        u_slim_base = {
            "doc": u_doc,
            "sexo": (u.get("codSexo","") or "").strip(),
            "fechaNacimiento": (u.get("fechaNacimiento","") or "").strip(),
            "tipoUsuario": (str(_tu) if _tu is not None else "").strip(),
            "grupoServicio": (str(_gs_user) if _gs_user is not None else "").strip(),
            "esNoAfiliado05": out.get("force_particular", False),
        }

        # ---------------- Consultas ----------------
        cons = servicios.get("consultas") or []
        if cons:
            sb.append("Consultas:")
            cnt_cons += len(cons)
            for c in cons:
                vr = _to_float_amount(c.get("vrServicio", 0) or 0)
                total += vr
                id_txt, nombre = _get_medico(c)
                gs_txt = _fmt_gs_from_item(c)

                # CUPS: cÃ³digo + nombre
                cups_code = (c.get("codConsulta") or c.get("codTecnologiaSalud") or
                             c.get("codCups") or c.get("codigoCups") or c.get("cups") or "")
                cups_name = ""
                for key in [
                    "nomConsulta","nombreConsulta","nomTecnologiaSalud","descripcionConsulta",
                    "nomServicio","descripcionTecnologiaSalud","nombreTecnologiaSalud",
                    "descripcionServicio","descripcionConsultaExterna"
                ]:
                    if c.get(key):
                        cups_name = str(c.get(key)).strip(); break
                if not cups_name:
                    cups_name = _deep_find_first_str(
                        c,
                        lambda key: (("nom" in _k(key)) or ("desc" in _k(key)))
                        and any(x in _k(key) for x in ["consulta","servicio","tecnologia","proced"])
                    )
                if not cups_name and cups_code:
                    cups_name = cups_idx.get(str(cups_code).strip(), "")
                cups_txt = f"{cups_code}" + (f" ({cups_name})" if cups_name else "")

                # Finalidad
                fin_code = c.get("finalidadTecnologiaSalud", "")
                fin_lbl = _norm_catalog_label(fin_code, fin_idx)
                if str(fin_code).strip():
                    m_fin = re.search(r"\b(\d{1,2})\b", str(fin_code))
                    if m_fin:
                        finalidades_codes.append(m_fin.group(1).zfill(2))

                # Causa
                cx_code = (
                    c.get("causaMotivoAtencion") or c.get("causaExterna") or c.get("codCausaExterna") or
                    c.get("causaMotivo") or c.get("causa_atencion") or c.get("causa")
                )
                cx_lbl  = _norm_catalog_label(cx_code, causa_idx)

                # Dx
                dx_code_raw = c.get("codDiagnosticoPrincipal","") or c.get("diagnosticoPrincipal","") or ""
                dx_name = ""
                for k in ["nomDiagnosticoPrincipal","nombreDiagnosticoPrincipal","diagnosticoPrincipalNombre","descDiagnosticoPrincipal"]:
                    if c.get(k):
                        dx_name = str(c.get(k)).strip(); break
                if not dx_name:
                    dx_name = _deep_find_first_str(c, lambda key: ("diagnost" in _k(key)) and ("principal" in _k(key)) and ("nom" in _k(key) or "desc" in _k(key)))
                dx_code_norm = _norm_cie10(dx_code_raw)
                if not dx_name and dx_code_norm:
                    dx_name = cie_idx.get(dx_code_norm, "")
                if dx_code_norm:
                    dx_principales.append(dx_code_norm)
                dx_txt = f"{dx_code_raw}" + (f" ({dx_name})" if dx_name else "")
                med_txt = _med_label(id_txt, nombre)

                sb.append(f"â€¢ {cups_txt} | Fecha: {c.get('fechaInicioAtencion','')} | Dx: {dx_txt} | GS: {gs_txt} | Finalidad: {fin_lbl} | Causa: {cx_lbl} | Med: {med_txt} | $ {vr}")
            sb.append("")

        # ---------------- Urgencias ----------------
        urg = servicios.get("urgencias") or []
        if urg:
            sb.append("Urgencias:")
            for u1 in urg:
                vr = _to_float_amount(u1.get("vrServicio", 0) or 0); total += vr
                id_txt, nombre = _get_medico(u1)
                gs_txt = _fmt_gs_from_item(u1)
                cx_code = (u1.get("causaMotivoAtencion") or u1.get("causaExterna") or u1.get("codCausaExterna") or
                           u1.get("causaMotivo") or u1.get("causa_atencion") or u1.get("causa"))
                cx_lbl  = _norm_catalog_label(cx_code, causa_idx)
                dx_raw  = u1.get("codDiagnosticoPrincipal","") or u1.get("diagnosticoPrincipal","") or ""
                dx_name = _deep_find_first_str(u1, lambda key: ("diagnost" in _k(key)) and ("principal" in _k(key)) and ("nom" in _k(key) or "desc" in _k(key))) \
                          or u1.get("nomDiagnosticoPrincipal","") or ""
                dx_norm = _norm_cie10(dx_raw)
                dx_name = dx_name or cie_idx.get(dx_norm, "")
                if dx_norm:
                    dx_principales.append(dx_norm)
                dx_txt  = f"{dx_raw}" + (f" ({dx_name})" if dx_name else "")
                fi = u1.get("fechaInicioAtencion","")
                med_txt = _med_label(id_txt, nombre)
                sb.append(f"â€¢ Fecha: {fi} | Dx: {dx_txt} | GS: {gs_txt} | Causa: {cx_lbl} | Med: {med_txt}{f' | $ {vr}' if vr else ''}")
            sb.append("")

        # ---------------- HospitalizaciÃ³n ----------------
        hosp = servicios.get("hospitalizacion") or []
        if hosp:
            sb.append("HospitalizaciÃ³n:")
            for h1 in hosp:
                vr = _to_float_amount(h1.get("vrServicio", 0) or 0); total += vr
                id_txt, nombre = _get_medico(h1)
                gs_txt = _fmt_gs_from_item(h1)
                cx_code = (h1.get("causaMotivoAtencion") or h1.get("causaExterna") or h1.get("codCausaExterna") or
                           h1.get("causaMotivo") or h1.get("causa_atencion") or h1.get("causa"))
                cx_lbl  = _norm_catalog_label(cx_code, causa_idx)
                dx_raw  = h1.get("codDiagnosticoPrincipal","") or h1.get("diagnosticoPrincipal","") or ""
                dx_name = _deep_find_first_str(h1, lambda key: ("diagnost" in _k(key)) and ("principal" in _k(key)) and ("nom" in _k(key) or "desc" in _k(key)))
                dx_norm = _norm_cie10(dx_raw)
                dx_name = dx_name or cie_idx.get(dx_norm, "")
                if dx_norm:
                    dx_principales.append(dx_norm)
                dx_txt  = f"{dx_raw}" + (f" ({dx_name})" if dx_name else "")
                fi = h1.get("fechaInicioAtencion","") or h1.get("fechaIngreso","")
                ff = h1.get("fechaFinAtencion","")    or h1.get("fechaEgreso","")
                fecha_txt = f"{fi}" + (f" â†’ {ff}" if ff else "")
                med_txt = _med_label(id_txt, nombre)
                sb.append(f"â€¢ Fecha: {fecha_txt} | Dx: {dx_txt} | GS: {gs_txt} | Causa: {cx_lbl} | Med: {med_txt}{f' | $ {vr}' if vr else ''}")
            sb.append("")

        # ---------------- Procedimientos ----------------
        procs = servicios.get("procedimientos") or []
        if procs:
            sb.append("Procedimientos:")
            cnt_proc += len(procs)
            for p in procs:
                vr = _to_float_amount(p.get("vrServicio", 0) or 0); total += vr
                id_txt, nombre = _get_medico(p)
                gs_txt = _fmt_gs_from_item(p)

                cups_code = p.get("codProcedimiento","") or p.get("codTecnologiaSalud","")
                cups_name = (p.get("nomProcedimiento") or p.get("nombreProcedimiento") or
                             p.get("nomTecnologiaSalud") or p.get("descripcionProcedimiento") or
                             p.get("descripcionTecnologiaSalud") or p.get("nombreTecnologiaSalud") or
                             p.get("descripcionServicio") or "")
                if not cups_name:
                    cups_name = _deep_find_first_str(
                        p,
                        lambda key: (("nom" in _k(key)) or ("desc" in _k(key)))
                        and any(x in _k(key) for x in ["proced","tecnologia","servicio"])
                    )
                
                if not cups_name and cups_code:
                    cups_name = cups_idx.get(str(cups_code).strip(), "")
                cups_txt = f"{cups_code}" + (f" ({cups_name})" if cups_name else "")

                fin_code = p.get("finalidadTecnologiaSalud","")
                fin_lbl = _norm_catalog_label(fin_code, fin_idx)
                if str(fin_code).strip():
                    m_fin = re.search(r"\b(\d{1,2})\b", str(fin_code))
                    if m_fin:
                        finalidades_codes.append(m_fin.group(1).zfill(2))

                cx_code = (p.get("causaMotivoAtencion") or p.get("causaExterna") or p.get("codCausaExterna") or
                           p.get("causaMotivo") or p.get("causa_atencion") or p.get("causa"))
                cx_lbl  = _norm_catalog_label(cx_code, causa_idx)
                extra_cx = f" | Causa: {cx_lbl}" if cx_code else ""

                dx_raw  = p.get("codDiagnosticoPrincipal","") or p.get("diagnosticoPrincipal","") or ""
                dx_name = (p.get("nomDiagnosticoPrincipal") or p.get("descDiagnosticoPrincipal") or "")
                if not dx_name:
                    dx_name = _deep_find_first_str(p, lambda key: ("diagnost" in _k(key)) and ("principal" in _k(key)) and ("nom" in _k(key) or "desc" in _k(key)))
                dx_norm = _norm_cie10(dx_raw)
                dx_name = dx_name or cie_idx.get(dx_norm, "")
                if dx_norm:
                    dx_principales.append(dx_norm)
                dx_txt  = f"{dx_raw}" + (f" ({dx_name})" if dx_name else "")
                med_txt = _med_label(id_txt, nombre)

                sb.append(f"â€¢ {cups_txt} | Fecha: {p.get('fechaInicioAtencion','')} | Dx: {dx_txt} | GS: {gs_txt} | Finalidad: {fin_lbl}{extra_cx} | Med: {med_txt} | $ {vr}")
            sb.append("")

        # ---------------- Medicamentos ----------------
        meds = servicios.get("medicamentos") or []
        if meds:
            sb.append("Medicamentos:")
            cnt_meds += len(meds)
            for m in meds:
                vr = _to_float_amount(m.get("vrServicio", 0) or 0); total += vr
                id_txt, nombre = _get_medico(m)
                fecha_med = (m.get("fechaDispensAdmon") or m.get("fechaSuministro") or m.get("fechaServicio") or m.get("fechaAtencion") or "")
                med_txt = _med_label(id_txt, nombre)
                sb.append(f"â€¢ {m.get('nomTecnologiaSalud','')} | CodTec: {m.get('codTecnologiaSalud','')} | Fec: {fecha_med} | Med: {med_txt} | $ {vr}")
                u_meds_det.append({
                    "codTec": m.get("codTecnologiaSalud","") or "",
                    "descripcion": m.get("nomTecnologiaSalud","") or "",
                    "valor": vr, "fecha": (fecha_med or "").strip()
                })
            sb.append("")

        # ---------------- Otros servicios / insumos ----------------
        otros = servicios.get("otrosServicios") or []
        cnt_otros += len(otros)
        if otros:
            sb.append("Otros servicios/insumos:")
            for o in otros:
                vr = _to_float_amount(o.get("vrServicio", 0) or 0); total += vr
                id_txt, nombre = _get_medico(o)
                med_txt = _med_label(id_txt, nombre)
                sb.append(f"â€¢ {o.get('nomTecnologiaSalud','')} | Cod: {o.get('codTecnologiaSalud','')} | Cant: {o.get('cantidadOS','')} | Med: {med_txt} | $ {vr}")
            sb.append("")

        u_rec = dict(u_slim_base)
        u_rec["medicamentos"] = u_meds_det
        u_rec["flags"] = {"C": bool(cons), "P": bool(procs), "M": bool(meds), "O": bool(otros)}
        usuarios_slim.append(u_rec)

    if medicos_nombres_set:
        sb.insert(1, "Profesional(es): " + ", ".join(sorted(medicos_nombres_set)))
        sb.insert(2, "")
    elif medicos_set:
        sb.insert(1, "Profesional(es): " + ", ".join(sorted(medicos_set)))
        sb.insert(2, "")

    sb.append(f"Total RIPS: $ {int(total) if float(total).is_integer() else total}")
    out["texto"] = "\n".join(sb)
    out["total"] = total
    out["medicos"] = sorted(medicos_set)
    out["medicos_nombres"] = sorted(medicos_nombres_set)
    out["cnt_consultas"] = cnt_cons
    out["cnt_procedimientos"] = cnt_proc
    out["cnt_medicamentos"] = cnt_meds
    out["cnt_otros"] = cnt_otros
    out["usuarios_cnt"] = usuarios_cnt
    out["finalidades"] = [str(x).zfill(2) if str(x).isdigit() else str(x) for x in finalidades_codes if str(x).strip()]
    out["dx_principales"] = [d for d in dx_principales if d]
    out["usuarios_slim"] = usuarios_slim
    # Usuarios crudos para resolver PathFuente de CUV en backend.
    out["usuarios"] = usuarios
    return out

# ===================== CUV (JSON) =====================

def parse_cuv_json(cuv_path: Path) -> Dict[str, Any]:
    out: Dict[str, Any] = {"texto": "No disponible", "num_notifs": None, "codes": []}
    if not cuv_path or not cuv_path.exists():
        return out
    try:
        c = json.loads(read_text_safe(cuv_path) or "{}")
    except Exception:
        return out

    sb: List[str] = []
    sb.append(f"NumFactura: {c.get('NumFactura','')}")
    sb.append(f"ResultState: {c.get('ResultState','')}")
    cuv = c.get("CodigoUnicoValidacion","")
    sb.append(f"CUV: {cuv if cuv else ''}")
    sb.append(f"Fecha radicaciÃ³n: {c.get('FechaRadicacion','')}")
    sb.append("")

    notifs = c.get("ResultadosValidacion") or []
    out["num_notifs"] = len(notifs)

    grouped: Dict[str, Dict[str, Any]] = {}
    for n in notifs:
        code = (n.get("Codigo") or "").strip()
        fuente = n.get("Fuente","")
        path = n.get("PathFuente","")
        obs = n.get("Observaciones","")
        desc = (n.get("Descripcion","") or "").strip()
        rule = (n.get("Regla","") or "").strip()
        explain = (n.get("Explicacion","") or "").strip()
        if code not in grouped:
            # TÃ­tulo amigable para mostrar en UI: prioriza la descripciÃ³n de la notificaciÃ³n
            title = (desc or rule or explain or fuente or "NotificaciÃ³n").strip()
            grouped[code] = {
                "code": code, "title": title,
                "rule": rule, "explain": explain, "examples": [], "count": 0
            }
        # Si el tÃ­tulo quedÃ³ genÃ©rico pero ahora tenemos descripciÃ³n, la usamos
        if code in grouped and (not grouped[code].get('title') or grouped[code]['title'] in ('NotificaciÃ³n', fuente)) and desc:
            grouped[code]['title'] = desc.strip()
        grouped[code]["examples"].append({"fuente": fuente, "path": path, "obs": obs, "descripcion": desc})
        grouped[code]["count"] += 1

    if not notifs:
        sb.append("Sin notificaciones.")
    else:
        sb.append("Notificaciones:")
        por_fuente: Dict[str, List[Dict[str, str]]] = {}
        for n in notifs:
            por_fuente.setdefault(n.get("Fuente","(Sin fuente)"), []).append(n)
        for fuente, lst in por_fuente.items():
            sb.append(f"- {fuente}:")
            for n in lst:
                cod = n.get("Codigo",""); des = (n.get("Descripcion","") or "").strip()
                obs2 = n.get("Observaciones",""); path2 = n.get("PathFuente","")
                detalle = f"[{cod}] {des}"
                if obs2:  detalle += f" | Obs: {obs2}"
                if path2: detalle += f" | Campo: {path2}"
                sb.append(f"  â€¢ {detalle}")

    out["texto"] = "\n".join(sb)
    out["codes"] = sorted(grouped.values(), key=lambda x: x["code"])
    return out

# ===================== Descubrimiento de archivos =====================

def find_invoice_files(base_month_dir: Path, factura: str):
    factura_dir = base_month_dir / "FACTURAS_SALUD" / factura
    try:
        with os.scandir(factura_dir) as entries:
            xml_file = next((Path(entry.path) for entry in entries if fnmatch(entry.name, "ad*.xml")), None)
    except (FileNotFoundError, NotADirectoryError):
        return None, None, None
    rips_dir = factura_dir / "RIPS"
    rips_file = cuv_file = None
    try:
        # Una enumeración conserva los metadatos recibidos de Windows/SMB:
        # evita tres glob y una consulta remota stat por cada candidato.
        with os.scandir(rips_dir) as entries:
            candidates = list(entries)
        cand_rips = [entry for entry in candidates if fnmatch(entry.name, f"Rips*{factura}*.json")]
        if not cand_rips:
            cand_rips = [entry for entry in candidates if fnmatch(entry.name, "Rips_*.json")]
        cand_cuv = [entry for entry in candidates if fnmatch(entry.name, "ResultadosDoker_*.json")]
        if cand_rips:
            rips_file = Path(max(cand_rips, key=lambda entry: entry.stat().st_mtime).path)
        if cand_cuv:
            cuv_file = Path(max(cand_cuv, key=lambda entry: entry.stat().st_mtime).path)
    except (FileNotFoundError, NotADirectoryError):
        pass
    return xml_file, rips_file, cuv_file

def discover_facturas(base_dir: Path, months: List[str]) -> List[str]:
    facturas: List[str] = []
    for m in months:
        base_month = base_dir / m / "FACTURAS_SALUD"
        try:
            with os.scandir(base_month) as entries:
                for entry in entries:
                    if re.match(r"^[A-Z]{3,}\d+$", entry.name) and entry.is_dir():
                        facturas.append(entry.name)
        except (FileNotFoundError, NotADirectoryError):
            continue
    return sorted(set(facturas))

# ===================== Top 10 CIE-10 desde RIPS (JSON) =====================

def _is_egreso_key(key: str) -> bool:
    kl = _k(key)
    return ("egreso" in kl) or re.search(r"principal[e]$", kl) is not None

def _find_dx_principal_strict(item: Dict[str, Any]) -> str:
    allowed_exact = ("codDiagnosticoPrincipal","diagnosticoPrincipal","dxPrincipal","codigoDiagnosticoPrincipal","cod_diagnostico_principal")
    for k in allowed_exact:
        if k in item and isinstance(item[k], str) and not _is_egreso_key(k):
            n = _norm_cie10(item[k])
            if re.match(r"^[A-Z]\d{2}[A-Z0-9]{0,2}$", n):
                return n
    for k, v in item.items():
        if not isinstance(v, str): 
            continue
        if ("diagnostico" in _k(k)) and ("principal" in _k(k)) and not _is_egreso_key(k):
            n = _norm_cie10(v)
            if re.match(r"^[A-Z]\d{2}[A-Z0-9]{0,2}$", n):
                return n
    return ""

def _iter_list(obj) -> List[Dict[str, Any]]:
    return obj if isinstance(obj, list) else []

def compute_top10_cie10_from_rips_dict(rips_json: Dict[str, Any],
                                       cie10_path: Optional[Path] = None,
                                       limite: int = 10) -> List[Dict[str, Any]]:
    posibles_roots: List[Dict[str, Any]] = [rips_json]
    for k in ("rips", "datos", "contenido", "archivoRips"):
        v = rips_json.get(k)
        if isinstance(v, dict):
            posibles_roots.append(v)

    counter: Counter = Counter()
    servicios_keys_permitidas = ["consultas", "procedimientos", "urgencias", "hospitalizacion", "recienNacidos"]

    for root in posibles_roots:
        if not isinstance(root, dict):
            continue
        usuarios = _iter_list(root.get("usuarios"))
        for u in usuarios:
            servicios = u.get("servicios") or {}
            for sk in servicios_keys_permitidas:
                for item in _iter_list(servicios.get(sk)):
                    code = _find_dx_principal_strict(item)
                    if code:
                        counter[code] += 1

    cie_map = load_cie10_db(cie10_path)
    top = counter.most_common(limite)
    out: List[Dict[str, Any]] = []
    for code, veces in top:
        nombre = cie_map.get(code, "(sin nombre)")
        out.append({"codigo": code, "nombre": nombre, "veces": veces, "etiqueta": f"{code} - {nombre}"})
    return out

def compute_top10_cie10_from_file(rips_path: Path,
                                  cie10_path: Optional[Path] = None,
                                  limite: int = 10) -> List[Dict[str, Any]]:
    try:
        data = json.loads(read_text_safe(rips_path) or "{}")
    except Exception:
        data = {}
    return compute_top10_cie10_from_rips_dict(data, cie10_path=cie10_path, limite=limite)

# ======================================================================
# ===================== DEMOGRAFÃA (EDAD / GÃ‰NERO) ======================
# ======================================================================

from datetime import date, datetime

def _parse_date_any(s: Optional[str]) -> Optional[date]:
    if not s: 
        return None
    s = s.strip()
    try:
        if re.match(r"^\d{4}-\d{2}-\d{2}$", s):
            return datetime.strptime(s, "%Y-%m-%d").date()
        if re.match(r"^\d{4}/\d{2}/\d{2}$", s):
            return datetime.strptime(s, "%Y/%m/%d").date()
        if re.match(r"^\d{2}-\d{2}-\d{4}$", s):
            return datetime.strptime(s, "%d-%m-%Y").date()
        if re.match(r"^\d{2}/\d{2}/\d{4}$", s):
            return datetime.strptime(s, "%d/%m/%Y").date()
    except Exception:
        return None
    return None

def _age_in_years(dob: Optional[date], ref: Optional[date]) -> Optional[int]:
    if not dob: 
        return None
    ref = ref or date.today()
    yrs = ref.year - dob.year - ((ref.month, ref.day) < (dob.month, dob.day))
    return yrs

def _band_from_age_i(age: Optional[int]) -> Optional[int]:
    if age is None: return None
    if 0 <= age <= 5: return 0
    if 6 <= age <= 11: return 1
    if 12 <= age <= 17: return 2
    if 18 <= age <= 28: return 3
    if 29 <= age <= 59: return 4
    if 60 <= age <= 110: return 5
    return None

def _infer_tipo_from_usuarios_len(usuarios: List[Dict[str, Any]]) -> str:
    """HeurÃ­stica: 1 usuario => Evento; >1 => Capita."""
    try:
        n = len(usuarios or [])
        return "evento" if n == 1 else "capita"
    except Exception:
        return "capita"

def _flags_from_user(u: Dict[str, Any]) -> Dict[str, bool]:
    serv = u.get("servicios") or {}
    return {
        "c": bool(serv.get("consultas")),
        "p": bool(serv.get("procedimientos")),
        "m": bool(serv.get("medicamentos")),
        "o": bool(serv.get("otrosServicios")),
    }

def _flags_match_backend(flags: Dict[str,bool], sel: Dict[str,bool], mode: str) -> bool:
    if not any(sel.values()):  # nada marcado => todos
        return True
    if mode == "exact":
        return (flags["c"] == sel.get("c", False) and
                flags["p"] == sel.get("p", False) and
                flags["m"] == sel.get("m", False) and
                flags["o"] == sel.get("o", False))
    # any
    return ((not sel.get("c") or flags["c"]) and
            (not sel.get("p") or flags["p"]) and
            (not sel.get("m") or flags["m"]) and
            (not sel.get("o") or flags["o"]))

def _first_service_date(u: Dict[str,Any]) -> Optional[date]:
    """Busca una fecha de servicio razonable para usar como referencia de edad."""
    serv = u.get("servicios") or {}
    keys = ["consultas","procedimientos","urgencias","hospitalizacion","recienNacidos","otrosServicios","medicamentos"]
    date_fields = ["fechaInicioAtencion","fechaServicio","fechaAtencion","fechaDispensAdmon","fechaSuministro","fechaIngreso","fechaEgreso","fechaFinAtencion"]
    for k in keys:
        for it in (serv.get(k) or []):
            for df in date_fields:
                d = _parse_date_any(str(it.get(df,"")).strip())
                if d:
                    return d
    return None

def _iter_months(base_dir: Path) -> List[str]:
    """Lista nombres de carpetas de meses si no se pasan explÃ­citos."""
    out = []
    for d in sorted(base_dir.iterdir()):
        if d.is_dir():
            out.append(d.name)
    return out

def compute_age_gender_by_mode(base_dir: Path,
                               months: Optional[List[str]] = None,
                               modo: str = "Capita",
                               sel: Optional[Dict[str,bool]] = None,
                               match_mode: str = "any") -> Tuple[List[str], List[int], List[int]]:
    """
    Recorre TODAS las facturas de los meses indicados y suma por rangos de edad/sexo.
    - base_dir: carpeta raÃ­z que contiene subcarpetas de mes (p.ej. '2024-07', '2024-08', etc.)
    - months: lista de meses a incluir; si None, usa todas las carpetas del base_dir
    - modo: 'Capita' | 'Evento' | 'Ambas'
    - sel: {'c':bool,'p':bool,'m':bool,'o':bool}
    - match_mode: 'any' | 'exact'
    """
    labels = ['0â€“5','6â€“11','12â€“17','18â€“28','29â€“59','60â€“110']
    females = [0]*6
    males   = [0]*6

    base_dir = Path(base_dir)
    months = months or _iter_months(base_dir)
    modo_l = (modo or "Capita").strip().lower()
    sel = sel or {}
    match_mode = (match_mode or "any").lower()

    for m in months:
        base_month = base_dir / m
        fs_dir = base_month / "FACTURAS_SALUD"
        if not fs_dir.exists():
            continue
        for fac_dir in fs_dir.iterdir():
            if not fac_dir.is_dir():
                continue

            # RIPS de la factura
            rips_dir = fac_dir / "RIPS"
            rips_file = None
            if rips_dir.exists():
                cand_rips = list(rips_dir.glob("Rips_*.json")) or list(rips_dir.glob("Rips*{}.json".format(fac_dir.name)))
                if cand_rips:
                    rips_file = sorted(cand_rips, key=lambda x: x.stat().st_mtime, reverse=True)[0]
            if not rips_file:
                continue

            # Cargar RIPS
            try:
                rips_json = json.loads(read_text_safe(rips_file) or "{}")
            except Exception:
                continue

            usuarios = (rips_json.get("usuarios") or
                        rips_json.get("rips",{}).get("usuarios") or
                        rips_json.get("datos",{}).get("usuarios") or
                        [])
            if not isinstance(usuarios, list):
                continue

            # Inferir tipo (evento/capita)
            tipo = _infer_tipo_from_usuarios_len(usuarios)  # 'evento' o 'capita'
            if modo_l == "capita" and tipo != "capita":
                continue
            if modo_l == "evento" and tipo != "evento":
                continue
            # 'ambas' => no filtra

            # Sumar por usuarios
            for u in usuarios:
                flags = _flags_from_user(u)
                if not _flags_match_backend(flags, sel, match_mode):
                    continue

                sex = (u.get("codSexo","") or "").strip().upper()
                sex = "F" if sex.startswith("F") else ("M" if sex.startswith("M") else None)

                dob = _parse_date_any(u.get("fechaNacimiento","") or "")
                ref = _first_service_date(u) or date.today()
                age = _age_in_years(dob, ref)
                band = _band_from_age_i(age)
                if band is None or not sex:
                    continue

                if sex == "F": females[band] += 1
                elif sex == "M": males[band] += 1

    return labels, females, males
# ===================== /DEMOGRAFÃA =====================================

