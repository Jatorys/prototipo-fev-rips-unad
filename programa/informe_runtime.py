# -*- coding: utf-8 -*-
import hashlib
import json
import threading
import time
from pathlib import Path

from privacidad import load_privacy_settings


_PRIVACY_SETTINGS = load_privacy_settings(
    Path(__file__).resolve().parent / "config" / "privacidad.local.json"
)
REPORT_CACHE_TTL_SEC = _PRIVACY_SETTINGS.report_cache_seconds
PROGRESS_TTL_SEC = _PRIVACY_SETTINGS.progress_seconds
REPORT_CACHE_MAX_ENTRIES = 16
PROGRESS_MAX_ENTRIES = 256

# Estructura: key -> {"html": str, "etag": str, "last": float}
_REPORT_CACHE = {}
_REPORT_CACHE_LOCK = threading.RLock()

# Registro simple de progreso en memoria
_PROGRESS_REG = {}
_PROGRESS_REG_LOCK = threading.RLock()


def _remove_oldest_entries(registry, maximum, timestamp_key):
    overflow = len(registry) - maximum
    if overflow <= 0:
        return
    oldest = sorted(
        registry,
        key=lambda key: float(registry[key].get(timestamp_key) or 0.0),
    )[:overflow]
    for key in oldest:
        registry.pop(key, None)


def cleanup_runtime_state(now=None):
    current = float(time.time() if now is None else now)
    with _REPORT_CACHE_LOCK:
        stale_reports = [
            key
            for key, entry in _REPORT_CACHE.items()
            if float(entry.get("last") or 0.0)
            and current - float(entry.get("last") or 0.0) > REPORT_CACHE_TTL_SEC
        ]
        for key in stale_reports:
            _REPORT_CACHE.pop(key, None)
        _remove_oldest_entries(_REPORT_CACHE, REPORT_CACHE_MAX_ENTRIES, "last")

    with _PROGRESS_REG_LOCK:
        stale_progress = [
            key
            for key, entry in _PROGRESS_REG.items()
            if float(entry.get("ts") or 0.0)
            and current - float(entry.get("ts") or 0.0) > PROGRESS_TTL_SEC
        ]
        for key in stale_progress:
            _PROGRESS_REG.pop(key, None)
        _remove_oldest_entries(_PROGRESS_REG, PROGRESS_MAX_ENTRIES, "ts")


def get_report_cache(key, user=""):
    cleanup_runtime_state()
    normalized_user = str(user or "")
    with _REPORT_CACHE_LOCK:
        entry = _REPORT_CACHE.get(str(key or ""))
        if not entry:
            return None
        owner = str(entry.get("user") or "")
        if not normalized_user or owner != normalized_user:
            return None
        return entry


def store_report_cache(key, html, etag, user="", now=None):
    cleanup_runtime_state(now=now)
    timestamp = float(time.time() if now is None else now)
    with _REPORT_CACHE_LOCK:
        _REPORT_CACHE[str(key or "")] = {
            "html": str(html or ""),
            "etag": str(etag or ""),
            "last": timestamp,
            "user": str(user or ""),
        }
        _remove_oldest_entries(_REPORT_CACHE, REPORT_CACHE_MAX_ENTRIES, "last")


def get_progress_state(key, user=""):
    cleanup_runtime_state()
    normalized_user = str(user or "")
    with _PROGRESS_REG_LOCK:
        entry = _PROGRESS_REG.get(str(key or ""))
        if not entry:
            return None
        owner = str(entry.get("user") or "")
        if not normalized_user or owner != normalized_user:
            return None
        return dict(entry)


def clear_runtime_state_for_user(user):
    normalized_user = str(user or "").strip()
    if not normalized_user:
        return
    with _REPORT_CACHE_LOCK:
        for key in [
            key
            for key, entry in _REPORT_CACHE.items()
            if str(entry.get("user") or "") == normalized_user
        ]:
            _REPORT_CACHE.pop(key, None)
    with _PROGRESS_REG_LOCK:
        for key in [
            key
            for key, entry in _PROGRESS_REG.items()
            if str(entry.get("user") or "") == normalized_user
        ]:
            _PROGRESS_REG.pop(key, None)


def _progress_init(key, phase="Preparando", user=""):
    try:
        cleanup_runtime_state()
        with _PROGRESS_REG_LOCK:
            _PROGRESS_REG[key] = {
                "pct": 1,
                "phase": phase,
                "done": 0,
                "ts": time.time(),
                "user": str(user or ""),
            }
            _remove_oldest_entries(_PROGRESS_REG, PROGRESS_MAX_ENTRIES, "ts")
    except Exception:
        pass


def start_progress_once(key, user=""):
    """Reserva atómica: la misma consulta no genera trabajos duplicados."""
    cleanup_runtime_state()
    with _PROGRESS_REG_LOCK:
        previous = _PROGRESS_REG.get(key)
        if previous and previous.get("running") and not previous.get("done"):
            return False
        _progress_init(key, "Iniciando", user=user)
        _PROGRESS_REG[key]["running"] = True
        return True


def fail_progress(key):
    with _PROGRESS_REG_LOCK:
        entry = _PROGRESS_REG.setdefault(key, {})
        entry.update(pct=100, done=1, running=False, error=True,
                     phase="No fue posible completar el informe. Intenta nuevamente.",
                     ts=time.time())


def _progress_update(key, pct=None, phase=None):
    try:
        cleanup_runtime_state()
        with _PROGRESS_REG_LOCK:
            st = _PROGRESS_REG.setdefault(key, {"pct": 0, "phase": "", "done": 0})
            if pct is not None:
                st["pct"] = max(0, min(99, int(pct)))
            if phase:
                st["phase"] = str(phase)
            st["ts"] = time.time()
    except Exception:
        pass


def _progress_done(key):
    try:
        cleanup_runtime_state()
        with _PROGRESS_REG_LOCK:
            st = _PROGRESS_REG.setdefault(key, {})
            st.update({"pct": 100, "phase": "Completado", "done": 1, "running": False, "ts": time.time()})
    except Exception:
        pass


def _make_cache_key(**kwargs) -> str:
    payload = json.dumps(kwargs, sort_keys=True, ensure_ascii=False)
    return hashlib.md5(payload.encode("utf-8")).hexdigest()


def _build_etag(body: str) -> str:
    return hashlib.md5((body or "").encode("utf-8")).hexdigest()


def _fresh_enough(last_ts: float, if_modified_since: str) -> bool:
    try:
        from email.utils import parsedate_to_datetime
        ims_dt = parsedate_to_datetime(if_modified_since)
        ims_ts = ims_dt.timestamp()
        return (last_ts is not None) and (last_ts <= ims_ts + 1)
    except Exception:
        return False
