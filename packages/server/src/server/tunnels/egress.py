import ipaddress
import re
from typing import Literal

from server.errors import TesterError

AddressClass = Literal["reserved", "loopback", "private", "public"]

_BLOCKED_NETWORKS = tuple(
    ipaddress.ip_network(network)
    for network in (
        "0.0.0.0/8",
        "169.254.0.0/16",
        "100.100.100.200/32",
        "168.63.129.16/32",
        "224.0.0.0/4",
        "240.0.0.0/4",
        "fe80::/10",
        "fd00:ec2::254/128",
        "ff00::/8",
        "::/128",
    )
)
_LOOPBACK_NETWORKS = tuple(
    ipaddress.ip_network(network) for network in ("127.0.0.0/8", "::1/128")
)
_PRIVATE_NETWORKS = tuple(
    ipaddress.ip_network(network)
    for network in (
        "10.0.0.0/8",
        "100.64.0.0/10",
        "172.16.0.0/12",
        "192.0.0.0/24",
        "192.168.0.0/16",
        "198.18.0.0/15",
        "fc00::/7",
    )
)
_NAT64 = ipaddress.ip_network("64:ff9b::/96")
_SIX_TO_FOUR = ipaddress.ip_network("2002::/16")
_BLOCKED_NAMES = frozenset(
    {"metadata", "metadata.google.internal", "metadata.azure.com", "instance-data"}
)
_LOOPBACK_NAMES = frozenset({"localhost", "localhost.localdomain"})
_HOSTNAME = re.compile(
    r"^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))*\.?$"
)


def is_blocked_address(raw: str) -> bool:
    """True for metadata, link-local, multicast, and unspecified addresses."""
    try:
        address = ipaddress.ip_address(normalize_host(raw).split("%", 1)[0])
    except ValueError:
        return False
    if isinstance(address, ipaddress.IPv6Address) and address.ipv4_mapped:
        address = address.ipv4_mapped
    if address == ipaddress.ip_address("255.255.255.255"):
        return True
    return any(address in network for network in _BLOCKED_NETWORKS)


def _embedded_ipv4(
    address: ipaddress.IPv4Address | ipaddress.IPv6Address,
) -> ipaddress.IPv4Address | ipaddress.IPv6Address:
    if isinstance(address, ipaddress.IPv4Address):
        return address
    if address.ipv4_mapped:
        return address.ipv4_mapped
    if address in _NAT64:
        return ipaddress.IPv4Address(int(address) & 0xFFFFFFFF)
    if address.sixtofour:
        return address.sixtofour
    return address


def classify_address(raw: str) -> AddressClass:
    """Classify a resolved IP; unparseable input counts as reserved."""
    try:
        parsed = ipaddress.ip_address(normalize_host(raw).split("%", 1)[0])
    except ValueError:
        return "reserved"
    address = _embedded_ipv4(parsed)
    if address == ipaddress.ip_address("255.255.255.255") or any(
        address in network for network in _BLOCKED_NETWORKS
    ):
        return "reserved"
    if any(address in network for network in _LOOPBACK_NETWORKS):
        return "loopback"
    if any(address in network for network in _PRIVATE_NETWORKS):
        return "private"
    if address.is_reserved or address.is_unspecified or address.is_multicast:
        return "reserved"
    return "public"


def is_blocked_name(raw: str) -> bool:
    return normalize_host(raw).rstrip(".") in _BLOCKED_NAMES


def is_loopback_name(raw: str) -> bool:
    bare = normalize_host(raw).rstrip(".")
    return bare in _LOOPBACK_NAMES or bare.endswith(".localhost")


def _invalid(message: str) -> TesterError:
    return TesterError("tunnel.target_blocked", message, 400, {"targetHost": message})


def normalize_host(raw: str) -> str:
    host = raw.strip().lower()
    if host.startswith("[") and host.endswith("]"):
        host = host[1:-1]
    return host


def validate_target_host(raw: str, *, allow_bastion_loopback: bool) -> str:
    """Return the normalized host, or raise when egress rules forbid it."""
    host = normalize_host(raw)
    if not host:
        raise _invalid("Enter a target host.")
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        address = None

    if address is not None:
        if isinstance(address, ipaddress.IPv6Address) and address.ipv4_mapped:
            address = address.ipv4_mapped
        if any(address in network for network in _BLOCKED_NETWORKS):
            raise _invalid("This address is reserved for metadata or link-local use.")
        if address == ipaddress.ip_address("255.255.255.255"):
            raise _invalid("Broadcast addresses are not allowed.")
        if not allow_bastion_loopback and any(
            address in network for network in _LOOPBACK_NETWORKS
        ):
            raise _invalid("Loopback targets need a platform administrator's approval.")
        return str(address)

    if not _HOSTNAME.match(host):
        raise _invalid("Enter a valid host name or IP address.")
    bare = host.rstrip(".")
    if bare in _BLOCKED_NAMES:
        raise _invalid("Cloud metadata endpoints are not allowed.")
    if bare in _LOOPBACK_NAMES and not allow_bastion_loopback:
        raise _invalid("Loopback targets need a platform administrator's approval.")
    return bare


def validate_hop_host(raw: str) -> str:
    host = normalize_host(raw)
    if not host:
        raise TesterError("tunnel.invalid_request", "Enter a hop host.", 400)
    try:
        return str(ipaddress.ip_address(host))
    except ValueError:
        pass
    if not _HOSTNAME.match(host):
        raise TesterError(
            "tunnel.invalid_request", "Enter a valid hop host name or IP address.", 400
        )
    return host.rstrip(".")
