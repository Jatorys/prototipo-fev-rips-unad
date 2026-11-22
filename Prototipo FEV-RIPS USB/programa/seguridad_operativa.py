import ipaddress
import json
import logging
import math
import threading
import time
from collections import deque
from dataclasses import dataclass, field
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Any, Callable, Iterable

from privacidad import SensitiveDataLogFilter


Network = ipaddress.IPv4Network | ipaddress.IPv6Network


@dataclass(frozen=True)
class OperationalSecurityConfig:
    listen_addresses: tuple[str, ...]
    port: int
    threads: int
    allowed_networks: tuple[Network, ...]
    trusted_hosts: tuple[str, ...]
    login_max_attempts: int
    login_window_seconds: int
    login_lockout_seconds: int

    @property
    def listener_spec(self) -> str:
        listeners = []
        for address in self.listen_addresses:
            host = f"[{address}]" if ":" in address else address
            listeners.append(f"{host}:{self.port}")
        return " ".join(listeners)

    @property
    def allowed_network_strings(self) -> tuple[str, ...]:
        return tuple(str(network) for network in self.allowed_networks)


_DEFAULT_CONFIG: dict[str, Any] = {
    "version": 1,
    "direcciones_escucha": ["127.0.0.2"],
    "puerto": 8082,
    "hilos": 4,
    "redes_permitidas": ["127.0.0.0/8", "::1/128"],
    "hosts_permitidos": ["localhost", "127.0.0.2"],
    "intentos_login": 5,
    "ventana_login_minutos": 15,
    "bloqueo_login_minutos": 15,
}

_CONFIG_KEYS = frozenset(_DEFAULT_CONFIG)


def _read_config(path: Path) -> dict[str, Any]:
    if not path.exists():
        return dict(_DEFAULT_CONFIG)
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        raise RuntimeError(f"No fue posible leer la configuración de red {path}: {exc}") from exc
    if not isinstance(data, dict):
        raise RuntimeError(f"La configuración de red {path} debe ser un objeto JSON.")
    unknown = sorted(set(data) - _CONFIG_KEYS)
    if unknown:
        raise RuntimeError(
            f"La configuración de red {path} contiene campos desconocidos: "
            + ", ".join(unknown)
        )
    merged = dict(_DEFAULT_CONFIG)
    merged.update(data)
    if merged.get("version") != 1:
        raise RuntimeError(f"La configuración de red {path} debe usar version 1.")
    return merged


def _string_list(value: Any, field_name: str) -> tuple[str, ...]:
    if not isinstance(value, list) or not value:
        raise RuntimeError(f"{field_name} debe ser una lista JSON no vacía.")
    result: list[str] = []
    for item in value:
        text = str(item or "").strip()
        if not text:
            raise RuntimeError(f"{field_name} contiene un valor vacío.")
        if text not in result:
            result.append(text)
    return tuple(result)


def _bounded_int(value: Any, field_name: str, minimum: int, maximum: int) -> int:
    try:
        result = int(value)
    except (TypeError, ValueError) as exc:
        raise RuntimeError(f"{field_name} debe ser un número entero.") from exc
    if not minimum <= result <= maximum:
        raise RuntimeError(f"{field_name} debe estar entre {minimum} y {maximum}.")
    return result


def _parse_networks(values: Iterable[str]) -> tuple[Network, ...]:
    networks: list[Network] = []
    for value in values:
        try:
            network = ipaddress.ip_network(value, strict=False)
        except ValueError as exc:
            raise RuntimeError(f"Red permitida no válida: {value}") from exc
        if not (network.is_private or network.is_loopback):
            raise RuntimeError(
                f"La red {value} no es una red privada o de bucle local permitida."
            )
        if network not in networks:
            networks.append(network)
    return tuple(networks)


def _parse_listen_addresses(
    values: Iterable[str], allowed_networks: tuple[Network, ...]
) -> tuple[str, ...]:
    addresses: list[str] = []
    for value in values:
        try:
            address = ipaddress.ip_address(value)
        except ValueError as exc:
            raise RuntimeError(f"Dirección de escucha no válida: {value}") from exc
        if address.is_unspecified or address.is_multicast:
            raise RuntimeError(
                f"No se permite escuchar en la dirección amplia o multicast {value}."
            )
        if not any(
            address.version == network.version and address in network
            for network in allowed_networks
        ):
            raise RuntimeError(
                f"La dirección de escucha {value} no pertenece a una red permitida."
            )
        normalized = str(address)
        if normalized not in addresses:
            addresses.append(normalized)
    return tuple(addresses)


def _parse_trusted_hosts(values: Iterable[str]) -> tuple[str, ...]:
    hosts: list[str] = []
    for value in values:
        host = value.strip().lower().rstrip(".")
        if (
            not host
            or "://" in host
            or "/" in host
            or "\\" in host
            or "*" in host
            or host.startswith(".")
            or any(character.isspace() for character in host)
        ):
            raise RuntimeError(f"Host permitido no válido: {value}")
        if host not in hosts:
            hosts.append(host)
    return tuple(hosts)


def load_operational_security_config(path: Path) -> OperationalSecurityConfig:
    data = _read_config(Path(path))
    network_values = _string_list(data["redes_permitidas"], "redes_permitidas")
    allowed_networks = _parse_networks(network_values)
    listen_values = _string_list(
        data["direcciones_escucha"], "direcciones_escucha"
    )
    listen_addresses = _parse_listen_addresses(listen_values, allowed_networks)
    trusted_hosts = _parse_trusted_hosts(
        _string_list(data["hosts_permitidos"], "hosts_permitidos")
    )
    for address in listen_addresses:
        if address not in trusted_hosts:
            raise RuntimeError(
                f"La dirección de escucha {address} también debe aparecer en hosts_permitidos."
            )

    return OperationalSecurityConfig(
        listen_addresses=listen_addresses,
        port=_bounded_int(data["puerto"], "puerto", 1024, 65_535),
        threads=_bounded_int(data["hilos"], "hilos", 2, 32),
        allowed_networks=allowed_networks,
        trusted_hosts=trusted_hosts,
        login_max_attempts=_bounded_int(
            data["intentos_login"], "intentos_login", 3, 20
        ),
        login_window_seconds=(
            _bounded_int(
                data["ventana_login_minutos"],
                "ventana_login_minutos",
                1,
                1_440,
            )
            * 60
        ),
        login_lockout_seconds=(
            _bounded_int(
                data["bloqueo_login_minutos"],
                "bloqueo_login_minutos",
                1,
                1_440,
            )
            * 60
        ),
    )


def is_remote_address_allowed(
    remote_address: str | None, allowed_networks: Iterable[Network]
) -> bool:
    try:
        address = ipaddress.ip_address(str(remote_address or "").strip())
    except ValueError:
        return False
    if isinstance(address, ipaddress.IPv6Address) and address.ipv4_mapped:
        address = address.ipv4_mapped
    return any(
        address.version == network.version and address in network
        for network in allowed_networks
    )


@dataclass
class _LoginAttemptState:
    failures: deque[float] = field(default_factory=deque)
    blocked_until: float = 0.0
    touched_at: float = 0.0


class LoginAttemptLimiter:
    def __init__(
        self,
        *,
        max_attempts: int,
        window_seconds: int,
        lockout_seconds: int,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.max_attempts = int(max_attempts)
        self.window_seconds = int(window_seconds)
        self.lockout_seconds = int(lockout_seconds)
        self._clock = clock
        self._lock = threading.Lock()
        self._states: dict[tuple[str, str], _LoginAttemptState] = {}

    @staticmethod
    def _key(remote_address: str, username: str) -> tuple[str, str]:
        remote = str(remote_address or "desconocida").strip().lower()[:80]
        user = str(username or "<vacio>").strip().casefold()[:120]
        return remote, user

    def _prune_state(self, state: _LoginAttemptState, now: float) -> None:
        threshold = now - self.window_seconds
        while state.failures and state.failures[0] < threshold:
            state.failures.popleft()
        if state.blocked_until <= now:
            state.blocked_until = 0.0

    def _cleanup(self, now: float) -> None:
        if len(self._states) < 1_000:
            return
        stale_before = now - max(self.window_seconds, self.lockout_seconds) * 2
        stale_keys = [
            key
            for key, state in self._states.items()
            if state.touched_at < stale_before and state.blocked_until <= now
        ]
        for key in stale_keys:
            self._states.pop(key, None)

    def retry_after(self, remote_address: str, username: str) -> int:
        now = self._clock()
        key = self._key(remote_address, username)
        with self._lock:
            state = self._states.get(key)
            if state is None:
                return 0
            self._prune_state(state, now)
            state.touched_at = now
            if state.blocked_until > now:
                return max(1, math.ceil(state.blocked_until - now))
            if not state.failures:
                self._states.pop(key, None)
            return 0

    def record_failure(self, remote_address: str, username: str) -> int:
        now = self._clock()
        key = self._key(remote_address, username)
        with self._lock:
            self._cleanup(now)
            state = self._states.setdefault(key, _LoginAttemptState())
            self._prune_state(state, now)
            state.touched_at = now
            if state.blocked_until > now:
                return max(1, math.ceil(state.blocked_until - now))
            state.failures.append(now)
            if len(state.failures) >= self.max_attempts:
                state.failures.clear()
                state.blocked_until = now + self.lockout_seconds
                return self.lockout_seconds
            return 0

    def record_success(self, remote_address: str, username: str) -> None:
        with self._lock:
            self._states.pop(self._key(remote_address, username), None)

    def clear(self) -> None:
        with self._lock:
            self._states.clear()


def safe_log_value(value: Any, maximum_length: int = 120) -> str:
    text = "-" if value is None or value == "" else str(value)
    text = " ".join(text.replace("=", "_").split())
    return text[:maximum_length] or "-"


def log_security_event(logger: logging.Logger, event: str, **fields: Any) -> None:
    parts = [f"security_event={safe_log_value(event, 60)}"]
    for key in sorted(fields):
        parts.append(f"{safe_log_value(key, 40)}={safe_log_value(fields[key])}")
    logger.info(" ".join(parts))


def attach_rotating_file_handler(
    logger: logging.Logger,
    log_path: Path,
    *,
    max_bytes: int = 5 * 1024 * 1024,
    backup_count: int = 5,
) -> None:
    target = Path(log_path).resolve()
    target.parent.mkdir(parents=True, exist_ok=True)
    for handler in logger.handlers:
        if isinstance(handler, RotatingFileHandler):
            try:
                if Path(handler.baseFilename).resolve() == target:
                    if not any(
                        isinstance(item, SensitiveDataLogFilter)
                        for item in handler.filters
                    ):
                        handler.addFilter(SensitiveDataLogFilter())
                    return
            except (OSError, RuntimeError):
                continue
    handler = RotatingFileHandler(
        target,
        maxBytes=max_bytes,
        backupCount=backup_count,
        encoding="utf-8",
    )
    handler.setFormatter(
        logging.Formatter(
            "%(asctime)s %(levelname)s %(name)s %(message)s",
            datefmt="%Y-%m-%dT%H:%M:%S%z",
        )
    )
    handler.setLevel(logging.INFO)
    handler.addFilter(SensitiveDataLogFilter())
    logger.addHandler(handler)
    logger.setLevel(logging.INFO)
