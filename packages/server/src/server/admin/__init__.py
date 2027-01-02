from server.admin.ops_routes import ops_handlers
from server.admin.routes import admin_handlers as core_admin_handlers

admin_handlers = [*core_admin_handlers, *ops_handlers]

__all__ = ["admin_handlers"]
