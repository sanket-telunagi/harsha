from typing import Any

from litestar import Request, delete, get, put
from litestar.handlers.base import BaseRouteHandler

from server.auth.actor import Actor
from server.auth.guards import require_actor, require_token_scope, web_client_guard
from server.datasets.schemas import DatasetSpec, DatasetSummary
from server.datasets.service import DatasetService

READ_GUARDS = [web_client_guard, require_actor, require_token_scope("datasets.read")]
WRITE_GUARDS = [web_client_guard, require_actor, require_token_scope("datasets.write")]

DATASET_BODY_LIMIT = 8 * 1024 * 1024


def _svc(request: Request[Any, Any, Any]) -> DatasetService:
    return request.app.state.datasets  # type: ignore[no-any-return]


def _actor(request: Request[Any, Any, Any]) -> Actor:
    return request.scope["state"]["actor"]  # type: ignore[no-any-return]


@get("/api/datasets", guards=READ_GUARDS)
async def list_datasets(request: Request[Any, Any, Any]) -> list[DatasetSummary]:
    return _svc(request).list_datasets(_actor(request))


@get("/api/datasets/{dataset_id:str}", guards=READ_GUARDS)
async def get_dataset(request: Request[Any, Any, Any], dataset_id: str) -> DatasetSpec:
    return _svc(request).get_dataset(_actor(request), dataset_id)


@put(
    "/api/datasets",
    guards=WRITE_GUARDS,
    request_max_body_size=DATASET_BODY_LIMIT,
)
async def upsert_dataset(
    request: Request[Any, Any, Any], data: DatasetSpec
) -> DatasetSummary:
    return await _svc(request).upsert_dataset(_actor(request), data)


@delete(
    "/api/datasets/{dataset_id:str}",
    guards=WRITE_GUARDS,
    status_code=204,
)
async def delete_dataset(request: Request[Any, Any, Any], dataset_id: str) -> None:
    await _svc(request).delete_dataset(_actor(request), dataset_id)


dataset_handlers: tuple[BaseRouteHandler, ...] = (
    list_datasets,
    get_dataset,
    upsert_dataset,
    delete_dataset,
)
