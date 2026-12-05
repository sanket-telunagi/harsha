import json
import logging
from typing import cast

REDACTED_KEYS = frozenset(
    {
        "password",
        "passwordconfirmation",
        "code",
        "recoverycode",
        "setuptoken",
        "token",
        "secret",
        "authorization",
        "cookie",
    }
)


def redact_data(data: object) -> object:
    if isinstance(data, dict):
        mapping = cast(dict[object, object], data)
        return {
            str(key): (
                "[REDACTED]"
                if str(key).lower().replace("_", "").replace("-", "") in REDACTED_KEYS
                else redact_data(value)
            )
            for key, value in mapping.items()
        }
    if isinstance(data, list):
        return [redact_data(item) for item in cast(list[object], data)]
    return data


class RedactingJsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        log_obj: dict[str, object] = {
            "time": int(record.created * 1000),
            "level": record.levelname,
            "message": record.getMessage(),
        }
        request_id = getattr(record, "request_id", None)
        if isinstance(request_id, str):
            log_obj["request_id"] = request_id
        extra = getattr(record, "extra", None)
        if isinstance(extra, dict):
            log_obj["extra"] = redact_data(cast(dict[object, object], extra))
        return json.dumps(log_obj)
