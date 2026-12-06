from __future__ import annotations

import json
import os
import secrets
from pathlib import Path
from typing import Any, Mapping

from werkzeug.security import check_password_hash, generate_password_hash


USER_FILE_VERSION = 2
MIN_SECRET_KEY_LENGTH = 32
PASSWORD_HASH_METHOD = "scrypt"


class SecurityConfigError(RuntimeError):
    """Raised when local authentication configuration is missing or malformed."""


def hash_password(password: str) -> str:
    if not isinstance(password, str) or not password:
        raise ValueError("La contraseña no puede estar vacía.")
    return generate_password_hash(password, method=PASSWORD_HASH_METHOD)


# Checking this generated hash for unknown users avoids a noticeably faster response
# that could otherwise reveal whether a username exists.
_DUMMY_PASSWORD_HASH = hash_password(secrets.token_urlsafe(32))


def validate_new_password(password: str, username: str = "") -> list[str]:
    errors: list[str] = []
    if len(password) < 12:
        errors.append("Debe tener al menos 12 caracteres.")
    if len(password) > 1024:
        errors.append("No puede superar 1024 caracteres.")

    lowered = password.casefold()
    normalized_user = str(username or "").strip().casefold()
    if normalized_user and normalized_user in lowered:
        errors.append("No debe contener el nombre de usuario.")

    common_passwords = {
        "123456789012",
        "administrador",
        "admin12345678",
        "contraseña123",
        "password1234",
    }
    if lowered in common_passwords:
        errors.append("La contraseña elegida es demasiado común.")
    return errors


def _validate_password_hash(value: Any, username: str) -> str:
    password_hash = str(value or "").strip()
    if not password_hash or "$" not in password_hash or ":" not in password_hash:
        raise SecurityConfigError(
            f"El usuario '{username}' no tiene un hash de contraseña válido."
        )
    return password_hash


def parse_user_document(data: Any) -> dict[str, dict[str, Any]]:
    if not isinstance(data, dict):
        raise SecurityConfigError("La configuración de usuarios debe ser un objeto JSON.")
    if data.get("version") != USER_FILE_VERSION:
        raise SecurityConfigError(
            "El archivo de usuarios usa el formato antiguo. "
            "Ejecuta: python gestionar_usuarios.py migrar-texto-plano"
        )

    raw_users = data.get("usuarios")
    if not isinstance(raw_users, dict):
        raise SecurityConfigError("La configuración debe contener el objeto 'usuarios'.")

    users: dict[str, dict[str, Any]] = {}
    for raw_username, raw_record in raw_users.items():
        username = str(raw_username or "").strip()
        if not username:
            raise SecurityConfigError("La configuración contiene un usuario vacío.")
        if username in users:
            raise SecurityConfigError(f"El usuario '{username}' está duplicado.")
        if not isinstance(raw_record, dict):
            raise SecurityConfigError(
                f"La configuración del usuario '{username}' no es válida."
            )

        active = raw_record.get("activo", True)
        if not isinstance(active, bool):
            raise SecurityConfigError(
                f"El campo 'activo' del usuario '{username}' debe ser true o false."
            )
        users[username] = {
            "password_hash": _validate_password_hash(
                raw_record.get("password_hash"), username
            ),
            "activo": active,
        }
    return users


def build_user_document(users: Mapping[str, Mapping[str, Any]]) -> dict[str, Any]:
    normalized: dict[str, dict[str, Any]] = {}
    for raw_username in sorted(users, key=lambda value: str(value).casefold()):
        username = str(raw_username or "").strip()
        if not username:
            raise SecurityConfigError("No se puede guardar un usuario vacío.")
        record = users[raw_username]
        active = record.get("activo", True)
        if not isinstance(active, bool):
            raise SecurityConfigError(
                f"El campo 'activo' del usuario '{username}' debe ser true o false."
            )
        normalized[username] = {
            "password_hash": _validate_password_hash(
                record.get("password_hash"), username
            ),
            "activo": active,
        }
    return {"version": USER_FILE_VERSION, "usuarios": normalized}


def _read_json_file(path: Path) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError as exc:
        raise SecurityConfigError(f"No existe el archivo de configuración: {path}") from exc
    except (OSError, json.JSONDecodeError) as exc:
        raise SecurityConfigError(
            f"No fue posible leer la configuración JSON de {path}: {exc}"
        ) from exc


def load_user_file(path: Path) -> dict[str, dict[str, Any]]:
    return parse_user_document(_read_json_file(Path(path)))


def load_users(default_file: Path) -> dict[str, dict[str, Any]]:
    raw_json = os.getenv("FEVRIPSUNAD_USERS_JSON", "").strip()
    if raw_json:
        try:
            return parse_user_document(json.loads(raw_json))
        except json.JSONDecodeError as exc:
            raise SecurityConfigError("FEVRIPSUNAD_USERS_JSON no contiene JSON válido.") from exc

    configured_file = os.getenv("FEVRIPSUNAD_USERS_FILE", "").strip()
    users_file = Path(configured_file) if configured_file else Path(default_file)
    if not users_file.exists():
        return {}
    return load_user_file(users_file)


def verify_user_password(
    users: Mapping[str, Mapping[str, Any]], username: str, password: str
) -> bool:
    normalized_username = str(username or "").strip()
    record = users.get(normalized_username)
    active = bool(record and record.get("activo", True))
    candidate_hash = (
        str(record.get("password_hash") or "") if record else _DUMMY_PASSWORD_HASH
    )
    if not candidate_hash:
        candidate_hash = _DUMMY_PASSWORD_HASH
    try:
        password_matches = check_password_hash(candidate_hash, str(password or ""))
    except (TypeError, ValueError):
        password_matches = False
    return bool(record) and active and password_matches


def write_user_file(path: Path, users: Mapping[str, Mapping[str, Any]]) -> None:
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(
        build_user_document(users), ensure_ascii=False, indent=2
    ) + "\n"
    temp_path = target.with_name(f".{target.name}.{secrets.token_hex(6)}.tmp")
    try:
        with temp_path.open("x", encoding="utf-8", newline="\n") as handle:
            handle.write(payload)
        try:
            temp_path.chmod(0o600)
        except OSError:
            pass
        os.replace(temp_path, target)
    except OSError as exc:
        raise SecurityConfigError(f"No fue posible guardar {target}: {exc}") from exc
    finally:
        try:
            temp_path.unlink(missing_ok=True)
        except OSError:
            pass


def migrate_legacy_user_file(path: Path) -> int:
    target = Path(path)
    data = _read_json_file(target)
    if isinstance(data, dict) and data.get("version") == USER_FILE_VERSION:
        parse_user_document(data)
        return 0
    if not isinstance(data, dict) or not all(
        isinstance(username, str) and isinstance(password, str)
        for username, password in data.items()
    ):
        raise SecurityConfigError(
            "El archivo antiguo debe tener el formato usuario: contraseña."
        )

    users: dict[str, dict[str, Any]] = {}
    for raw_username, password in data.items():
        username = raw_username.strip()
        if not username or not password:
            raise SecurityConfigError(
                "No se pueden migrar usuarios o contraseñas vacíos."
            )
        if username in users:
            raise SecurityConfigError(
                f"El usuario '{username}' está duplicado después de quitar espacios."
            )
        users[username] = {
            "password_hash": hash_password(password),
            "activo": True,
        }
    write_user_file(target, users)
    return len(users)


def _validate_secret_key(secret_key: Any, source: str) -> str:
    value = str(secret_key or "").strip()
    if len(value) < MIN_SECRET_KEY_LENGTH:
        raise SecurityConfigError(
            f"La clave de sesión de {source} debe tener al menos "
            f"{MIN_SECRET_KEY_LENGTH} caracteres."
        )
    return value


def _read_secret_key_file(path: Path) -> str:
    data = _read_json_file(path)
    if not isinstance(data, dict):
        raise SecurityConfigError(
            f"La configuración de sesión de {path} debe ser un objeto JSON."
        )
    return _validate_secret_key(data.get("secret_key"), str(path))


def load_or_create_secret_key(default_file: Path) -> str:
    env_secret = os.getenv("FEVRIPSUNAD_SECRET_KEY", "").strip()
    if env_secret:
        return _validate_secret_key(env_secret, "FEVRIPSUNAD_SECRET_KEY")

    configured_file = os.getenv("FEVRIPSUNAD_SECRET_KEY_FILE", "").strip()
    secret_file = Path(configured_file) if configured_file else Path(default_file)
    if secret_file.exists():
        return _read_secret_key_file(secret_file)

    secret_file.parent.mkdir(parents=True, exist_ok=True)
    generated = secrets.token_urlsafe(48)
    payload = json.dumps(
        {"secret_key": generated}, ensure_ascii=False, indent=2
    ) + "\n"
    try:
        with secret_file.open("x", encoding="utf-8", newline="\n") as handle:
            handle.write(payload)
        try:
            secret_file.chmod(0o600)
        except OSError:
            pass
        return generated
    except FileExistsError:
        return _read_secret_key_file(secret_file)
    except OSError as exc:
        raise SecurityConfigError(
            f"No fue posible crear la clave de sesión persistente en {secret_file}: {exc}"
        ) from exc
