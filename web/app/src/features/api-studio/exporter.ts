import { randomUUID } from "@/lib/utils";
import type { Environment, OperationScripts } from "./api";
import { isRecord, type OpenApiObject, operationKey } from "./documents";

/**
 * Converts an OpenAPI 3.x document and Tester scripts into a Postman Collection v2.1 JSON object.
 */
export function exportPostmanCollection(
  doc: OpenApiObject,
  scripts: Record<string, OperationScripts>,
): Record<string, unknown> {
  const info = isRecord(doc.info) ? doc.info : {};
  const title = typeof info.title === "string" ? info.title : "Exported API Collection";
  const description = typeof info.description === "string" ? info.description : "";

  const tagsMap = new Map<string, any[]>();
  const untagged: any[] = [];

  const paths = isRecord(doc.paths) ? doc.paths : {};
  for (const [pathStr, pathItem] of Object.entries(paths)) {
    if (!isRecord(pathItem)) continue;
    for (const [method, op] of Object.entries(pathItem)) {
      if (!isRecord(op)) continue;
      const key = operationKey(method, pathStr);
      const opScripts = scripts[key];
      const opTags = Array.isArray(op.tags) ? op.tags : [];
      const summary =
        typeof op.summary === "string" && op.summary.trim()
          ? op.summary
          : `${method.toUpperCase()} ${pathStr}`;

      const events: any[] = [];
      if (opScripts?.preRequest?.trim()) {
        events.push({
          listen: "prerequest",
          script: {
            type: "text/javascript",
            exec: opScripts.preRequest.split("\n"),
          },
        });
      }
      if (opScripts?.postResponse?.trim()) {
        events.push({
          listen: "test",
          script: {
            type: "text/javascript",
            exec: opScripts.postResponse.split("\n"),
          },
        });
      }

      const headers: { key: string; value: string; description?: string }[] = [];
      const query: { key: string; value: string; description?: string }[] = [];
      if (Array.isArray(op.parameters)) {
        for (const p of op.parameters) {
          if (!isRecord(p)) continue;
          if (p.in === "header") {
            headers.push({
              key: String(p.name),
              value: typeof p.example === "string" ? p.example : `{{${p.name}}}`,
              description: typeof p.description === "string" ? p.description : undefined,
            });
          } else if (p.in === "query") {
            query.push({
              key: String(p.name),
              value: typeof p.example === "string" ? p.example : `{{${p.name}}}`,
              description: typeof p.description === "string" ? p.description : undefined,
            });
          }
        }
      }

      let body: any;
      if (isRecord(op.requestBody) && isRecord(op.requestBody.content)) {
        const content = op.requestBody.content as Record<string, any>;
        if (content["application/json"]) {
          headers.push({ key: "Content-Type", value: "application/json" });
          const ex =
            content["application/json"].example ?? content["application/json"].schema?.example;
          body = {
            mode: "raw",
            raw: typeof ex === "string" ? ex : JSON.stringify(ex ?? {}, null, 2),
            options: { raw: { language: "json" } },
          };
        } else if (content["application/x-www-form-urlencoded"]) {
          headers.push({ key: "Content-Type", value: "application/x-www-form-urlencoded" });
          body = { mode: "urlencoded", urlencoded: [] };
        }
      }

      const responses: any[] = [];
      if (isRecord(op.responses)) {
        for (const [statusCode, resObj] of Object.entries(op.responses)) {
          if (!isRecord(resObj) || !isRecord(resObj.content)) continue;
          const resContent = resObj.content as Record<string, any>;
          if (resContent["application/json"]?.examples) {
            for (const [exName, exVal] of Object.entries(resContent["application/json"].examples)) {
              if (isRecord(exVal)) {
                responses.push({
                  name: exName,
                  status: typeof resObj.description === "string" ? resObj.description : "OK",
                  code: Number(statusCode) || 200,
                  _postman_previewlanguage: "json",
                  header: [{ key: "Content-Type", value: "application/json" }],
                  body: JSON.stringify(exVal.value ?? {}, null, 2),
                });
              }
            }
          }
        }
      }

      const postmanItem = {
        name: summary,
        event: events,
        request: {
          method: method.toUpperCase(),
          header: headers,
          body,
          url: {
            raw: `{{baseUrl}}${pathStr}`,
            host: ["{{baseUrl}}"],
            path: pathStr.split("/").filter(Boolean),
            query: query.length > 0 ? query : undefined,
          },
          description: typeof op.description === "string" ? op.description : undefined,
        },
        response: responses,
      };

      if (opTags.length > 0 && typeof opTags[0] === "string") {
        const tag = opTags[0];
        if (!tagsMap.has(tag)) tagsMap.set(tag, []);
        tagsMap.get(tag)!.push(postmanItem);
      } else {
        untagged.push(postmanItem);
      }
    }
  }

  const items: any[] = [];
  for (const [tagName, tagItems] of tagsMap) {
    items.push({
      name: tagName,
      item: tagItems,
    });
  }
  items.push(...untagged);

  return {
    info: {
      _postman_id: randomUUID(),
      name: title,
      schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
      description,
    },
    item: items,
  };
}

export function exportPostmanEnvironment(env: Environment): Record<string, unknown> {
  return {
    id: env.id,
    name: env.name,
    values: env.variables.map((v) => ({
      key: v.key,
      value: v.value,
      type: v.secret ? "secret" : "default",
      enabled: v.enabled,
    })),
    _postman_variable_scope: "environment",
  };
}
