import contextlib
import os
from pathlib import Path
from typing import Any, Literal

import msgspec

from server.paths import get_config_path, get_data_dir

TotpMode = Literal["all", "admin", "off"]


def normalize_totp_mode(value: str | None) -> TotpMode:
    if not value:
        return "all"
    cleaned = value.lower().strip().replace("-", "_")
    if cleaned in ("off", "disabled", "disable", "none", "false", "0"):
        return "off"
    if cleaned in ("admin", "admin_only", "admins"):
        return "admin"
    return "all"


class MailSettings(msgspec.Struct, rename="camel", frozen=True):
    host: str = ""
    port: int = 587
    username: str = ""
    password: str = ""
    sender: str = ""
    tls: bool = True


class Argon2Settings(msgspec.Struct, rename="camel", frozen=True):
    time_cost: int = 2
    memory_cost_kib: int = 19 * 1024  # 19 MiB
    parallelism: int = 1


class PluginLinkSettings(msgspec.Struct, rename="camel", frozen=True):
    path: str
    id: str | None = None
    enabled: bool = True
    dev_ui_url: str | None = None
    env: dict[str, str] = msgspec.field(default_factory=dict)


class PluginsSettings(msgspec.Struct, rename="camel"):
    search_paths: list[str] = msgspec.field(default_factory=list)
    internal_lib_paths: list[str] = msgspec.field(default_factory=list)
    external_lib_paths: list[str] = msgspec.field(default_factory=list)
    disabled: list[str] = msgspec.field(default_factory=list)
    links: list[PluginLinkSettings] = msgspec.field(default_factory=list)


class IdeSettings(msgspec.Struct, rename="camel"):
    shell_mode: Literal["admin", "all", "off"] = "admin"
    max_projects_per_user: int = 50
    allow_external_libs_for_user_plugins: bool = True
    allow_user_plugin_deploy: bool = True
    task_timeout_seconds: int = 120


class Settings(msgspec.Struct, rename="camel"):
    host: str = "127.0.0.1"
    port: int = 8787
    origin: str = "http://127.0.0.1:5173"
    cookie_secure: bool = False
    dev_mode: bool = False
    totp_disabled: bool = False
    totp_mode: str = "all"
    mcp_allow_remote: bool = True
    allowed_origins: list[str] = msgspec.field(default_factory=list)
    mail: MailSettings | None = None
    argon2: Argon2Settings = Argon2Settings()
    plugins: PluginsSettings = msgspec.field(default_factory=PluginsSettings)
    ide: IdeSettings = msgspec.field(default_factory=IdeSettings)

    @property
    def resolved_totp_mode(self) -> TotpMode:
        if self.totp_disabled:
            return "off"
        return normalize_totp_mode(self.totp_mode)


def internal_api_host(host: str | None) -> str:
    """Return the connectable host component for internal server-to-server URLs."""
    cleaned = (host or "").strip()
    if cleaned in ("", "0.0.0.0", "::", "127.0.0.1", "localhost"):
        return "127.0.0.1"
    if cleaned == "::1":
        return "[::1]"
    if ":" in cleaned and not cleaned.startswith("["):
        return f"[{cleaned}]"
    return cleaned


def internal_api_url(settings: Settings | None = None, *, port: int | None = None) -> str:
    """Return the local HTTP base URL for internal server-to-server calls."""
    resolved = settings if settings is not None else load_settings()
    host_part = internal_api_host(resolved.host)
    resolved_port = port if port is not None else resolved.port
    return f"http://{host_part}:{resolved_port}"


def api_url_from_scope(scope: Any) -> str:
    """Resolve the active server API URL from an ASGI scope or loaded settings."""
    app = scope.get("app") if isinstance(scope, dict) else getattr(scope, "app", None)
    settings = getattr(getattr(app, "state", None), "settings", None) if app is not None else None
    server_info = scope.get("server") if isinstance(scope, dict) else None
    scoped_port: int | None = None
    if (
        isinstance(server_info, (tuple, list))
        and len(server_info) >= 2
        and isinstance(server_info[1], (int, str))
        and server_info[1]
    ):
        with contextlib.suppress(ValueError):
            scoped_port = int(server_info[1])
    if isinstance(settings, Settings):
        return internal_api_url(settings, port=scoped_port)
    if scoped_port is not None:
        return internal_api_url(load_settings(), port=scoped_port)
    return internal_api_url()


def effective_origin(settings: Settings) -> str:
    """Return the browser-facing origin, deriving from host/port when still at dev default."""
    if settings.origin and settings.origin != "http://127.0.0.1:5173":
        return settings.origin
    return f"http://{internal_api_host(settings.host)}:{settings.port}"


def load_dotenv_if_present() -> None:
    """Loads key-value pairs from .env inside the trusted data dir if not already set."""
    env_file = get_data_dir() / ".env"
    if env_file.is_file():
        try:
            for line in env_file.read_text(encoding="utf-8").splitlines():
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, val = line.split("=", 1)
                key = key.strip()
                val = val.strip().strip("'").strip('"')
                if key and key not in os.environ:
                    os.environ[key] = val
        except Exception:
            pass


def get_persisted_totp_mode(db_path: Path | None = None) -> TotpMode | None:
    from server.paths import get_db_path

    path = db_path or get_db_path()
    if not path.is_file():
        return None
    try:
        import apsw

        conn = apsw.Connection(str(path), flags=apsw.SQLITE_OPEN_READONLY)
        try:
            cursor = conn.cursor()
            cursor.execute(
                "SELECT value FROM platform_settings WHERE key = 'totp_mode'"
            )
            row = cursor.fetchone()
            if row and row[0]:
                return normalize_totp_mode(str(row[0]))
        finally:
            conn.close()
    except Exception:
        pass
    return None


def persist_totp_mode(
    mode: str, db_path: Path | None = None, config_path: Path | None = None
) -> None:
    import time

    from server.paths import get_config_path, get_db_path

    resolved = normalize_totp_mode(mode)
    path = db_path or get_db_path()
    if path.is_file():
        try:
            import apsw

            conn = apsw.Connection(str(path))
            try:
                cursor = conn.cursor()
                now = int(time.time() * 1000)
                cursor.execute(
                    """
                    INSERT INTO platform_settings (key, value, updated_at)
                    VALUES ('totp_mode', ?, ?)
                    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
                    """,
                    (resolved, now),
                )
            finally:
                conn.close()
        except Exception:
            pass

    c_path = config_path or get_config_path()
    if c_path.is_file():
        try:
            import re

            content = c_path.read_text(encoding="utf-8")
            if re.search(r"^(totp_mode|totpMode)\s*=", content, re.MULTILINE):
                new_content = re.sub(
                    r"^(totp_mode|totpMode)\s*=.*$",
                    f'totp_mode = "{resolved}"',
                    content,
                    flags=re.MULTILINE,
                )
            else:
                # Top-level TOML key must precede any [section] header
                new_content = f'totp_mode = "{resolved}"\n' + content.lstrip("\n")
            c_path.write_text(new_content, encoding="utf-8")
        except Exception:
            pass


def _snake_to_camel(key: str) -> str:
    if "_" not in key:
        return key
    parts = key.split("_")
    return parts[0] + "".join(p.capitalize() for p in parts[1:])


def _normalize_toml_keys(obj: object, *, preserve_dict_keys: bool = False) -> object:
    if isinstance(obj, dict):
        out: dict[str, object] = {}
        for k, v in obj.items():
            key_str = str(k)
            target_key = key_str if preserve_dict_keys else _snake_to_camel(key_str)
            out[target_key] = _normalize_toml_keys(
                v, preserve_dict_keys=(target_key == "env")
            )
        return out
    if isinstance(obj, list):
        return [
            _normalize_toml_keys(item, preserve_dict_keys=preserve_dict_keys)
            for item in obj
        ]
    return obj


def load_settings(config_path: Path | None = None) -> Settings:
    load_dotenv_if_present()

    path = config_path or get_config_path()
    if path.exists():
        try:
            raw_bytes = path.read_bytes().removeprefix(b"\xef\xbb\xbf")
            raw = msgspec.toml.decode(raw_bytes)
            if isinstance(raw, dict):
                normalized = _normalize_toml_keys(raw)
                settings = msgspec.convert(normalized, Settings)
            else:
                settings = msgspec.toml.decode(raw_bytes, type=Settings)
        except (msgspec.DecodeError, msgspec.ValidationError) as error:
            raise RuntimeError(
                f"Invalid Tester configuration at {path}: {error}"
            ) from error
    else:
        settings = Settings()

    # Environment variable overrides
    host_env = os.environ.get("HARSHA_HOST") or os.environ.get("TESTER_HOST")
    if host_env:
        settings.host = host_env.strip()
    port_env = os.environ.get("HARSHA_PORT") or os.environ.get("TESTER_PORT")
    if port_env:
        with contextlib.suppress(ValueError):
            settings.port = int(port_env.strip())
    origin_env = os.environ.get("HARSHA_ORIGIN") or os.environ.get("TESTER_ORIGIN")
    if origin_env:
        settings.origin = origin_env.strip()
    allowed_env = os.environ.get("HARSHA_ALLOWED_ORIGINS") or os.environ.get(
        "TESTER_ALLOWED_ORIGINS"
    )
    if allowed_env:
        origins = [o.strip() for o in allowed_env.split(",") if o.strip()]
        settings.allowed_origins.extend(origins)
    cookie_env = os.environ.get("HARSHA_COOKIE_SECURE") or os.environ.get(
        "TESTER_COOKIE_SECURE"
    )
    if cookie_env:
        settings.cookie_secure = cookie_env.strip().lower() in (
            "1",
            "true",
            "yes",
            "on",
        )
    dev_env = os.environ.get("HARSHA_DEV_MODE") or os.environ.get("TESTER_DEV_MODE")
    if dev_env:
        settings.dev_mode = dev_env.strip().lower() in (
            "1",
            "true",
            "yes",
            "on",
        )
    mcp_remote_env = os.environ.get("HARSHA_MCP_ALLOW_REMOTE") or os.environ.get(
        "TESTER_MCP_ALLOW_REMOTE"
    )
    if mcp_remote_env:
        settings.mcp_allow_remote = mcp_remote_env.strip().lower() in (
            "1",
            "true",
            "yes",
            "on",
        )

    env_mode = (
        os.environ.get("HARSHA_TOTP_MODE")
        or os.environ.get("TESTER_TOTP_MODE")
        or os.environ.get("HARSHA_TOTP")
        or os.environ.get("TESTER_TOTP")
    )
    if env_mode:
        settings.totp_mode = normalize_totp_mode(env_mode)
        persist_totp_mode(settings.totp_mode, config_path=path)
    else:
        persisted_mode = get_persisted_totp_mode()
        if persisted_mode:
            settings.totp_mode = persisted_mode

    if settings.resolved_totp_mode == "off":
        settings.totp_disabled = True
    else:
        settings.totp_disabled = False
    return settings
