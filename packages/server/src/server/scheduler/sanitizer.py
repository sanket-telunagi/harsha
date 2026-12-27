from __future__ import annotations

import re

_PATTERNS = [
    # Private keys
    (
        re.compile(
            r"-----BEGIN [A-Z\s]+ PRIVATE KEY-----[\s\S]+?-----END [A-Z\s]+ PRIVATE KEY-----",
            re.IGNORECASE,
        ),
        "[REDACTED_PRIVATE_KEY]",
    ),
    # Bearer tokens
    (
        re.compile(r"Bearer\s+[A-Za-z0-9_\-\.]{12,}", re.IGNORECASE),
        "Bearer [REDACTED_TOKEN]",
    ),
    # JSON / Dict password fields
    (
        re.compile(
            r'("password"|\'password\')\s*:\s*("[^"]*"|\'[^\']*\')', re.IGNORECASE
        ),
        r'\1: "[REDACTED_PASSWORD]"',
    ),
    # URI query or CLI password params
    (
        re.compile(r"(password|secret|token|api_key)=[^\s&]+", re.IGNORECASE),
        r"\1=[REDACTED]",
    ),
    # Database connection strings with credentials (postgres://user:pass@host)
    (
        re.compile(r"([a-z0-9]+://)([^:]+):([^@]+)@", re.IGNORECASE),
        r"\1\2:[REDACTED]@",
    ),
    # Authorization / cookie / API key headers
    (
        re.compile(
            r"(authorization|proxy-authorization|proxy-authenticate|x-api-key|api-key|x-auth-token|x-access-token|set-cookie|cookie):\s*[^\r\n]+",
            re.IGNORECASE,
        ),
        r"\1: [REDACTED]",
    ),
]


def redact_secrets(text: str) -> str:
    if not text:
        return text
    result = text
    for pattern, replacement in _PATTERNS:
        result = pattern.sub(replacement, result)
    return result
