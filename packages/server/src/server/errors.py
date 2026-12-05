import msgspec


def _empty_fields() -> dict[str, str]:
    return {}


class ApiErrorDetail(msgspec.Struct, rename="camel"):
    code: str
    message: str
    request_id: str
    fields: dict[str, str] = msgspec.field(default_factory=_empty_fields)


class ApiErrorEnvelope(msgspec.Struct, rename="camel"):
    error: ApiErrorDetail


class TesterError(Exception):
    def __init__(
        self,
        code: str,
        message: str,
        status_code: int = 400,
        fields: dict[str, str] | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code
        self.fields = fields or {}
