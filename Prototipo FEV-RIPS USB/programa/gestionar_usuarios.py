from __future__ import annotations

import argparse
import getpass
import sys
from pathlib import Path

from seguridad import (
    SecurityConfigError,
    hash_password,
    load_user_file,
    migrate_legacy_user_file,
    validate_new_password,
    write_user_file,
)


BASE_DIR = Path(__file__).resolve().parent
DEFAULT_USERS_FILE = BASE_DIR / "config" / "usuarios.local.json"


def _load_or_empty(path: Path) -> dict[str, dict[str, object]]:
    if not path.exists():
        return {}
    return load_user_file(path)


def _prompt_password(username: str) -> str:
    while True:
        password = getpass.getpass("Nueva contraseña (entrada oculta): ")
        errors = validate_new_password(password, username)
        if errors:
            print("La contraseña no cumple los requisitos:")
            for error in errors:
                print(f"  - {error}")
            continue
        confirmation = getpass.getpass("Repite la contraseña: ")
        if password != confirmation:
            print("Las contraseñas no coinciden. Inténtalo nuevamente.")
            continue
        return password


def _normalized_username(value: str) -> str:
    username = str(value or "").strip()
    if not username:
        raise SecurityConfigError("El nombre de usuario no puede estar vacío.")
    if any(character.isspace() for character in username):
        raise SecurityConfigError("El nombre de usuario no puede contener espacios.")
    if len(username) > 80:
        raise SecurityConfigError("El nombre de usuario no puede superar 80 caracteres.")
    return username


def command_list(path: Path) -> None:
    users = _load_or_empty(path)
    if not users:
        print("No hay usuarios configurados.")
        return
    print("Usuarios configurados:")
    for username in sorted(users, key=str.casefold):
        state = "activo" if users[username].get("activo", True) else "inactivo"
        print(f"  - {username} ({state})")


def command_create(path: Path, raw_username: str) -> None:
    username = _normalized_username(raw_username)
    users = _load_or_empty(path)
    if username in users:
        raise SecurityConfigError(
            f"El usuario '{username}' ya existe. Usa el comando cambiar-clave."
        )
    password = _prompt_password(username)
    users[username] = {"password_hash": hash_password(password), "activo": True}
    write_user_file(path, users)
    print(f"Usuario '{username}' creado correctamente.")


def command_change_password(path: Path, raw_username: str) -> None:
    username = _normalized_username(raw_username)
    users = _load_or_empty(path)
    if username not in users:
        raise SecurityConfigError(f"El usuario '{username}' no existe.")
    password = _prompt_password(username)
    users[username]["password_hash"] = hash_password(password)
    users[username]["activo"] = True
    write_user_file(path, users)
    print(f"Contraseña de '{username}' actualizada correctamente.")


def command_set_active(path: Path, raw_username: str, active: bool) -> None:
    username = _normalized_username(raw_username)
    users = _load_or_empty(path)
    if username not in users:
        raise SecurityConfigError(f"El usuario '{username}' no existe.")
    users[username]["activo"] = active
    write_user_file(path, users)
    state = "activado" if active else "desactivado"
    print(f"Usuario '{username}' {state} correctamente.")


def command_migrate(path: Path) -> None:
    migrated = migrate_legacy_user_file(path)
    if migrated:
        print(f"Migración completada: {migrated} usuario(s) protegidos con hash.")
    else:
        print("El archivo ya usa contraseñas protegidas con hash.")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Administra los usuarios locales de Prototipo FEV-RIPS sin mostrar contraseñas."
    )
    parser.add_argument(
        "--archivo",
        type=Path,
        default=DEFAULT_USERS_FILE,
        help=argparse.SUPPRESS,
    )
    subparsers = parser.add_subparsers(dest="command", required=True)
    subparsers.add_parser("listar", help="Muestra usuarios y estado, nunca contraseñas.")

    create_parser = subparsers.add_parser("crear", help="Crea un usuario.")
    create_parser.add_argument("usuario")

    change_parser = subparsers.add_parser(
        "cambiar-clave", help="Cambia la contraseña de un usuario."
    )
    change_parser.add_argument("usuario")

    deactivate_parser = subparsers.add_parser(
        "desactivar", help="Impide temporalmente el acceso de un usuario."
    )
    deactivate_parser.add_argument("usuario")

    activate_parser = subparsers.add_parser(
        "activar", help="Reactiva el acceso de un usuario."
    )
    activate_parser.add_argument("usuario")

    subparsers.add_parser(
        "migrar-texto-plano",
        help="Convierte una sola vez el archivo antiguo al formato con hash.",
    )
    return parser


def main() -> int:
    args = build_parser().parse_args()
    path = args.archivo.resolve()
    try:
        if args.command == "listar":
            command_list(path)
        elif args.command == "crear":
            command_create(path, args.usuario)
        elif args.command == "cambiar-clave":
            command_change_password(path, args.usuario)
        elif args.command == "desactivar":
            command_set_active(path, args.usuario, False)
        elif args.command == "activar":
            command_set_active(path, args.usuario, True)
        elif args.command == "migrar-texto-plano":
            command_migrate(path)
        return 0
    except (SecurityConfigError, ValueError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
