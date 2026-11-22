from __future__ import annotations

import json
import os
import secrets
from pathlib import Path
from typing import Any, Iterable



ROUTES_FILE_VERSION = 1


class PathValidationError(ValueError):
    """Raised when a requested filesystem path is outside the approved roots."""


def _absolute_normalized_path(path: Path) -> Path:
    expanded = os.path.expanduser(str(path))
    return Path(os.path.normpath(os.path.abspath(expanded)))


def _canonical_path(path: Path, *, allow_unavailable: bool = False) -> Path:
    absolute = _absolute_normalized_path(path)
    try:
        return absolute.resolve(strict=False)
    except OSError as exc:
        if allow_unavailable:
            return absolute
        raise PathValidationError(
            "No fue posible acceder a la ruta solicitada. "
            "Verifica la conexión de red y los permisos de Windows."
        ) from exc


def _path_is_within(candidate: Path, root: Path) -> bool:
    try:
        common = os.path.commonpath((str(candidate), str(root)))
    except (OSError, ValueError):
        return False
    return os.path.normcase(common) == os.path.normcase(str(root))


def normalize_allowed_roots(roots: Iterable[str | Path]) -> list[Path]:
    normalized: list[Path] = []
    seen: set[str] = set()
    for raw_root in roots:
        text = str(raw_root or "").strip().strip('"')
        if not text:
            continue
        # Las raíces autorizadas son configuración, no una comprobación de
        # disponibilidad. Una carpeta de red desconectada no debe impedir que
        # Prototipo FEV-RIPS arranque; el acceso real se valida cuando se solicita usarla.
        root = _canonical_path(Path(text), allow_unavailable=True)
        key = os.path.normcase(str(root))
        if key in seen:
            continue
        seen.add(key)
        normalized.append(root)
    return normalized


def resolve_allowed_directory(
    raw_path: str | Path,
    allowed_roots: Iterable[str | Path],
    *,
    must_exist: bool = True,
) -> Path:
    text = str(raw_path or "").strip().strip('"')
    if not text or "\x00" in text:
        raise PathValidationError("La ruta está vacía o no es válida.")
    candidate_input = Path(os.path.expanduser(text))
    if not candidate_input.is_absolute():
        raise PathValidationError("La ruta debe ser absoluta.")

    candidate = _canonical_path(candidate_input)
    roots = normalize_allowed_roots(allowed_roots)
    if not roots:
        raise PathValidationError("No hay carpetas autorizadas configuradas.")
    if not any(_path_is_within(candidate, root) for root in roots):
        raise PathValidationError(
            "La ruta solicitada está fuera de las carpetas autorizadas."
        )
    if candidate.exists() and not candidate.is_dir():
        raise PathValidationError(f"La ruta autorizada no es una carpeta: {candidate}")
    if must_exist and (not candidate.exists() or not candidate.is_dir()):
        raise PathValidationError(f"No existe la carpeta autorizada: {candidate}")
    return candidate


def _read_routes_file(path: Path) -> list[str]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return []
    except (OSError, json.JSONDecodeError) as exc:
        raise PathValidationError(
            f"No fue posible leer la configuración de rutas {path}: {exc}"
        ) from exc
    if not isinstance(data, dict) or data.get("version") != ROUTES_FILE_VERSION:
        raise PathValidationError(
            f"El archivo {path} no usa la versión {ROUTES_FILE_VERSION}."
        )
    roots = data.get("rutas_permitidas")
    if not isinstance(roots, list) or not all(isinstance(item, str) for item in roots):
        raise PathValidationError(
            f"El archivo {path} debe contener una lista 'rutas_permitidas'."
        )
    return roots


def load_allowed_roots(
    local_file: Path,
    *,
    default_roots: Iterable[str | Path] = (),
) -> list[Path]:
    env_value = os.getenv("FEV_RIPS_ALLOWED_ROOTS", "").strip()
    if env_value:
        raw_roots = [item for item in env_value.split(os.pathsep) if item.strip()]
    else:
        raw_roots = [str(item) for item in default_roots]
        raw_roots.extend(_read_routes_file(Path(local_file)))
    roots = normalize_allowed_roots(raw_roots)
    if not roots:
        raise PathValidationError("Prototipo FEV-RIPS necesita al menos una carpeta autorizada.")
    return roots


def read_local_allowed_roots(path: Path) -> list[Path]:
    return normalize_allowed_roots(_read_routes_file(Path(path)))


def write_local_allowed_roots(path: Path, roots: Iterable[str | Path]) -> None:
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    normalized = normalize_allowed_roots(roots)
    payload = json.dumps(
        {
            "version": ROUTES_FILE_VERSION,
            "rutas_permitidas": [str(root) for root in normalized],
        },
        ensure_ascii=False,
        indent=2,
    ) + "\n"
    temp_path = target.with_name(f".{target.name}.{secrets.token_hex(6)}.tmp")
    try:
        with temp_path.open("x", encoding="utf-8", newline="\n") as handle:
            handle.write(payload)
        os.replace(temp_path, target)
    except OSError as exc:
        raise PathValidationError(f"No fue posible guardar {target}: {exc}") from exc
    finally:
        try:
            temp_path.unlink(missing_ok=True)
        except OSError:
            pass
