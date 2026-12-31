import { randomUUID } from "@/lib/utils";
import { post } from "../../api/client";
import {
  type Environment,
  type EnvironmentVariable,
  PROXY_ENDPOINT,
  type ProxyResponse,
  type WorkspaceDocument,
} from "./api";
import { documentTitle, extractScripts, isRecord, parseSource, specVersion } from "./documents";
import {
  convertPostmanCollection,
  convertPostmanEnvironment,
  isPostmanCollection,
  isPostmanEnvironment,
} from "./postman";
import { base64ToBytes } from "./proxy-fetch";

export const MAX_SOURCE_CHARS = 4 * 1024 * 1024;

export interface ImportResult {
  kind: "openapi" | "postman-collection" | "postman-environment";
  document: WorkspaceDocument | null;
  environments: Environment[];
  warnings: string[];
  summary: string;
}

function newId(): string {
  return randomUUID().replaceAll("-", "").slice(0, 16);
}

function scalarEnvironments(doc: Record<string, unknown>): Environment[] {
  const environments = doc["x-scalar-environments"];
  if (!isRecord(environments)) return [];
  return Object.entries(environments).flatMap(([name, value]) => {
    if (!isRecord(value) || !Array.isArray(value.variables)) return [];
    const variables: EnvironmentVariable[] = value.variables
      .filter(isRecord)
      .flatMap((variable) => {
        const key = typeof variable.name === "string" ? variable.name : "";
        if (!/^[A-Za-z0-9_.-]{1,128}$/.test(key)) return [];
        const raw = variable.value;
        const text =
          typeof raw === "string"
            ? raw
            : isRecord(raw) && typeof raw.default === "string"
              ? raw.default
              : "";
        return [{ key, value: text, secret: false, enabled: true }];
      });
    return [
      {
        id: newId(),
        name: name.slice(0, 80),
        color:
          typeof value.color === "string" && /^#[0-9a-f]{6}$/i.test(value.color)
            ? value.color
            : null,
        variables,
      },
    ];
  });
}

/** Interpret pasted, uploaded or downloaded text. Throws an `Error` with a readable message. */
export function interpretSource(
  text: string,
  sourceUrl: string | null,
  fallbackTitle: string,
): ImportResult {
  if (text.length > MAX_SOURCE_CHARS) throw new Error("The document is larger than 4 MB.");
  const parsed = parseSource(text);

  if (isPostmanCollection(parsed)) {
    const converted = convertPostmanCollection(parsed);
    const source = JSON.stringify(converted.document, null, 2);
    if (source.length > MAX_SOURCE_CHARS)
      throw new Error("The converted collection is larger than 4 MB.");
    const operations = Object.values(converted.document.paths as Record<string, object>).reduce(
      (count, item) => count + Object.keys(item).length,
      0,
    );
    return {
      kind: "postman-collection",
      document: {
        id: newId(),
        title: documentTitle(converted.document, fallbackTitle),
        source,
        sourceUrl,
        scripts: converted.scripts,
      },
      environments: converted.environment ? [converted.environment] : [],
      warnings: converted.warnings,
      summary: `Postman collection with ${operations} request${operations === 1 ? "" : "s"}, converted to OpenAPI 3.1.`,
    };
  }

  if (isPostmanEnvironment(parsed) && !specVersion(parsed)) {
    const environment = convertPostmanEnvironment(parsed);
    return {
      kind: "postman-environment",
      document: null,
      environments: [environment],
      warnings: [],
      summary: `Postman environment "${environment.name}" with ${environment.variables.length} variables.`,
    };
  }

  const version = specVersion(parsed);
  if (!version) {
    throw new Error(
      "This isn't an OpenAPI/Swagger document, a Postman collection, or a Postman environment.",
    );
  }
  if (!isRecord(parsed.paths) && !isRecord(parsed.webhooks)) {
    throw new Error("The document has no paths.");
  }
  return {
    kind: "openapi",
    document: {
      id: newId(),
      title: documentTitle(parsed, fallbackTitle),
      source: text,
      sourceUrl,
      scripts: extractScripts(parsed),
    },
    environments: scalarEnvironments(parsed),
    warnings: [],
    summary: `${version} document.`,
  };
}

/** Download a document through the Tester proxy so the egress policy applies to imports too. */
export async function downloadSource(url: string): Promise<string> {
  const response = await post<ProxyResponse>(PROXY_ENDPOINT, {
    url,
    method: "GET",
    headers: [
      {
        name: "accept",
        value: "application/json, application/yaml, text/yaml, text/plain;q=0.8, */*;q=0.5",
      },
    ],
    bodyBase64: null,
  });
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`The server answered ${response.status} ${response.statusText}.`.trim());
  }
  return new TextDecoder().decode(base64ToBytes(response.bodyBase64));
}
