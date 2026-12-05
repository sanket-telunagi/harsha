import "@scalar/api-reference/style.css";
import { createApiReference } from "@scalar/api-reference";
import type { ApiReferencePlugin } from "@scalar/types/api-reference";
import { useEffect, useRef } from "react";
import type { OpenApiObject } from "./documents";
import { SCALAR_PROXY_URL } from "./proxy-fetch";

type ApiReferenceInstance = ReturnType<typeof createApiReference>;
type Configuration = Parameters<ApiReferenceInstance["updateConfiguration"]>[0];

export interface ScalarReferenceProps {
  content: OpenApiObject;
  dark: boolean;
  customFetch: typeof fetch;
  plugin: ApiReferencePlugin;
}

function configuration({
  content,
  dark,
  customFetch,
  plugin,
}: ScalarReferenceProps): Configuration {
  return {
    content,
    proxyUrl: SCALAR_PROXY_URL,
    customFetch,
    plugins: [plugin],
    telemetry: false,
    mcp: { disabled: true },
    persistAuth: false,
    withDefaultFonts: false,
    showDeveloperTools: "never",
    hideDarkModeToggle: true,
    forceDarkModeState: dark ? "dark" : "light",
    darkMode: dark,
    documentDownloadType: "both",
    layout: "modern",
    theme: "default",
    defaultOpenAllTags: false,
  } as Configuration;
}

/**
 * Scalar API Reference (docs, models, auth, code samples, and the request client) mounted in place.
 * Remount it (React `key`) when the document or environment changes identity.
 */
export function ScalarReference(props: ScalarReferenceProps) {
  const host = useRef<HTMLDivElement>(null);
  const instance = useRef<ApiReferenceInstance | null>(null);
  const latest = useRef(props);
  latest.current = props;

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const mounted = createApiReference(element, configuration(latest.current));
    instance.current = mounted;
    return () => {
      mounted.destroy();
      instance.current = null;
    };
  }, []);

  const { content, dark, customFetch, plugin } = props;
  const mountedWith = useRef(props);
  useEffect(() => {
    const initial = mountedWith.current;
    if (
      initial.content === content &&
      initial.dark === dark &&
      initial.customFetch === customFetch &&
      initial.plugin === plugin
    ) {
      return;
    }
    mountedWith.current = { content, dark, customFetch, plugin };
    instance.current?.updateConfiguration(configuration({ content, dark, customFetch, plugin }));
  }, [content, dark, customFetch, plugin]);

  return <div ref={host} className="tester-scalar h-full min-h-0 w-full overflow-auto" />;
}
