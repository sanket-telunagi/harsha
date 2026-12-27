"""SSH Exec, Kafka, and Kubernetes SDK namespaces (all support SSH tunnel origins)."""

from __future__ import annotations

import builtins
import time
from typing import Any

from ._client import call_tool


class SshNamespace:
    """Audited SSH command execution and bounded remote file reads (direct or tunneled)."""

    def exec(
        self,
        *,
        host: str,
        username: str,
        command: str,
        port: int = 22,
        auth_method: str = "password",
        password: str | None = None,
        private_key: str | None = None,
        passphrase: str | None = None,
        host_key: str | None = None,
        tunnel_id: str | None = None,
        tunnel_target_id: str | None = None,
        stdin: str | None = None,
        timeout_seconds: float = 30.0,
        max_output_bytes: int = 262_144,
    ) -> dict[str, Any]:
        return dict(
            call_tool(
                "ssh_exec",
                host=host,
                username=username,
                command=command,
                port=port,
                auth_method=auth_method,
                password=password,
                private_key=private_key,
                passphrase=passphrase,
                host_key=host_key,
                tunnel_id=tunnel_id,
                tunnel_target_id=tunnel_target_id,
                stdin=stdin,
                timeout_seconds=timeout_seconds,
                max_output_bytes=max_output_bytes,
            )
            or {}
        )

    def read_file(
        self,
        *,
        host: str,
        username: str,
        path: str,
        port: int = 22,
        auth_method: str = "password",
        password: str | None = None,
        private_key: str | None = None,
        passphrase: str | None = None,
        host_key: str | None = None,
        tunnel_id: str | None = None,
        tunnel_target_id: str | None = None,
        max_bytes: int = 262_144,
        tail: bool = False,
        timeout_seconds: float = 20.0,
    ) -> dict[str, Any]:
        return dict(
            call_tool(
                "ssh_read_file",
                host=host,
                username=username,
                path=path,
                port=port,
                auth_method=auth_method,
                password=password,
                private_key=private_key,
                passphrase=passphrase,
                host_key=host_key,
                tunnel_id=tunnel_id,
                tunnel_target_id=tunnel_target_id,
                max_bytes=max_bytes,
                tail=tail,
                timeout_seconds=timeout_seconds,
            )
            or {}
        )


class KafkaNamespace:
    """Zero-dependency Kafka client (direct TCP/TLS or routed via SSH server origin)."""

    def test(
        self,
        bootstrap_servers: str,
        *,
        tunnel_id: str | None = None,
        tunnel_target_id: str | None = None,
        tls: bool = False,
        tls_verify: bool = True,
        timeout_seconds: float = 15.0,
    ) -> dict[str, Any]:
        return dict(
            call_tool(
                "kafka_test",
                bootstrap_servers=bootstrap_servers,
                tunnel_id=tunnel_id,
                tunnel_target_id=tunnel_target_id,
                tls=tls,
                tls_verify=tls_verify,
                timeout_seconds=timeout_seconds,
            )
            or {}
        )

    def list_topics(
        self,
        bootstrap_servers: str,
        *,
        tunnel_id: str | None = None,
        tunnel_target_id: str | None = None,
        tls: bool = False,
        tls_verify: bool = True,
        timeout_seconds: float = 15.0,
    ) -> builtins.list[dict[str, Any]]:
        res = call_tool(
            "kafka_list_topics",
            bootstrap_servers=bootstrap_servers,
            tunnel_id=tunnel_id,
            tunnel_target_id=tunnel_target_id,
            tls=tls,
            tls_verify=tls_verify,
            timeout_seconds=timeout_seconds,
        )
        return list((res or {}).get("topics", []))

    def describe_topic(
        self,
        bootstrap_servers: str,
        topic: str,
        *,
        tunnel_id: str | None = None,
        tunnel_target_id: str | None = None,
        tls: bool = False,
        tls_verify: bool = True,
        timeout_seconds: float = 15.0,
    ) -> dict[str, Any]:
        return dict(
            call_tool(
                "kafka_describe_topic",
                bootstrap_servers=bootstrap_servers,
                topic=topic,
                tunnel_id=tunnel_id,
                tunnel_target_id=tunnel_target_id,
                tls=tls,
                tls_verify=tls_verify,
                timeout_seconds=timeout_seconds,
            )
            or {}
        )

    def consume(
        self,
        bootstrap_servers: str,
        topic: str,
        *,
        partition: int = 0,
        offset: int | None = None,
        from_beginning: bool = False,
        limit: int = 25,
        max_bytes: int = 262_144,
        tunnel_id: str | None = None,
        tunnel_target_id: str | None = None,
        tls: bool = False,
        tls_verify: bool = True,
        timeout_seconds: float = 15.0,
    ) -> dict[str, Any]:
        return dict(
            call_tool(
                "kafka_consume",
                bootstrap_servers=bootstrap_servers,
                topic=topic,
                partition=partition,
                offset=offset,
                from_beginning=from_beginning,
                limit=limit,
                max_bytes=max_bytes,
                tunnel_id=tunnel_id,
                tunnel_target_id=tunnel_target_id,
                tls=tls,
                tls_verify=tls_verify,
                timeout_seconds=timeout_seconds,
            )
            or {}
        )

    def produce(
        self,
        bootstrap_servers: str,
        topic: str,
        value: str,
        *,
        key: str | None = None,
        partition: int = 0,
        tunnel_id: str | None = None,
        tunnel_target_id: str | None = None,
        tls: bool = False,
        tls_verify: bool = True,
        timeout_seconds: float = 15.0,
    ) -> dict[str, Any]:
        return dict(
            call_tool(
                "kafka_produce",
                bootstrap_servers=bootstrap_servers,
                topic=topic,
                value=value,
                key=key,
                partition=partition,
                tunnel_id=tunnel_id,
                tunnel_target_id=tunnel_target_id,
                tls=tls,
                tls_verify=tls_verify,
                timeout_seconds=timeout_seconds,
            )
            or {}
        )


class K8sNamespace:
    """Kubernetes ConfigMap & rollout client (direct or routed via SSH server origin)."""

    def connect(
        self,
        *,
        url: str,
        token: str,
        namespace: str = "default",
        api_mode: str = "auto",
        token_type: str = "auto",
        tunnel_target_id: str | None = None,
        tunnel_id: str | None = None,
        tls_verify: bool = True,
        timeout_seconds: float = 20.0,
    ) -> dict[str, Any]:
        return dict(
            call_tool(
                "k8s_connect",
                url=url,
                token=token,
                namespace=namespace,
                api_mode=api_mode,
                token_type=token_type,
                tunnel_target_id=tunnel_target_id,
                tunnel_id=tunnel_id,
                tls_verify=tls_verify,
                timeout_seconds=timeout_seconds,
            )
            or {}
        )

    def list_configmaps(
        self,
        *,
        url: str,
        token: str,
        namespace: str = "default",
        search: str | None = None,
        limit: int = 250,
        api_mode: str = "auto",
        token_type: str = "auto",
        tunnel_target_id: str | None = None,
        tunnel_id: str | None = None,
        tls_verify: bool = True,
        timeout_seconds: float = 20.0,
    ) -> builtins.list[dict[str, Any]]:
        res = call_tool(
            "k8s_list_configmaps",
            url=url,
            token=token,
            namespace=namespace,
            search=search,
            limit=limit,
            api_mode=api_mode,
            token_type=token_type,
            tunnel_target_id=tunnel_target_id,
            tunnel_id=tunnel_id,
            tls_verify=tls_verify,
            timeout_seconds=timeout_seconds,
        )
        return list((res or {}).get("items", []))

    def get_configmap(
        self,
        *,
        url: str,
        token: str,
        name: str,
        namespace: str = "default",
        include_workloads: bool = True,
        api_mode: str = "auto",
        token_type: str = "auto",
        tunnel_target_id: str | None = None,
        tunnel_id: str | None = None,
        tls_verify: bool = True,
        timeout_seconds: float = 20.0,
    ) -> dict[str, Any]:
        return dict(
            call_tool(
                "k8s_get_configmap",
                url=url,
                token=token,
                name=name,
                namespace=namespace,
                include_workloads=include_workloads,
                api_mode=api_mode,
                token_type=token_type,
                tunnel_target_id=tunnel_target_id,
                tunnel_id=tunnel_id,
                tls_verify=tls_verify,
                timeout_seconds=timeout_seconds,
            )
            or {}
        )

    def apply(self, payload: dict[str, Any]) -> dict[str, Any]:
        return dict(call_tool("k8s_apply_configmap", payload=payload) or {})

    def rollout_status(self, payload: dict[str, Any]) -> dict[str, Any]:
        return dict(call_tool("k8s_rollout_status", payload=payload) or {})

    def wait_for_rollout(
        self,
        payload: dict[str, Any],
        *,
        timeout: float = 180.0,
        poll_interval: float = 3.0,
    ) -> dict[str, Any]:
        deadline = time.monotonic() + timeout
        last: dict[str, Any] = {}
        while True:
            last = self.rollout_status(payload)
            if last.get("allReady") or last.get("ready"):
                return last
            if time.monotonic() >= deadline:
                return last
            time.sleep(max(0.5, poll_interval))

    def disconnect(
        self,
        *,
        url: str,
        tunnel_target_id: str | None = None,
        tunnel_id: str | None = None,
    ) -> dict[str, Any]:
        return dict(
            call_tool(
                "k8s_disconnect",
                url=url,
                tunnel_target_id=tunnel_target_id,
                tunnel_id=tunnel_id,
            )
            or {}
        )


ssh = SshNamespace()
kafka = KafkaNamespace()
k8s = K8sNamespace()


class DownloadsNamespace:
    """High-speed resumable file & folder downloads over direct or shared SSH connections."""

    def browse(self, source: dict[str, Any], path: str = ".") -> dict[str, Any]:
        return dict(call_tool("download_browse", source=source, path=path) or {})

    def start(
        self,
        source: dict[str, Any],
        remote_path: str,
        *,
        kind: str = "auto",
        options: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        res = call_tool(
            "download_start",
            source=source,
            remote_path=remote_path,
            kind=kind,
            options=options,
        )
        return dict((res or {}).get("job", res or {}))

    def list(self) -> builtins.list[dict[str, Any]]:
        res = call_tool("download_list")
        return list((res or {}).get("jobs", []))

    def pause(self, job_id: str) -> dict[str, Any]:
        res = call_tool("download_pause", job_id=job_id)
        return dict((res or {}).get("job", res or {}))

    def resume(self, job_id: str) -> dict[str, Any]:
        res = call_tool("download_resume", job_id=job_id)
        return dict((res or {}).get("job", res or {}))

    def cancel(self, job_id: str) -> dict[str, Any]:
        res = call_tool("download_cancel", job_id=job_id)
        return dict((res or {}).get("job", res or {}))


downloads = DownloadsNamespace()
