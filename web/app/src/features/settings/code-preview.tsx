import { Check, Copy, FileCode, FileJson, Terminal } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { toast } from "@/components/ui/toast";

export interface CodePreviewProps {
  snippet: "sql" | "json" | "ts";
  fontFamily: string;
  fontSize: number;
  ligatures: boolean;
  fontName: string;
}

interface Token {
  text: string;
  type: "comment" | "string" | "keyword" | "number" | "operator" | "fn" | "key" | "plain";
}

const SNIPPET_FILES = {
  sql: {
    filename: "tunnels_query.sql",
    icon: Terminal,
    code: `-- Connected via SSH Bastion: Jump-01 (10.0.1.25)
SELECT 
    t.id AS tunnel_id,
    t.name,
    COUNT(h.id) AS hop_count,
    AVG(r.latency_ms) AS avg_latency
FROM tunnels t
JOIN hops h ON h.tunnel_id = t.id
WHERE t.status != 'archived'
  AND t.is_active === true
  AND t.max_connections >= 2
GROUP BY t.id, t.name
ORDER BY avg_latency ASC; -- => Query executed in 4.2ms`,
  },
  json: {
    filename: "bastion_config.json",
    icon: FileJson,
    code: `{
  "tunnel": {
    "name": "Production Bastion Alpha",
    "status": "healthy",
    "hops": [
      { "host": "bastion-01.corp", "port": 22, "auth": "key" },
      { "host": "ingress-db.internal", "port": 5432, "auth": "cert" }
    ],
    "ligatures_enabled": true,
    "max_connections": 4
  }
}`,
  },
  ts: {
    filename: "tunnel_endpoint.ts",
    icon: FileCode,
    code: `interface TunnelEndpoint {
  readonly id: string;
  host: string;
  port: number;
}

const verifyTarget = async (endpoint: TunnelEndpoint): Promise<boolean> => {
  const isHealthy = endpoint.port !== 0 && endpoint.port <= 65535;
  return isHealthy; // => returns true when port in range
};`,
  },
};

/**
 * Ultra-lightweight line-by-line syntax tokenizer.
 * Zero external libraries, instantaneous execution, 100% theme-adaptive.
 */
function tokenizeLine(line: string, lang: "sql" | "json" | "ts"): Token[] {
  const tokens: Token[] = [];
  let remaining = line;

  while (remaining.length > 0) {
    // 1. Comments
    if (lang === "sql" && remaining.startsWith("--")) {
      tokens.push({ text: remaining, type: "comment" });
      break;
    }
    if (lang === "ts" && remaining.startsWith("//")) {
      tokens.push({ text: remaining, type: "comment" });
      break;
    }

    // 2. JSON Key: "key":
    if (lang === "json") {
      const keyMatch = remaining.match(/^("(?:\\.|[^"\\])*")(?=\s*:)/);
      if (keyMatch?.[0]) {
        tokens.push({ text: keyMatch[0], type: "key" });
        remaining = remaining.slice(keyMatch[0].length);
        continue;
      }
    }

    // 3. Strings: "..." or '...'
    const strMatch = remaining.match(/^("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/);
    if (strMatch?.[0]) {
      tokens.push({ text: strMatch[0], type: "string" });
      remaining = remaining.slice(strMatch[0].length);
      continue;
    }

    // 4. Numbers
    const numMatch = remaining.match(/^\b\d+(\.\d+)?\b/);
    if (numMatch?.[0]) {
      tokens.push({ text: numMatch[0], type: "number" });
      remaining = remaining.slice(numMatch[0].length);
      continue;
    }

    // 5. Multi-character operators and ligatures: !==, ===, !=, ==, =>, <=, >=, &&, ||
    const opMatch = remaining.match(/^(!==|===|!=|==|=>|<=|>=|&&|\|\||[+\-*/%=;:,<>?{}()[\]])/);
    if (opMatch?.[0]) {
      tokens.push({ text: opMatch[0], type: "operator" });
      remaining = remaining.slice(opMatch[0].length);
      continue;
    }

    // 6. Keywords
    let kwMatch: RegExpMatchArray | null = null;
    if (lang === "sql") {
      kwMatch = remaining.match(
        /^(SELECT|FROM|JOIN|ON|WHERE|AND|OR|GROUP\s+BY|ORDER\s+BY|GROUP|ORDER|BY|AS|ASC|DESC|LIMIT|TRUE|FALSE|NULL|NOT|IN)\b/i,
      );
    } else if (lang === "ts") {
      kwMatch = remaining.match(
        /^(interface|const|let|var|function|async|await|readonly|return|export|import|from|type|class|string|number|boolean|void|Promise|true|false)\b/,
      );
    } else if (lang === "json") {
      kwMatch = remaining.match(/^(true|false|null)\b/);
    }

    if (kwMatch?.[0]) {
      tokens.push({ text: kwMatch[0], type: "keyword" });
      remaining = remaining.slice(kwMatch[0].length);
      continue;
    }

    // 7. Functions: COUNT, AVG, verifyTarget
    const fnMatch = remaining.match(/^([a-zA-Z_$][a-zA-Z0-9_$]*)(?=\s*\()/);
    if (fnMatch?.[0]) {
      tokens.push({ text: fnMatch[0], type: "fn" });
      remaining = remaining.slice(fnMatch[0].length);
      continue;
    }

    // 8. Plain word or non-syntax chunk
    const plainMatch = remaining.match(/^[a-zA-Z0-9_$]+|\s+|./);
    const text = plainMatch ? plainMatch[0] : remaining[0] || "";
    tokens.push({ text, type: "plain" });
    remaining = remaining.slice(text.length);
  }

  return tokens;
}

const TOKEN_CLASSES: Record<Token["type"], string> = {
  comment: "text-muted-foreground/75 italic",
  keyword: "text-blue-600 dark:text-blue-400 font-semibold",
  string: "text-emerald-600 dark:text-emerald-400",
  number: "text-amber-600 dark:text-amber-400",
  operator: "text-rose-600 dark:text-rose-400 font-semibold",
  fn: "text-purple-600 dark:text-purple-400 font-medium",
  key: "text-sky-600 dark:text-sky-400 font-medium",
  plain: "text-foreground",
};

export function CodePreview({
  snippet,
  fontFamily,
  fontSize,
  ligatures,
  fontName,
}: CodePreviewProps) {
  const [copied, setCopied] = useState(false);
  const activeSnippet = SNIPPET_FILES[snippet];
  const Icon = activeSnippet.icon;
  const activeCode =
    snippet === "json"
      ? `{
  "tunnel": {
    "name": "Production Bastion Alpha",
    "status": "healthy",
    "hops": [
      { "host": "bastion-01.corp", "port": 22, "auth": "key" },
      { "host": "ingress-db.internal", "port": 5432, "auth": "cert" }
    ],
    "ligatures_enabled": ${ligatures ? "true" : "false"},
    "font_family": "${fontName}"
  }
}`
      : activeSnippet.code;
  const lines = activeCode.split("\n");

  const handleCopy = () => {
    void navigator.clipboard.writeText(activeCode);
    setCopied(true);
    toast.success("Snippet Copied", "Sample code copied to clipboard.");
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="rounded-xl border border-border bg-card shadow-sm overflow-hidden transition-[color,background-color,border-color,opacity,transform] duration-150">
      {/* Editor Window Header */}
      <div className="flex items-center justify-between px-16 py-8 border-b border-border bg-subtle/40">
        <div className="flex items-center gap-10">
          <div className="flex items-center gap-6">
            <span className="size-10 rounded-full bg-border" />
            <span className="size-10 rounded-full bg-border" />
            <span className="size-10 rounded-full bg-border" />
          </div>
          <span className="h-12 w-px bg-border" />
          <div className="flex items-center gap-6 text-xs font-mono font-medium text-foreground">
            <Icon className="size-14 text-muted-foreground" />
            <span>{activeSnippet.filename}</span>
          </div>
        </div>

        <div className="flex items-center gap-8">
          <Badge variant="outline" className="hidden sm:inline-flex text-[11px] font-mono">
            {fontName} • {fontSize}px {ligatures ? "(Ligatures ON)" : "(Ligatures OFF)"}
          </Badge>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex size-24 items-center justify-center rounded-md text-muted-foreground hover:bg-subtle hover:text-foreground transition-colors cursor-pointer outline-none"
            aria-label="Copy snippet"
            title="Copy snippet"
          >
            {copied ? <Check className="size-13 text-emerald-500" /> : <Copy className="size-13" />}
          </button>
        </div>
      </div>

      {/* Code Area with Line Numbers & Syntax Highlighting */}
      <div
        style={{
          fontFamily,
          fontSize: `${fontSize}px`,
          fontVariantLigatures: ligatures ? "normal" : "none",
        }}
        className="p-12 overflow-x-auto select-text leading-[1.65] bg-canvas/60 [scrollbar-width:thin]"
      >
        <div className="min-w-fit flex flex-col">
          {lines.map((line, idx) => {
            const tokens = tokenizeLine(line, snippet);
            return (
              <div
                key={idx}
                className="group/line flex items-baseline rounded-sm hover:bg-subtle/50 px-4 transition-colors"
              >
                {/* Line Number Gutter */}
                <span className="w-32 shrink-0 select-none text-right pr-14 text-xs font-mono font-normal text-muted-foreground/35 tabular-nums border-r border-border/50 group-hover/line:text-muted-foreground/70">
                  {idx + 1}
                </span>

                {/* Highlighted Code Tokens */}
                <span className="pl-14 whitespace-pre font-mono flex-1">
                  {tokens.map((token, tIdx) => (
                    <span key={tIdx} className={TOKEN_CLASSES[token.type]}>
                      {token.text}
                    </span>
                  ))}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
