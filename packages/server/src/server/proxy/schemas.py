import msgspec


class ProxyHeader(msgspec.Struct, frozen=True):
    name: str
    value: str


class ProxyRequest(
    msgspec.Struct, rename="camel", forbid_unknown_fields=True, kw_only=True
):
    url: str
    method: str = "GET"
    headers: list[ProxyHeader] = []
    body_base64: str | None = None
    body_base64_snake: str | None = msgspec.field(name="body_base64", default=None)
    timeout_seconds: float = 30.0
    timeout_seconds_snake: float | None = msgspec.field(
        name="timeout_seconds", default=None
    )
    follow_redirects: bool = True
    follow_redirects_snake: bool | None = msgspec.field(
        name="follow_redirects", default=None
    )
    tls_verify: bool = True
    tls_verify_snake: bool | None = msgspec.field(name="tls_verify", default=None)
    tunnel_target_id: str | None = None
    tunnel_target_id_snake: str | None = msgspec.field(
        name="tunnel_target_id", default=None
    )
    tunnel_id: str | None = None
    tunnel_id_snake: str | None = msgspec.field(name="tunnel_id", default=None)
    workspace_id: str | None = None
    workspace_id_snake: str | None = msgspec.field(name="workspace_id", default=None)
    operation_key: str | None = None
    operation_key_snake: str | None = msgspec.field(name="operation_key", default=None)
    operation_label: str | None = None
    operation_label_snake: str | None = msgspec.field(
        name="operation_label", default=None
    )

    def __post_init__(self) -> None:
        if self.body_base64 is None and self.body_base64_snake is not None:
            self.body_base64 = self.body_base64_snake
        if self.timeout_seconds == 30.0 and self.timeout_seconds_snake is not None:
            self.timeout_seconds = self.timeout_seconds_snake
        if self.follow_redirects is True and self.follow_redirects_snake is not None:
            self.follow_redirects = self.follow_redirects_snake
        if self.tls_verify is True and self.tls_verify_snake is not None:
            self.tls_verify = self.tls_verify_snake
        if self.tunnel_target_id is None and self.tunnel_target_id_snake is not None:
            self.tunnel_target_id = self.tunnel_target_id_snake
        if self.tunnel_id is None and self.tunnel_id_snake is not None:
            self.tunnel_id = self.tunnel_id_snake
        if self.workspace_id is None and self.workspace_id_snake is not None:
            self.workspace_id = self.workspace_id_snake
        if self.operation_key is None and self.operation_key_snake is not None:
            self.operation_key = self.operation_key_snake
        if self.operation_label is None and self.operation_label_snake is not None:
            self.operation_label = self.operation_label_snake


class ProxyResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    status: int
    status_text: str
    headers: list[ProxyHeader]
    body_base64: str
    url: str
    redirected: bool
    duration_ms: int
    size_bytes: int
    tunnel_target_id: str | None = None
    tunnel_id: str | None = None
    history_id: str | None = None


class ExchangeRecord(msgspec.Struct, frozen=True, kw_only=True):
    """One relayed request, handed to the history recorder."""

    workspace_id: str
    operation_key: str | None
    label: str | None
    method: str
    url: str
    tunnel_target_id: str | None
    tunnel_id: str | None = None
    request_headers: list[tuple[str, str]]
    request_body: bytes | None
    status: int | None = None
    error_code: str | None = None
    error_message: str | None = None
    duration_ms: int = 0
    response_headers: list[tuple[str, str]] = []
    response_body: bytes | None = None


class ProxyPolicyResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    allow_private_networks: bool
    allow_loopback: bool
    max_request_bytes: int
    max_response_bytes: int
    max_timeout_seconds: int
