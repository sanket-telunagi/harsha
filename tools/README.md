# Tester In-Tree Custom Tools

This directory holds **in-tree tool packages**. Each one is a directory with a
`tool.json` manifest. The server lists them in the gallery's **Packages** tab,
where installing one creates a private, editable copy.

Format, connector widgets and MCP export: [`docs/building/custom-tools.md`](../docs/building/custom-tools.md).

## Layout

```text
tools/<tool-id>/
└── tool.json   # $schema, id, version, layout, variables, backendScript
```

`<tool-id>` should match the manifest `id` (lowercase letters, digits, dashes).

## Validate

From `packages/server`:

```bash
uv run python -m server.cli tools validate ../../tools
```

The JSON Schema is `packages/server/schemas/tool-manifest.v1.json`. Point
`$schema` at it for editor completion.

## Packages

| Package | What it does | Scopes |
| --- | --- | --- |
| [`k8s-log-viewer`](./k8s-log-viewer/) | List pods and tail logs through the Kubernetes API, optionally over a tunnel | `api.client` |
| [`kafka-rest-console`](./kafka-rest-console/) | Topics, peek and produce through a Kafka REST Proxy (v2) | `api.client` |
| [`team-mailer`](./team-mailer/) | Email teammates through the platform mail server | `mail.send` |
| [`sample-health-monitor`](./sample-health-monitor/) | System metrics, SQL check and HTTP probe in one layout | none |
| [`time-converter`](./time-converter/) | Multi-timezone converter widget | none |

The Kubernetes, Kafka and mailer packages expose their actions to MCP. After
installing the first two, fill in the server URL and the secret (token or
password) in the Canvas Builder's variables panel.
