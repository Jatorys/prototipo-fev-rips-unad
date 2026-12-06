import logging
import sys
from pathlib import Path

from instancia_fevripsunad import (
    FEVRIPSUNADAlreadyRunningError,
    FEVRIPSUNADInstanceLock,
)
from privacidad import cleanup_operational_logs, load_privacy_settings
from seguridad_operativa import attach_rotating_file_handler


BASE_DIR = Path(__file__).resolve().parent
STARTUP_LOG_FILE = BASE_DIR / "logs" / "fevripsunad.log"
INSTANCE_LOCK_FILE = BASE_DIR / "logs" / "fevripsunad.instance.lock"
PID_FILE = BASE_DIR / "logs" / "fevripsunad.pid"
PRIVACY_CONFIG_FILE = BASE_DIR / "config" / "privacidad.local.json"


def _report_startup_error(error: Exception) -> None:
    print("FEVRIPSUNAD no pudo iniciar.", flush=True)
    print(f"Causa: {type(error).__name__}: {error}", flush=True)
    print(f"Detalle guardado en: {STARTUP_LOG_FILE}", flush=True)


def _run_server(startup_logger: logging.Logger) -> int:
    try:
        from waitress import create_server

        from app import OPERATION_LOG_FILE, OPERATIONAL_SECURITY, app
    except Exception as error:
        startup_logger.exception("event=server_import_failed")
        _report_startup_error(error)
        return 1

    waitress_logger = logging.getLogger("waitress")
    attach_rotating_file_handler(waitress_logger, OPERATION_LOG_FILE)

    print("FEVRIPSUNAD se esta ejecutando con Waitress.", flush=True)
    for address in OPERATIONAL_SECURITY.listen_addresses:
        print(f"  http://{address}:{OPERATIONAL_SECURITY.port}", flush=True)
    print("Presiona CTRL+C para detener el servidor.", flush=True)

    app.logger.info(
        "event=server_start listeners=%s allowed_networks=%s threads=%s",
        OPERATIONAL_SECURITY.listener_spec,
        ",".join(OPERATIONAL_SECURITY.allowed_network_strings),
        OPERATIONAL_SECURITY.threads,
    )
    try:
        server = create_server(
            app,
            listen=OPERATIONAL_SECURITY.listener_spec,
            threads=OPERATIONAL_SECURITY.threads,
            expose_tracebacks=False,
            clear_untrusted_proxy_headers=True,
            max_request_body_size=int(app.config["MAX_CONTENT_LENGTH"]),
            max_request_header_size=65_536,
            channel_timeout=120,
            cleanup_interval=30,
            connection_limit=100,
            ident="FEVRIPSUNAD",
        )
        try:
            if "--abrir" in sys.argv:
                try:
                    import webbrowser
                    webbrowser.open(f"http://{OPERATIONAL_SECURITY.listen_addresses[0]}:{OPERATIONAL_SECURITY.port}/")
                except (OSError, webbrowser.Error):
                    print("Abre manualmente la direccion indicada arriba.", flush=True)
            server.run()
        finally:
            server.close()
    except KeyboardInterrupt:
        startup_logger.info("event=server_stop reason=keyboard_interrupt")
        return 0
    except Exception as error:
        startup_logger.exception("event=server_runtime_failed")
        _report_startup_error(error)
        return 1
    return 0


def main() -> int:
    startup_logger = logging.getLogger("fevripsunad.startup")
    cleanup_error = None
    try:
        privacy_settings = load_privacy_settings(PRIVACY_CONFIG_FILE)
        cleanup_operational_logs(
            BASE_DIR / "logs",
            retention_days=privacy_settings.log_retention_days,
            log_names=(STARTUP_LOG_FILE.name,),
        )
    except Exception as error:
        cleanup_error = error
    attach_rotating_file_handler(startup_logger, STARTUP_LOG_FILE)
    if cleanup_error is not None:
        startup_logger.error(
            "event=log_retention_failed exception=%s",
            type(cleanup_error).__name__,
        )
    instance_lock = FEVRIPSUNADInstanceLock(INSTANCE_LOCK_FILE, PID_FILE)
    try:
        instance_lock.acquire()
    except FEVRIPSUNADAlreadyRunningError as error:
        startup_logger.warning("event=server_duplicate_blocked")
        print(str(error), flush=True)
        print("Usa http://127.0.0.4:8084 para abrir el portable.", flush=True)
        return 10

    try:
        return _run_server(startup_logger)
    finally:
        instance_lock.release()


if __name__ == "__main__":
    raise SystemExit(main())
