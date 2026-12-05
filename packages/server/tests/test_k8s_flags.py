"""End-to-end tests for the Kubernetes ConfigMap Flag Manager backend."""

from __future__ import annotations

import json
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlsplit

import pytest
import seed
from litestar.testing import TestClient

from server.app import create_app
from server.custom_tools import packages
from server.k8s_flags.service import normalize_k8s_url
from server.paths import get_data_dir

WEB_HEADERS = {
    "origin": "http://127.0.0.1:5173",
    "x-tester-client": "web",
    "content-type": "application/json",
}
BASE = "/api/k8s-flags"


class _ClusterState:
    def __init__(self) -> None:
        self.cm_rv = "101"
        self.cm_yaml = "features:\n  checkoutV2: false # toggle me\n  maxRetries: 3\n"
        self.dep_generation = 1
        self.dep_restarted_at: str | None = None
        self.pod_polls = 0
        self.accept_headers: list[str] = []
        self.dashboard_logins = 0
        self.force_401_once = False


class _MockK8sApiHandler(BaseHTTPRequestHandler):
    state: _ClusterState

    def log_message(self, format: str, *args: Any) -> None:
        pass

    def _send(self, status: int, body: Any) -> None:
        raw = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _read_json(self) -> dict[str, Any]:
        n = int(self.headers.get("content-length") or 0)
        return json.loads(self.rfile.read(n).decode("utf-8")) if n else {}

    def do_GET(self) -> None:
        if self.headers.get("authorization") != "Bearer test-k8s-token":
            self._send(401, {"kind": "Status", "message": "Unauthorized"})
            return

        parts = urlsplit(self.path)
        qs = parse_qs(parts.query)
        accept = self.headers.get("accept", "")

        if parts.path == "/api/v1/namespaces":
            self.state.accept_headers.append(accept)
            self._send(
                200,
                {
                    "kind": "PartialObjectMetadataList",
                    "items": [
                        {"metadata": {"name": "default"}},
                        {"metadata": {"name": "payments"}},
                    ],
                },
            )
            return

        if parts.path == "/api/v1/namespaces/payments/configmaps":
            self.state.accept_headers.append(accept)
            # Metadata-only response (no .data!)
            self._send(
                200,
                {
                    "kind": "PartialObjectMetadataList",
                    "items": [
                        {
                            "metadata": {
                                "name": "payments-flags",
                                "namespace": "payments",
                                "resourceVersion": self.state.cm_rv,
                            }
                        },
                        {
                            "metadata": {
                                "name": "auth-settings",
                                "namespace": "payments",
                                "resourceVersion": "55",
                            }
                        },
                    ],
                },
            )
            return

        if parts.path == "/api/v1/namespaces/payments/configmaps/payments-flags":
            self._send(
                200,
                {
                    "kind": "ConfigMap",
                    "metadata": {
                        "name": "payments-flags",
                        "namespace": "payments",
                        "resourceVersion": self.state.cm_rv,
                    },
                    "data": {
                        "application.yaml": self.state.cm_yaml,
                        "SIMPLE_FLAG": "false",
                    },
                },
            )
            return

        if parts.path == "/apis/apps/v1/namespaces/payments/deployments":
            self._send(
                200,
                {
                    "kind": "DeploymentList",
                    "items": [
                        {
                            "metadata": {
                                "name": "payments-api",
                                "generation": self.state.dep_generation,
                            },
                            "spec": {
                                "replicas": 2,
                                "selector": {"matchLabels": {"app": "payments-api"}},
                                "template": {
                                    "metadata": {
                                        "annotations": (
                                            {
                                                "kubectl.kubernetes.io/restartedAt": self.state.dep_restarted_at
                                            }
                                            if self.state.dep_restarted_at
                                            else {}
                                        )
                                    },
                                    "spec": {
                                        "volumes": [
                                            {
                                                "name": "cfg",
                                                "configMap": {"name": "payments-flags"},
                                            }
                                        ],
                                        "containers": [{"name": "api"}],
                                    },
                                },
                            },
                            "status": {
                                "observedGeneration": self.state.dep_generation,
                                "replicas": 2,
                                "updatedReplicas": 2,
                                "readyReplicas": 2,
                                "availableReplicas": 2,
                            },
                        }
                    ],
                },
            )
            return

        if parts.path == "/apis/apps/v1/namespaces/payments/statefulsets":
            self._send(200, {"kind": "StatefulSetList", "items": []})
            return

        if parts.path == "/apis/apps/v1/namespaces/payments/daemonsets":
            self._send(200, {"kind": "DaemonSetList", "items": []})
            return

        if parts.path == "/api/v1/namespaces/payments/deployments/payments-api" or (
            parts.path == "/apis/apps/v1/namespaces/payments/deployments/payments-api"
        ):
            ready_count = 2 if self.state.pod_polls >= 1 else 1
            self._send(
                200,
                {
                    "metadata": {
                        "name": "payments-api",
                        "generation": self.state.dep_generation,
                    },
                    "spec": {
                        "replicas": 2,
                        "selector": {"matchLabels": {"app": "payments-api"}},
                        "template": {
                            "metadata": {
                                "annotations": (
                                    {
                                        "kubectl.kubernetes.io/restartedAt": self.state.dep_restarted_at
                                    }
                                    if self.state.dep_restarted_at
                                    else {}
                                )
                            }
                        },
                    },
                    "status": {
                        "observedGeneration": self.state.dep_generation,
                        "replicas": 2,
                        "updatedReplicas": ready_count,
                        "readyReplicas": ready_count,
                        "availableReplicas": ready_count,
                    },
                },
            )
            return

        if parts.path == "/api/v1/namespaces/payments/pods":
            assert qs.get("labelSelector") == ["app=payments-api"]
            self.state.pod_polls += 1
            all_up = self.state.pod_polls >= 2
            pods = [
                {
                    "metadata": {"name": "payments-api-new-1"},
                    "status": {
                        "phase": "Running",
                        "podIP": "10.0.1.10",
                        "containerStatuses": [{"ready": True, "restartCount": 0}],
                    },
                },
                {
                    "metadata": {"name": "payments-api-new-2"},
                    "status": {
                        "phase": "Running" if all_up else "Pending",
                        "podIP": "10.0.1.11" if all_up else None,
                        "containerStatuses": [
                            {
                                "ready": all_up,
                                "restartCount": 0,
                                "state": {}
                                if all_up
                                else {"waiting": {"reason": "ContainerCreating"}},
                            }
                        ],
                    },
                },
            ]
            self._send(200, {"kind": "PodList", "items": pods})
            return

        self._send(404, {"kind": "Status", "message": f"Not found: {parts.path}"})

    def do_PATCH(self) -> None:
        if self.headers.get("authorization") != "Bearer test-k8s-token":
            self._send(401, {"kind": "Status", "message": "Unauthorized"})
            return
        parts = urlsplit(self.path)
        body = self._read_json()

        if parts.path == "/api/v1/namespaces/payments/configmaps/payments-flags":
            req_rv = (body.get("metadata") or {}).get("resourceVersion")
            if req_rv and req_rv != self.state.cm_rv:
                self._send(
                    409, {"kind": "Status", "message": "resourceVersion mismatch"}
                )
                return
            for k, v in (body.get("data") or {}).items():
                if k == "application.yaml":
                    self.state.cm_yaml = v
            self.state.cm_rv = str(int(self.state.cm_rv) + 1)
            self._send(
                200,
                {
                    "metadata": {
                        "name": "payments-flags",
                        "namespace": "payments",
                        "resourceVersion": self.state.cm_rv,
                    }
                },
            )
            return

        if parts.path == "/apis/apps/v1/namespaces/payments/deployments/payments-api":
            ann = (
                ((body.get("spec") or {}).get("template") or {})
                .get("metadata", {})
                .get("annotations", {})
            )
            self.state.dep_restarted_at = ann.get("kubectl.kubernetes.io/restartedAt")
            self.state.dep_generation += 1
            self._send(
                200,
                {
                    "metadata": {
                        "name": "payments-api",
                        "generation": self.state.dep_generation,
                    },
                    "spec": {
                        "replicas": 2,
                        "selector": {"matchLabels": {"app": "payments-api"}},
                        "template": {"metadata": {"annotations": ann}},
                    },
                    "status": {
                        "observedGeneration": self.state.dep_generation,
                        "replicas": 2,
                        "updatedReplicas": 1,
                        "readyReplicas": 1,
                        "availableReplicas": 1,
                    },
                },
            )
            return

        self._send(404, {"kind": "Status", "message": "Not found"})


class _MockDashboardHandler(BaseHTTPRequestHandler):
    state: _ClusterState

    def log_message(self, format: str, *args: Any) -> None:
        pass

    def _send(self, status: int, body: Any) -> None:
        raw = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _read_json(self) -> dict[str, Any]:
        n = int(self.headers.get("content-length") or 0)
        return json.loads(self.rfile.read(n).decode("utf-8")) if n else {}

    def do_GET(self) -> None:
        parts = urlsplit(self.path)
        if parts.path == "/api/v1/csrftoken/login":
            self._send(200, {"token": "csrf-tok-1"})
            return
        if parts.path == "/api/v1/csrftoken/app":
            self._send(200, {"token": "csrf-app-1"})
            return

        jwe = self.headers.get("jwetoken")
        if jwe != "jwe-valid":
            self._send(401, {"error": "invalid jwe"})
            return
        if self.state.force_401_once:
            self.state.force_401_once = False
            self._send(401, {"error": "expired jwe"})
            return

        if parts.path == "/api/v1/namespace":
            self._send(200, {"namespaces": [{"objectMeta": {"name": "prod"}}]})
            return
        if parts.path == "/api/v1/configmap/prod":
            self._send(
                200,
                {
                    "items": [
                        {
                            "objectMeta": {
                                "name": "feature-flags",
                                "namespace": "prod",
                                "resourceVersion": self.state.cm_rv,
                            }
                        }
                    ]
                },
            )
            return
        if parts.path == "/api/v1/_raw/configmap/namespace/prod/name/feature-flags":
            self._send(
                200,
                {
                    "metadata": {
                        "name": "feature-flags",
                        "namespace": "prod",
                        "resourceVersion": self.state.cm_rv,
                    },
                    "data": {"flags.yaml": self.state.cm_yaml},
                },
            )
            return
        if parts.path in (
            "/api/v1/deployment/prod",
            "/api/v1/statefulset/prod",
            "/api/v1/daemonset/prod",
        ):
            if parts.path == "/api/v1/deployment/prod":
                self._send(200, {"deployments": [{"objectMeta": {"name": "web-app"}}]})
            else:
                self._send(200, {"items": []})
            return
        if parts.path == "/api/v1/_raw/deployment/namespace/prod/name/web-app":
            self._send(
                200,
                {
                    "metadata": {
                        "name": "web-app",
                        "generation": self.state.dep_generation,
                    },
                    "spec": {
                        "replicas": 1,
                        "selector": {"matchLabels": {"app": "web-app"}},
                        "template": {
                            "metadata": {"annotations": {}},
                            "spec": {
                                "volumes": [
                                    {
                                        "name": "flags",
                                        "configMap": {"name": "feature-flags"},
                                    }
                                ],
                                "containers": [{"name": "web"}],
                            },
                        },
                    },
                    "status": {
                        "observedGeneration": self.state.dep_generation,
                        "replicas": 1,
                        "updatedReplicas": 1,
                        "readyReplicas": 1,
                        "availableReplicas": 1,
                    },
                },
            )
            return
        if parts.path == "/api/v1/deployment/prod/web-app":
            self._send(
                200,
                {
                    "podList": {
                        "pods": [
                            {
                                "objectMeta": {"name": "web-app-xyz"},
                                "status": "Running",
                                "restartCount": 0,
                                "podIP": "10.0.2.5",
                            }
                        ]
                    }
                },
            )
            return
        self._send(404, {"error": f"Not found: {parts.path}"})

    def do_POST(self) -> None:
        parts = urlsplit(self.path)
        if parts.path == "/api/v1/login":
            if self.headers.get("x-csrf-token") != "csrf-tok-1":
                self._send(403, {"error": "missing csrf"})
                return
            body = self._read_json()
            if body.get("token") != "dash-secret-token":
                self._send(401, {"error": "bad token"})
                return
            self.state.dashboard_logins += 1
            self._send(200, {"jweToken": "jwe-valid"})
            return
        self._send(404, {"error": "not found"})

    def do_PUT(self) -> None:
        parts = urlsplit(self.path)
        if (
            self.headers.get("jwetoken") != "jwe-valid"
            or self.headers.get("x-csrf-token") != "csrf-app-1"
        ):
            self._send(403, {"error": "forbidden"})
            return
        body = self._read_json()
        if parts.path == "/api/v1/_raw/configmap/namespace/prod/name/feature-flags":
            self.state.cm_yaml = (body.get("data") or {}).get("flags.yaml", "")
            self.state.cm_rv = str(int(self.state.cm_rv) + 1)
            self._send(
                200,
                {
                    "metadata": {
                        "name": "feature-flags",
                        "resourceVersion": self.state.cm_rv,
                    }
                },
            )
            return
        if parts.path == "/api/v1/_raw/deployment/namespace/prod/name/web-app":
            self.state.dep_generation += 1
            body.setdefault("metadata", {})["generation"] = self.state.dep_generation
            self._send(200, body)
            return
        self._send(404, {"error": "not found"})


@pytest.fixture()
def env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[dict[str, Any]]:
    data_dir = tmp_path / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    (data_dir / "tester.toml").write_text("devMode = true\n", encoding="utf-8")
    monkeypatch.setenv("TESTER_DATA_DIR", str(data_dir))
    monkeypatch.setenv("TESTER_DATA_KEY_FILE", str(tmp_path / "data.key"))
    alice = seed.person("alice@example.com")

    api_state = _ClusterState()

    class ApiHandler(_MockK8sApiHandler):
        state = api_state

    api_srv = ThreadingHTTPServer(("127.0.0.1", 0), ApiHandler)
    api_thread = threading.Thread(target=api_srv.serve_forever, daemon=True)
    api_thread.start()

    dash_state = _ClusterState()

    class DashHandler(_MockDashboardHandler):
        state = dash_state

    dash_srv = ThreadingHTTPServer(("127.0.0.1", 0), DashHandler)
    dash_thread = threading.Thread(target=dash_srv.serve_forever, daemon=True)
    dash_thread.start()

    try:
        yield {
            "session": alice.session,
            "api_url": f"http://127.0.0.1:{api_srv.server_port}",
            "dash_url": f"http://127.0.0.1:{dash_srv.server_port}",
            "api_state": api_state,
            "dash_state": dash_state,
        }
    finally:
        api_srv.shutdown()
        api_srv.server_close()
        dash_srv.shutdown()
        dash_srv.server_close()


def test_normalize_k8s_url_extracts_dashboard_namespace_hint() -> None:
    target, base_path, ns_hint = normalize_k8s_url(
        "https://k8s-dash.internal:8443/#/workloads?namespace=payments"
    )
    assert target.host == "k8s-dash.internal"
    assert target.port == 8443
    assert base_path == ""
    assert ns_hint == "payments"


def test_apiserver_full_workflow_metadata_only_patch_restart_and_pod_monitor(
    env: dict[str, Any],
) -> None:
    api_state: _ClusterState = env["api_state"]
    base_payload = {
        "url": env["api_url"],
        "token": "test-k8s-token",
        "namespace": "payments",
        "apiMode": "auto",
        "tlsVerify": True,
    }

    with TestClient(app=create_app()) as client:
        client.cookies.set("tester_session", env["session"])

        # 1. Connect (auto-detects apiserver + metadata-only namespace list)
        r_conn = client.post(f"{BASE}/connect", json=base_payload, headers=WEB_HEADERS)
        assert r_conn.status_code == 200, r_conn.text
        conn_body = r_conn.json()
        assert conn_body["resolvedMode"] == "apiserver"
        assert conn_body["namespaces"] == ["default", "payments"]

        # 2. List ConfigMaps using PartialObjectMetadataList
        r_list = client.post(
            f"{BASE}/configmaps",
            json={**base_payload, "search": "pay"},
            headers=WEB_HEADERS,
        )
        assert r_list.status_code == 200, r_list.text
        list_body = r_list.json()
        assert list_body["metadataOnly"] is True
        assert [i["name"] for i in list_body["items"]] == ["payments-flags"]
        assert any("PartialObjectMetadataList" in h for h in api_state.accept_headers)

        # 3. Get single ConfigMap + linked workloads
        r_cm = client.post(
            f"{BASE}/configmap",
            json={**base_payload, "name": "payments-flags"},
            headers=WEB_HEADERS,
        )
        assert r_cm.status_code == 200, r_cm.text
        cm_body = r_cm.json()
        assert cm_body["notModified"] is False
        assert cm_body["resourceVersion"] == "101"
        assert "application.yaml" in cm_body["data"]
        assert len(cm_body["linkedWorkloads"]) == 1
        assert cm_body["linkedWorkloads"][0]["name"] == "payments-api"

        # 4. Conditional fetch with knownResourceVersion returns notModified=True
        r_cached = client.post(
            f"{BASE}/configmap",
            json={
                **base_payload,
                "name": "payments-flags",
                "knownResourceVersion": "101",
            },
            headers=WEB_HEADERS,
        )
        assert r_cached.status_code == 200
        assert r_cached.json()["notModified"] is True
        assert r_cached.json()["data"] == {}

        # 5. Stale resourceVersion returns 409 Conflict
        r_conflict = client.post(
            f"{BASE}/apply",
            json={
                **base_payload,
                "name": "payments-flags",
                "key": "application.yaml",
                "value": "features:\n  checkoutV2: true\n",
                "resourceVersion": "99",
                "autoRestart": False,
                "workloads": [],
            },
            headers=WEB_HEADERS,
        )
        assert r_conflict.status_code == 409

        # 6. Valid update + auto-restart
        new_yaml = "features:\n  checkoutV2: true # toggle me\n  maxRetries: 3\n"
        r_apply = client.post(
            f"{BASE}/apply",
            json={
                **base_payload,
                "name": "payments-flags",
                "key": "application.yaml",
                "value": new_yaml,
                "resourceVersion": "101",
                "autoRestart": True,
                "workloads": [{"kind": "Deployment", "name": "payments-api"}],
            },
            headers=WEB_HEADERS,
        )
        assert r_apply.status_code == 200, r_apply.text
        apply_body = r_apply.json()
        assert apply_body["resourceVersion"] == "102"
        assert len(apply_body["restartedWorkloads"]) == 1
        assert apply_body["restartedWorkloads"][0]["error"] is None
        assert api_state.dep_restarted_at is not None

        # 7. Poll rollout status: 1st poll pending, 2nd poll allReady=True
        r_poll1 = client.post(
            f"{BASE}/rollout-status",
            json={
                **base_payload,
                "workloads": [{"kind": "Deployment", "name": "payments-api"}],
            },
            headers=WEB_HEADERS,
        )
        assert r_poll1.status_code == 200, r_poll1.text
        assert r_poll1.json()["allReady"] is False

        r_poll2 = client.post(
            f"{BASE}/rollout-status",
            json={
                **base_payload,
                "workloads": [{"kind": "Deployment", "name": "payments-api"}],
            },
            headers=WEB_HEADERS,
        )
        assert r_poll2.status_code == 200, r_poll2.text
        poll2_body = r_poll2.json()
        assert poll2_body["allReady"] is True
        assert poll2_body["summary"]["ready"] == 2

        # 8. Disconnect releases warm pool
        r_disc = client.post(
            f"{BASE}/disconnect",
            json={"url": env["api_url"]},
            headers=WEB_HEADERS,
        )
        assert r_disc.status_code == 200
        assert r_disc.json()["closedPools"] >= 1


def test_dashboard_mode_login_jwe_cache_update_and_rollout(env: dict[str, Any]) -> None:
    dash_state: _ClusterState = env["dash_state"]
    base_payload = {
        "url": f"{env['dash_url']}/#/workloads?namespace=prod",
        "token": "dash-secret-token",
        "namespace": "default",
        "apiMode": "auto",
        "tlsVerify": True,
    }

    with TestClient(app=create_app()) as client:
        client.cookies.set("tester_session", env["session"])

        r_conn = client.post(f"{BASE}/connect", json=base_payload, headers=WEB_HEADERS)
        assert r_conn.status_code == 200, r_conn.text
        conn_body = r_conn.json()
        assert conn_body["resolvedMode"] == "dashboard"
        assert conn_body["detectedNamespace"] == "prod"

        prod_payload = {**base_payload, "namespace": "prod"}
        r_cm = client.post(
            f"{BASE}/configmap",
            json={**prod_payload, "name": "feature-flags"},
            headers=WEB_HEADERS,
        )
        assert r_cm.status_code == 200, r_cm.text
        assert r_cm.json()["linkedWorkloads"][0]["name"] == "web-app"

        # Force 401 once to prove automatic JWE refresh
        dash_state.force_401_once = True
        r_apply = client.post(
            f"{BASE}/apply",
            json={
                **prod_payload,
                "name": "feature-flags",
                "key": "flags.yaml",
                "value": "features:\n  checkoutV2: true\n",
                "resourceVersion": "101",
                "autoRestart": True,
                "workloads": [{"kind": "Deployment", "name": "web-app"}],
            },
            headers=WEB_HEADERS,
        )
        assert r_apply.status_code == 200, r_apply.text
        assert dash_state.dashboard_logins >= 2

        r_rollout = client.post(
            f"{BASE}/rollout-status",
            json={
                **prod_payload,
                "workloads": [{"kind": "Deployment", "name": "web-app"}],
            },
            headers=WEB_HEADERS,
        )
        assert r_rollout.status_code == 200, r_rollout.text
        assert r_rollout.json()["allReady"] is True


def test_blocks_cloud_metadata_egress(env: dict[str, Any]) -> None:
    with TestClient(app=create_app()) as client:
        client.cookies.set("tester_session", env["session"])
        r = client.post(
            f"{BASE}/connect",
            json={
                "url": "http://169.254.169.254/latest/meta-data",
                "token": "x",
                "namespace": "default",
                "apiMode": "apiserver",
                "tlsVerify": False,
            },
            headers=WEB_HEADERS,
        )
        assert r.status_code == 403


def test_k8s_configmap_flags_package_validates() -> None:
    assert get_data_dir() is not None
    pkgs = packages.discover()
    assert "k8s-configmap-flags" in pkgs
    manifest = pkgs["k8s-configmap-flags"].manifest
    assert manifest.default_launch_mode == "modal"


def test_dashboard_login_supports_set_cookie_and_bearer_fallback_and_errors(
    env: dict[str, Any],
) -> None:
    """Verify Set-Cookie jweToken, Bearer fallback, and HTTP-200 Dashboard errors."""

    class _EdgeDashHandler(BaseHTTPRequestHandler):
        mode = "cookie"

        def log_message(self, format: str, *args: Any) -> None:
            pass

        def _send(
            self,
            status: int,
            body: Any,
            extra_headers: list[tuple[str, str]] | None = None,
        ) -> None:
            raw = json.dumps(body).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            for hk, hv in extra_headers or []:
                self.send_header(hk, hv)
            self.end_headers()
            self.wfile.write(raw)

        def do_GET(self) -> None:
            parts = urlsplit(self.path)
            if parts.path == "/api/v1/csrftoken/login":
                self._send(
                    200, {"token": "c1"}, [("Set-Cookie", "dash_sid=s1; Path=/")]
                )
                return
            if parts.path == "/api/v1/namespace":
                if self.mode == "cookie":
                    cookie = self.headers.get("cookie", "")
                    if "jweToken=cookie-jwe" in cookie and "dash_sid=s1" in cookie:
                        self._send(
                            200,
                            {"namespaces": [{"objectMeta": {"name": "kube-system"}}]},
                        )
                        return
                elif self.mode == "bearer":
                    if self.headers.get("authorization") == "Bearer raw-sa-tok":
                        self._send(
                            200, {"namespaces": [{"objectMeta": {"name": "apps"}}]}
                        )
                        return
                elif self.mode == "direct_jwe":
                    if (
                        self.headers.get("jwetoken") == "direct-jwe-value"
                        or "jweToken=direct-jwe-value" in self.headers.get("cookie", "")
                    ):
                        self._send(
                            200, {"namespaces": [{"objectMeta": {"name": "jwe-ns"}}]}
                        )
                        return
                self._send(401, {"error": "unauthorized"})
                return
            self._send(404, {"error": "not found"})

        def do_POST(self) -> None:
            parts = urlsplit(self.path)
            if parts.path == "/api/v1/login":
                if self.mode == "cookie":
                    self._send(
                        200,
                        {"errors": []},
                        [("Set-Cookie", "jweToken=cookie-jwe; Path=/; HttpOnly")],
                    )
                    return
                if self.mode == "bearer":
                    self._send(200, {"jweToken": "", "errors": []})
                    return
                self._send(
                    200,
                    {
                        "jweToken": "",
                        "errors": [
                            {
                                "ErrStatus": {
                                    "message": "MSG_LOGIN_UNAUTHORIZED_ERROR",
                                    "code": 401,
                                }
                            }
                        ],
                    },
                )
                return
            self._send(404, {"error": "not found"})

    srv = ThreadingHTTPServer(("127.0.0.1", 0), _EdgeDashHandler)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    try:
        edge_url = f"http://127.0.0.1:{srv.server_port}"
        with TestClient(app=create_app()) as client:
            client.cookies.set("tester_session", env["session"])

            # 1. jweToken returned via Set-Cookie instead of JSON body
            _EdgeDashHandler.mode = "cookie"
            r1 = client.post(
                f"{BASE}/connect",
                json={
                    "url": edge_url,
                    "token": "Bearer raw-sa-tok\n",
                    "namespace": "default",
                    "apiMode": "dashboard",
                    "tlsVerify": True,
                },
                headers=WEB_HEADERS,
            )
            assert r1.status_code == 200, r1.text
            assert r1.json()["namespaces"] == ["kube-system"]

            # 2. Direct Bearer fallback when /api/v1/login returns empty jweToken
            _EdgeDashHandler.mode = "bearer"
            r2 = client.post(
                f"{BASE}/connect",
                json={
                    "url": edge_url,
                    "token": "Bearer raw-sa-tok",
                    "namespace": "default",
                    "apiMode": "dashboard",
                    "tlsVerify": True,
                },
                headers=WEB_HEADERS,
            )
            assert r2.status_code == 200, r2.text
            assert r2.json()["namespaces"] == ["apps"]

            # 3. HTTP 200 with Dashboard ErrStatus returns clean 401
            _EdgeDashHandler.mode = "err200"
            r3 = client.post(
                f"{BASE}/connect",
                json={
                    "url": edge_url,
                    "token": "bad-tok",
                    "namespace": "default",
                    "apiMode": "dashboard",
                    "tlsVerify": True,
                },
                headers=WEB_HEADERS,
            )
            assert r3.status_code == 401, r3.text
            assert "MSG_LOGIN_UNAUTHORIZED_ERROR" in r3.text

            # 4. Explicit tokenType="bearer" directly bypasses /api/v1/login
            _EdgeDashHandler.mode = "bearer"
            r4 = client.post(
                f"{BASE}/connect",
                json={
                    "url": edge_url,
                    "token": "raw-sa-tok",
                    "namespace": "default",
                    "apiMode": "dashboard",
                    "tokenType": "bearer",
                    "tlsVerify": True,
                },
                headers=WEB_HEADERS,
            )
            assert r4.status_code == 200, r4.text
            assert r4.json()["namespaces"] == ["apps"]

            # 5. Explicit tokenType="jwe" directly sends jweToken header and cookie
            _EdgeDashHandler.mode = "direct_jwe"
            r5 = client.post(
                f"{BASE}/connect",
                json={
                    "url": edge_url,
                    "token": "direct-jwe-value",
                    "namespace": "default",
                    "apiMode": "dashboard",
                    "tokenType": "jwe",
                    "tlsVerify": True,
                },
                headers=WEB_HEADERS,
            )
            assert r5.status_code == 200, r5.text
            assert r5.json()["namespaces"] == ["jwe-ns"]

            # 6. Explicit tokenType="dashboard_token" fails informatively when /login yields no jweToken
            _EdgeDashHandler.mode = "bearer"
            r6 = client.post(
                f"{BASE}/connect",
                json={
                    "url": edge_url,
                    "token": "raw-sa-tok",
                    "namespace": "default",
                    "apiMode": "dashboard",
                    "tokenType": "dashboard_token",
                    "tlsVerify": True,
                },
                headers=WEB_HEADERS,
            )
            assert r6.status_code == 502, r6.text
            assert "jweToken" in r6.text
            assert "Select 'Bearer Token'" in r6.text
    finally:
        srv.shutdown()
        srv.server_close()
