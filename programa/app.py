import hmac
import logging
import math
import os
import secrets
import traceback
import uuid
from datetime import timedelta
from functools import wraps
from pathlib import Path

from flask import Flask, flash, jsonify, make_response, redirect, render_template, request, session, url_for
from werkzeug.exceptions import HTTPException, RequestEntityTooLarge, SecurityError

from informe_blueprint import informe_bp
from informe_runtime import clear_runtime_state_for_user
from privacidad import (
    load_privacy_settings,
    mask_date,
    mask_document,
    mask_person_name,
    sensitive_query_parameter_names,
)
from carpeta_portable import cargar_carpeta, elegir_y_guardar_carpeta
from seguridad import load_or_create_secret_key, load_users, verify_user_password
from seguridad_operativa import (
    LoginAttemptLimiter,
    attach_rotating_file_handler,
    is_remote_address_allowed,
    load_operational_security_config,
    log_security_event,
    safe_log_value,
)
BASE_DIR = Path(__file__).resolve().parent
LOCAL_USERS_FILE = BASE_DIR / "config" / "usuarios.local.json"
LOCAL_SECURITY_FILE = BASE_DIR / "config" / "seguridad.local.json"
LOCAL_ROUTES_FILE = BASE_DIR / "config" / "rutas.local.json"
LOCAL_NETWORK_FILE = BASE_DIR / "config" / "red.local.json"
LOCAL_PRIVACY_FILE = BASE_DIR / "config" / "privacidad.local.json"
OPERATION_LOG_FILE = BASE_DIR / "logs" / "fev-rips.log"
DEFAULT_DATA_ROOT = cargar_carpeta()
OPERATIONAL_SECURITY = load_operational_security_config(LOCAL_NETWORK_FILE)
PRIVACY_SETTINGS = load_privacy_settings(LOCAL_PRIVACY_FILE)


def _session_lifetime_minutes() -> int:
    raw_value = os.getenv("SESSION_LIFETIME_MINUTES", "480").strip()
    try:
        minutes = int(raw_value)
    except ValueError as exc:
        raise RuntimeError("SESSION_LIFETIME_MINUTES debe ser un número entero.") from exc
    if not 5 <= minutes <= 10_080:
        raise RuntimeError(
            "SESSION_LIFETIME_MINUTES debe estar entre 5 y 10080 minutos."
        )
    return minutes


def _bounded_int_env(name: str, default: int, minimum: int, maximum: int) -> int:
    raw_value = os.getenv(name, str(default)).strip()
    try:
        value = int(raw_value)
    except ValueError as exc:
        raise RuntimeError(f"{name} debe ser un número entero.") from exc
    if not minimum <= value <= maximum:
        raise RuntimeError(f"{name} debe estar entre {minimum} y {maximum}.")
    return value


app = Flask(__name__)
app.secret_key = load_or_create_secret_key(LOCAL_SECURITY_FILE)
app.jinja_env.filters["mask_document"] = mask_document
app.jinja_env.filters["mask_person_name"] = mask_person_name
app.jinja_env.filters["mask_date"] = mask_date
app.config.update(
    MAX_CONTENT_LENGTH=(
        _bounded_int_env("MAX_UPLOAD_TOTAL_MB", 64, 1, 1024) * 1024 * 1024
    ),
    ALLOWED_DATA_ROOTS=[DEFAULT_DATA_ROOT],
    PERMANENT_SESSION_LIFETIME=timedelta(minutes=_session_lifetime_minutes()),
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=(os.getenv("SESSION_COOKIE_SECURE", "0") == "1"),
    SESSION_REFRESH_EACH_REQUEST=True,
    TRUSTED_HOSTS=list(OPERATIONAL_SECURITY.trusted_hosts),
    ALLOWED_CLIENT_NETWORKS=OPERATIONAL_SECURITY.allowed_networks,
    NETWORK_ACCESS_CONTROL_ENABLED=True,
    SESSION_COOKIE_NAME="fev_rips_usb_session",
)

SECURITY_LOGGER = logging.getLogger("fev-rips.security")
if os.getenv("FEV_RIPS_DISABLE_FILE_LOG", "0") != "1":
    attach_rotating_file_handler(app.logger, OPERATION_LOG_FILE)
    attach_rotating_file_handler(SECURITY_LOGGER, OPERATION_LOG_FILE)

LOGIN_ATTEMPT_LIMITER = LoginAttemptLimiter(
    max_attempts=OPERATIONAL_SECURITY.login_max_attempts,
    window_seconds=OPERATIONAL_SECURITY.login_window_seconds,
    lockout_seconds=OPERATIONAL_SECURITY.login_lockout_seconds,
)

USUARIOS = load_users(LOCAL_USERS_FILE)

_CSRF_SESSION_KEY = "_csrf_token"
_SAFE_HTTP_METHODS = {"GET", "HEAD", "OPTIONS", "TRACE"}


@app.before_request
def restrict_client_network():
    if not app.config.get("NETWORK_ACCESS_CONTROL_ENABLED", True):
        return None
    remote_address = str(request.remote_addr or "")
    if is_remote_address_allowed(
        remote_address, app.config.get("ALLOWED_CLIENT_NETWORKS", ())
    ):
        return None
    log_security_event(
        SECURITY_LOGGER,
        "network_blocked",
        remote_address=remote_address,
        path=request.path,
    )
    message = "Este computador no pertenece a una red autorizada para usar Prototipo FEV-RIPS."
    if request.path.startswith("/api/") or request.path == "/health":
        return jsonify({"error": "network_not_allowed", "message": message}), 403
    return make_response(
        render_template(
            "error_seguridad.html",
            status_code=403,
            title="Acceso de red no autorizado",
            message=message,
        ),
        403,
    )


@app.before_request
def reject_personal_data_in_query_string():
    sensitive_parameters = sensitive_query_parameter_names(request.args.keys())
    if not sensitive_parameters:
        return None
    log_security_event(
        SECURITY_LOGGER,
        "personal_data_query_blocked",
        path=request.path,
        parameters=",".join(sensitive_parameters),
        username=session.get("usuario") or "anonimo",
    )
    message = (
        "Prototipo FEV-RIPS no permite documentos ni nombres personales en la direccion. "
        "Usa los filtros internos de la pantalla."
    )
    if _request_expects_json():
        return jsonify({"error": "personal_data_in_url", "message": message}), 400
    return make_response(
        render_template(
            "error_seguridad.html",
            status_code=400,
            title="Dato personal bloqueado",
            message=message,
        ),
        400,
    )


def csrf_token() -> str:
    token = str(session.get(_CSRF_SESSION_KEY) or "")
    if not token:
        token = secrets.token_urlsafe(32)
        session[_CSRF_SESSION_KEY] = token
    return token


def _request_expects_json() -> bool:
    return request.path.startswith("/api/") or (
        request.headers.get("X-Requested-With") == "XMLHttpRequest"
    )


@app.before_request
def protect_against_csrf():
    if request.method in _SAFE_HTTP_METHODS or not app.config.get(
        "CSRF_PROTECTION_ENABLED", True
    ):
        return None
    expected = str(session.get(_CSRF_SESSION_KEY) or "")
    received = str(
        request.form.get("csrf_token")
        or request.headers.get("X-CSRFToken")
        or request.headers.get("X-CSRF-Token")
        or ""
    )
    if expected and received and hmac.compare_digest(expected, received):
        return None
    message = "La solicitud venció o no contiene un token CSRF válido. Recarga la página e inténtalo nuevamente."
    if _request_expects_json():
        return jsonify({"error": "csrf_invalid", "message": message}), 400
    return make_response(
        render_template(
            "error_seguridad.html",
            status_code=400,
            title="Solicitud no válida",
            message=message,
        ),
        400,
    )


@app.errorhandler(RequestEntityTooLarge)
def handle_request_too_large(_error):
    max_mb = int(app.config["MAX_CONTENT_LENGTH"]) // (1024 * 1024)
    message = f"La carga supera el límite total permitido de {max_mb} MB."
    if _request_expects_json():
        return jsonify({"error": "upload_too_large", "message": message}), 413
    return make_response(
        render_template(
            "error_seguridad.html",
            status_code=413,
            title="Archivo demasiado grande",
            message=message,
        ),
        413,
    )


@app.after_request
def add_basic_security_headers(response):
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers.setdefault(
        "Permissions-Policy", "camera=(), microphone=(), geolocation=()"
    )
    if request.endpoint != "static":
        response.headers["Cache-Control"] = "no-store"
        response.headers["Pragma"] = "no-cache"
        response.headers["Expires"] = "0"
    return response


@app.errorhandler(Exception)
def handle_unexpected_error(error):
    if isinstance(error, SecurityError):
        log_security_event(
            SECURITY_LOGGER,
            "host_rejected",
            remote_address=request.remote_addr,
            requested_host=request.environ.get("HTTP_HOST", ""),
        )
        return error
    if isinstance(error, HTTPException):
        return error
    if app.debug:
        raise error
    incident_id = uuid.uuid4().hex[:12]
    frames = traceback.extract_tb(error.__traceback__)[-8:]
    trace_locations = ">".join(
        f"{Path(frame.filename).name}:{frame.lineno}:{frame.name}" for frame in frames
    )
    app.logger.error(
        "incident_id=%s exception=%s path=%s user=%s trace=%s",
        incident_id,
        type(error).__name__,
        safe_log_value(request.path),
        safe_log_value(session.get("usuario") or "anonimo"),
        safe_log_value(trace_locations, 800),
    )
    message = f"Ocurrió un error interno. Código de incidente: {incident_id}."
    if _request_expects_json() or request.path == "/health":
        return jsonify(
            {
                "error": "internal_error",
                "incident_id": incident_id,
                "message": message,
            }
        ), 500
    return make_response(
        render_template(
            "error_seguridad.html",
            status_code=500,
            title="Error interno",
            message=message,
        ),
        500,
    )


app.jinja_env.globals["csrf_token"] = csrf_token


def _clear_user_temporary_data(username):
    clear_runtime_state_for_user(username)


def login_requerido(f):
    @wraps(f)
    def decorada(*args, **kwargs):
        if "usuario" not in session:
            flash("Debes iniciar sesion primero.", "warning")
            return redirect(url_for("login"))
        return f(*args, **kwargs)

    return decorada


app.register_blueprint(informe_bp)


@app.post("/portable/elegir-carpeta")
@login_requerido
def elegir_carpeta_portable():
    if session.get("usuario") != "admin" or request.remote_addr not in ("127.0.0.1", "127.0.0.2", "::1"):
        return "Solo el administrador local puede cambiar la carpeta.", 403
    try:
        carpeta = elegir_y_guardar_carpeta()
        if carpeta is not None:
            app.config["ALLOWED_DATA_ROOTS"] = [carpeta]
            flash("Carpeta de facturas actualizada.", "success")
    except (OSError, ValueError, RuntimeError) as exc:
        flash(str(exc), "warning")
    return redirect(url_for("informe_bp.informe_facturas"))


@app.route("/login", methods=["GET", "POST"])
def login():
    if request.method == "POST":
        usuario = str(request.form.get("usuario") or "").strip()
        clave = str(request.form.get("clave") or "")
        remote_address = str(request.remote_addr or "desconocida")
        retry_after = LOGIN_ATTEMPT_LIMITER.retry_after(remote_address, usuario)
        if retry_after:
            log_security_event(
                SECURITY_LOGGER,
                "login_blocked",
                remote_address=remote_address,
                username=usuario,
                retry_after=retry_after,
            )
            minutes = max(1, math.ceil(retry_after / 60))
            flash(
                f"Demasiados intentos de acceso. Intenta nuevamente en {minutes} minuto(s).",
                "danger",
            )
            response = make_response(render_template("login.html"), 429)
            response.headers["Retry-After"] = str(retry_after)
            return response
        if verify_user_password(USUARIOS, usuario, clave):
            LOGIN_ATTEMPT_LIMITER.record_success(remote_address, usuario)
            previous_user = str(session.get("usuario") or "").strip()
            if previous_user:
                _clear_user_temporary_data(previous_user)
            session.clear()
            session.permanent = True
            session["usuario"] = usuario
            log_security_event(
                SECURITY_LOGGER,
                "login_success",
                remote_address=remote_address,
                username=usuario,
            )
            return redirect(url_for("home"))
        retry_after = LOGIN_ATTEMPT_LIMITER.record_failure(remote_address, usuario)
        log_security_event(
            SECURITY_LOGGER,
            "login_failed",
            remote_address=remote_address,
            username=usuario,
            locked=bool(retry_after),
        )
        if retry_after:
            minutes = max(1, math.ceil(retry_after / 60))
            flash(
                f"Demasiados intentos de acceso. Intenta nuevamente en {minutes} minuto(s).",
                "danger",
            )
            response = make_response(render_template("login.html"), 429)
            response.headers["Retry-After"] = str(retry_after)
            return response
        flash("Usuario o contrasena incorrectos.", "danger")
    return render_template("login.html")


@app.route("/logout", methods=["POST"])
def logout():
    username = str(session.get("usuario") or "anonimo")
    remote_address = str(request.remote_addr or "desconocida")
    _clear_user_temporary_data(username)
    session.clear()
    log_security_event(
        SECURITY_LOGGER,
        "logout",
        remote_address=remote_address,
        username=username,
    )
    flash("Sesion cerrada correctamente.", "info")
    response = redirect(url_for("login"))
    response.headers["Clear-Site-Data"] = '"cache", "storage"'
    return response


@app.route("/health")
def health():
    return jsonify({"service": "prototipo-fev-rips-usb", "status": "ok"})


@app.route("/")
@login_requerido
def home():
    return redirect(url_for("informe_bp.informe_facturas"))


@app.route("/manual-rips")
@login_requerido
def manual_rips():
    return render_template("manual_rips.html")
