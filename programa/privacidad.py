import json
import logging
import os
import re
import time
import unicodedata
from dataclasses import dataclass
from datetime import date, datetime
from pathlib import Path
from typing import Iterable


class PrivacyConfigurationError(RuntimeError):
    """Raised when the local privacy policy is invalid."""


@dataclass(frozen=True)
class PrivacySettings:
    temporary_data_minutes: int = 60
    report_cache_minutes: int = 15
    progress_minutes: int = 60
    log_retention_days: int = 30

    @property
    def temporary_data_seconds(self) -> int:
        return self.temporary_data_minutes * 60

    @property
    def report_cache_seconds(self) -> int:
        return self.report_cache_minutes * 60

    @property
    def progress_seconds(self) -> int:
        return self.progress_minutes * 60


DEFAULT_PRIVACY_SETTINGS = PrivacySettings()


@dataclass(frozen=True)
class MaskedDateForDisplay:
    value: object

    def strftime(self, _format: str) -> str:
        return mask_date(self.value)


def _bounded_integer(
    data: dict,
    key: str,
    default: int,
    minimum: int,
    maximum: int,
) -> int:
    raw_value = data.get(key, default)
    if isinstance(raw_value, bool):
        raise PrivacyConfigurationError(f"{key} debe ser un numero entero.")
    try:
        value = int(raw_value)
    except (TypeError, ValueError) as exc:
        raise PrivacyConfigurationError(f"{key} debe ser un numero entero.") from exc
    if not minimum <= value <= maximum:
        raise PrivacyConfigurationError(
            f"{key} debe estar entre {minimum} y {maximum}."
        )
    return value


def load_privacy_settings(path: Path) -> PrivacySettings:
    config_path = Path(path)
    if not config_path.exists():
        return DEFAULT_PRIVACY_SETTINGS
    try:
        data = json.loads(config_path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        raise PrivacyConfigurationError(
            f"No se pudo leer la configuracion de privacidad: {config_path}"
        ) from exc
    if not isinstance(data, dict):
        raise PrivacyConfigurationError(
            "La configuracion de privacidad debe ser un objeto JSON."
        )
    if data.get("version", 1) != 1:
        raise PrivacyConfigurationError(
            "La version de la configuracion de privacidad no es compatible."
        )
    defaults = DEFAULT_PRIVACY_SETTINGS
    return PrivacySettings(
        temporary_data_minutes=_bounded_integer(
            data,
            "datos_temporales_minutos",
            defaults.temporary_data_minutes,
            5,
            1_440,
        ),
        report_cache_minutes=_bounded_integer(
            data,
            "cache_informes_minutos",
            defaults.report_cache_minutes,
            1,
            240,
        ),
        progress_minutes=_bounded_integer(
            data,
            "progreso_minutos",
            defaults.progress_minutes,
            5,
            1_440,
        ),
        log_retention_days=_bounded_integer(
            data,
            "logs_dias",
            defaults.log_retention_days,
            1,
            365,
        ),
    )


def mask_document(value: object, visible_digits: int = 4) -> str:
    text = str(value or "").strip()
    if not text or text == "-":
        return "-"
    if text.upper().startswith("SIN-DOC"):
        return "SIN DOCUMENTO"

    prefix_match = re.match(r"^([A-Za-z]{1,4})[\s:.-]+", text)
    prefix = prefix_match.group(1).upper() if prefix_match else ""
    digits = re.sub(r"\D+", "", text)
    if not digits:
        return f"{prefix} ***".strip() if prefix else "***"

    visible = 0 if len(digits) <= 4 else min(int(visible_digits), len(digits) - 1)
    hidden = len(digits) - visible
    masked = ("*" * hidden) + (digits[-visible:] if visible else "")
    return f"{prefix} {masked}".strip() if prefix else masked


def mask_person_name(value: object) -> str:
    text = " ".join(str(value or "").strip().split())
    if not text or text == "-":
        return "-"
    words = re.findall(r"[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+", text)
    if not words:
        return "DATO PROTEGIDO"
    return " ".join(f"{word[0].upper()}***" for word in words)


def mask_date(value: object) -> str:
    if value in (None, "", "-"):
        return "-"
    if isinstance(value, (datetime, date)):
        return f"**/{value.month:02d}/{value.year:04d}"
    text = str(value).strip()
    iso_match = re.match(r"^(\d{4})[-/](\d{1,2})[-/](\d{1,2})", text)
    if iso_match:
        return f"**/{int(iso_match.group(2)):02d}/{iso_match.group(1)}"
    local_match = re.match(r"^(\d{1,2})[-/](\d{1,2})[-/](\d{4})", text)
    if local_match:
        return f"**/{int(local_match.group(2)):02d}/{local_match.group(3)}"
    return "FECHA PROTEGIDA"


def _normalized_parameter_name(value: object) -> str:
    text = unicodedata.normalize("NFD", str(value or "").strip().casefold())
    text = "".join(char for char in text if unicodedata.category(char) != "Mn")
    return re.sub(r"[^a-z0-9]", "", text)


SENSITIVE_QUERY_PARAMETERS = frozenset(
    {
        "cedula",
        "doc",
        "document",
        "documento",
        "identificacion",
        "medico",
        "medicodocumento",
        "nombremedico",
        "nombrepaciente",
        "numdocumento",
        "numdocumentoidentificacion",
        "numerodocumento",
        "paciente",
        "pacientenombre",
        "patient",
    }
)


def sensitive_query_parameter_names(names: Iterable[object]) -> tuple[str, ...]:
    found = {
        normalized
        for name in names
        if (normalized := _normalized_parameter_name(name))
        and normalized in SENSITIVE_QUERY_PARAMETERS
    }
    return tuple(sorted(found))


_DOCUMENT_NUMBER_PATTERN = re.compile(r"(?<![A-Za-z0-9])\d{6,12}(?![A-Za-z0-9])")
_NAMED_QUERY_PATTERN = re.compile(
    r"(?i)\b(paciente|patient|nombre[_-]?paciente)\s*=\s*([^&\s]+)"
)


def redact_sensitive_text(value: object) -> str:
    text = str(value or "")
    text = _NAMED_QUERY_PATTERN.sub(lambda match: f"{match.group(1)}=[PROTEGIDO]", text)
    return _DOCUMENT_NUMBER_PATTERN.sub(
        lambda match: mask_document(match.group(0)), text
    )


class SensitiveDataLogFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        try:
            record.msg = redact_sensitive_text(record.getMessage())
            record.args = ()
            if record.exc_info:
                record.exc_text = redact_sensitive_text(
                    logging.Formatter().formatException(record.exc_info)
                )
            elif record.exc_text:
                record.exc_text = redact_sensitive_text(record.exc_text)
        except Exception:
            pass
        return True


_LOG_RECORD_START = re.compile(r"^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})")


def _log_record_timestamp(line: str) -> float | None:
    match = _LOG_RECORD_START.match(line)
    if not match:
        return None
    try:
        return datetime.strptime(match.group(1), "%Y-%m-%dT%H:%M:%S").timestamp()
    except ValueError:
        return None


def _retain_recent_log_records(text: str, cutoff: float) -> str:
    blocks: list[tuple[float | None, list[str]]] = []
    current_timestamp: float | None = None
    current_lines: list[str] = []
    for line in text.splitlines(keepends=True):
        timestamp = _log_record_timestamp(line)
        if timestamp is not None:
            if current_lines:
                blocks.append((current_timestamp, current_lines))
            current_timestamp = timestamp
            current_lines = [line]
        else:
            current_lines.append(line)
    if current_lines:
        blocks.append((current_timestamp, current_lines))

    retained: list[str] = []
    for timestamp, lines in blocks:
        if timestamp is None or timestamp >= cutoff:
            retained.extend(lines)
    return "".join(retained)


def cleanup_operational_logs(
    log_directory: Path,
    *,
    retention_days: int,
    log_names: Iterable[str],
    now: float | None = None,
) -> dict[str, int]:
    root = Path(log_directory).resolve()
    root.mkdir(parents=True, exist_ok=True)
    cutoff = float(now if now is not None else time.time()) - (retention_days * 86_400)
    result = {"files_pruned": 0, "backups_deleted": 0}

    for raw_name in log_names:
        name = str(raw_name or "").strip()
        if not name or Path(name).name != name or not name.endswith(".log"):
            continue
        current = (root / name).resolve()
        if current.parent != root:
            continue
        if current.is_file():
            try:
                original = current.read_text(encoding="utf-8", errors="replace")
                retained = _retain_recent_log_records(original, cutoff)
                if retained != original:
                    temporary = root / f".{name}.{os.getpid()}.privacy.tmp"
                    try:
                        temporary.write_text(retained, encoding="utf-8", newline="\n")
                        os.replace(temporary, current)
                        result["files_pruned"] += 1
                    finally:
                        temporary.unlink(missing_ok=True)
            except OSError:
                pass

        for backup in root.glob(f"{name}.*"):
            try:
                resolved = backup.resolve()
                if resolved.parent != root or not resolved.is_file():
                    continue
                if resolved.stat().st_mtime < cutoff:
                    resolved.unlink()
                    result["backups_deleted"] += 1
            except OSError:
                continue
    return result
