"""Backend persistent storage, concurrent capture, and extendable export for Tables."""

from server.tables.routes import table_handlers
from server.tables.service import TableService

__all__ = ["TableService", "table_handlers"]
