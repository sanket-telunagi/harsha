import {
  Check,
  Copy,
  ExternalLink,
  HelpCircle,
  Sparkles,
  Trash2,
  Wand2,
  WrapText,
} from "lucide-react";
import { memo, useCallback, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { compactEditorFontSize, useFontSettings } from "@/lib/font-settings";
import { cn } from "@/lib/utils";
import { CodeEditor, type CodeEditorProps } from "./code-editor";
import { SECTION_BAR_CLASS } from "./panel-chrome";

export interface ScriptSnippet {
  label: string;
  code: string;
}

const PRE_REQUEST_SNIPPETS: ScriptSnippet[] = [
  {
    label: "Environment: Set an environment variable",
    code: '// Set an environment variable\npw.env.set("variable", "value");\n',
  },
  {
    label: "Environment: Get an environment variable",
    code: '// Get an environment variable\nconst variable = pw.env.get("variable");\n',
  },
  {
    label: "Environment: Set a global variable",
    code: '// Set a global variable\npw.globals.set("variable", "value");\n',
  },
  {
    label: "Request: Add request header",
    code: '// Add request header\npw.request.headers.add({ key: "header-name", value: "value" });\n',
  },
  {
    label: "Request: Add query parameter",
    code: '// Add query parameter\npw.request.params.add({ key: "param-name", value: "value" });\n',
  },
  {
    label: "Utils: Generate UUID",
    code: '// Generate random UUID\npw.env.set("guid", crypto.randomUUID());\n',
  },
  {
    label: "Utils: Current Unix timestamp",
    code: '// Set current timestamp\npw.env.set("timestamp", Date.now().toString());\n',
  },
  {
    label: "Sequence: Fetch next value (pw.seq.next)",
    code: '// Fetch the next value from a Sequence (Tables -> Sequences)\n// Use {{$seq(Name)}} in URL/body, or pw.seq.next() in pre-request scripts\nconst seq = pw.seq.next("PhoneNumbers");\npw.env.set("assigned_phone", seq.formatted);\n',
  },
  {
    label: "Tables: Save pre-request record (pw.tables.save)",
    code: '// Save generated values to a Table (auto-creates table & columns if missing)\npw.tables.save("Orders", {\n  assigned_phone: pw.env.get("assigned_phone"),\n  stage: "pre-request",\n});\n',
  },
  {
    label: "Request: Dynamic CSV binary upload (octet-stream)",
    code: '// Generate CSV bytes and inject as binary octet-stream body\nconst csvContent = "id,name,status\\n1,Alice,active\\n2,Bob,inactive";\nconst binaryData = new TextEncoder().encode(csvContent);\n\npm.request.body.update({\n  mode: "raw",\n  raw: binaryData,\n});\npm.request.headers.upsert({\n  key: "Content-Type",\n  value: "application/octet-stream",\n});\n',
  },
  {
    label: "Request: Update JSON body dynamically",
    code: '// Update request body dynamically before send\npm.request.body.update({\n  mode: "raw",\n  raw: JSON.stringify({ timestamp: Date.now(), token: pm.variables.get("token") }),\n});\n',
  },
  {
    label: "Network: Sub-request (pm.sendRequest)",
    code: '// Fetch token or prerequisite data before main request\nconst res = await pm.sendRequest({\n  url: "{{base_url}}/auth/token",\n  method: "POST",\n  header: [{ key: "Content-Type", value: "application/json" }],\n  body: { mode: "raw", raw: JSON.stringify({ grant_type: "client_credentials" }) },\n});\npm.environment.set("token", res.json().access_token);\n',
  },
  {
    label: "Flow: Skip request conditionally (pm.execution.skipRequest)",
    code: '// Skip sending if prerequisite variable is missing\nif (!pm.variables.get("token")) {\n  pm.execution.skipRequest();\n}\n',
  },
  {
    label: "Crypto: HMAC-SHA256 signature (require crypto-js)",
    code: '// Compute HMAC-SHA256 signature using built-in crypto-js\nconst CryptoJS = require("crypto-js");\nconst sig = CryptoJS.HmacSHA256(pm.request.url.toString(), pm.variables.get("secret") || "key");\npm.request.headers.upsert({ key: "X-Signature", value: sig.toString(CryptoJS.enc.Hex) });\n',
  },
];

const POST_REQUEST_SNIPPETS: ScriptSnippet[] = [
  {
    label: "Environment: Set an environment variable",
    code: '// Set an environment variable\npw.env.set("variable", "value");\n',
  },
  {
    label: "Response: Status code is 200",
    code: '// Check if status code is 200\npw.test("Status code is 200", () => {\n  pw.expect(pw.response.status).toBe(200);\n});\n',
  },
  {
    label: "Response: Assert property from body",
    code: '// Assert property from JSON body\npw.test("Assert property from body", () => {\n  const body = pw.response.body;\n  pw.expect(body).toBeType("object");\n});\n',
  },
  {
    label: "Status code: Status code is 2xx",
    code: '// Check if status code is 2xx\npw.test("Status code is 2xx", () => {\n  pw.expect(pw.response.status).toBeLevel2xx();\n});\n',
  },
  {
    label: "Status code: Status code is 3xx",
    code: '// Check if status code is 3xx\npw.test("Status code is 3xx", () => {\n  pw.expect(pw.response.status).toBeLevel3xx();\n});\n',
  },
  {
    label: "Status code: Status code is 4xx",
    code: '// Check if status code is 4xx\npw.test("Status code is 4xx", () => {\n  pw.expect(pw.response.status).toBeLevel4xx();\n});\n',
  },
  {
    label: "Status code: Status code is 5xx",
    code: '// Check if status code is 5xx\npw.test("Status code is 5xx", () => {\n  pw.expect(pw.response.status).toBeLevel5xx();\n});\n',
  },
  {
    label: "Response: Header exists",
    code: '// Check if response header exists\npw.test("Header is present", () => {\n  pw.expect(pw.response.headers["content-type"]).toBeType("string");\n});\n',
  },
  {
    label: "Tables: Save order ID & details (pm.tables.save)",
    code: '// Save order ID and response details to a Table (auto-creates table & columns if missing)\nconst res = pm.response.json();\npm.tables.save("Orders", {\n  order_id: res.order_id,\n  phone: pm.variables.get("assigned_phone"),\n  status: res.status,\n  payload: res,\n});\n',
  },
  {
    label: "Tables: Upsert by order_id (pw.tables.upsert)",
    code: '// Upsert by order_id (updates existing row if order_id matches, otherwise inserts)\nconst body = pw.response.body;\npw.tables.upsert(\n  "Orders",\n  {\n    order_id: body.order_id,\n    status: "confirmed",\n  },\n  "order_id",\n);\n',
  },
  {
    label: "Sequence: Fetch next value (pw.seq.next)",
    code: '// Fetch the next value from a Sequence (Tables -> Sequences)\nconst seq = pw.seq.next("PhoneNumbers");\npw.env.set("assigned_phone", seq.formatted);\n',
  },
  {
    label: "Visualize: Render HTML table (pm.visualizer.set)",
    code: '// Render response items in the Visualize tab\nconst data = pm.response.json();\npm.visualizer.set(`\n  <style>body{font-family:system-ui;padding:16px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ddd;padding:8px;text-align:left}</style>\n  <h3>Response Summary ({{items.length}})</h3>\n  <table><thead><tr><th>Name</th><th>Status</th></tr></thead>\n  <tbody>{{#each items}}<tr><td>{{name}}</td><td>{{status}}</td></tr>{{/each}}</tbody></table>\n`, { items: Array.isArray(data) ? data : (data.items || []) });\n',
  },
  {
    label: "Flow: Branch collection run (pm.execution.setNextRequest)",
    code: '// Route collection runner to another request by name, or null to stop\nconst body = pm.response.json();\npm.execution.setNextRequest(body.hasMore ? "Fetch Next Page" : null);\n',
  },
  {
    label: "Flow: Poll status with retries (pm.execution.setNextRequest)",
    code: '// Poll current request in Collection Runner until status === "COMPLETED"\nconst data = pm.response.json();\nconst maxAttempts = 10;\nconst attempt = Number(pm.variables.get("poll_attempt") || "0") + 1;\n\nif (data.status === "COMPLETED") {\n  pm.variables.unset("poll_attempt");\n  pm.test("Order completed", () => {\n    pm.expect(data.status).to.equal("COMPLETED");\n  });\n  pm.execution.setNextRequest(null);\n} else if (attempt < maxAttempts) {\n  pm.variables.set("poll_attempt", String(attempt));\n  pm.execution.setNextRequest("Check Order Status");\n} else {\n  pm.variables.unset("poll_attempt");\n  pm.test("Order completed within max retries", () => {\n    pm.expect(data.status).to.equal("COMPLETED");\n  });\n  pm.execution.setNextRequest(null);\n}\n',
  },
  {
    label: "Flow: Poll status inline (pm.sendRequest + delay)",
    code: '// Poll order status from Submit request in one shot\nconst orderId = pm.response.json().order_id;\nlet finalStatus = null;\n\nfor (let i = 0; i < 5; i++) {\n  await new Promise((r) => setTimeout(r, 800));\n  const res = await pm.sendRequest(`{{base_url}}/orders/${orderId}`);\n  const body = res.json();\n  finalStatus = body.status;\n  if (finalStatus === "COMPLETED") break;\n}\n\npm.test("Order completed", () => {\n  pm.expect(finalStatus).to.equal("COMPLETED");\n});\n',
  },
];

export interface ScriptEditorPanelProps {
  type: "pre-request" | "post-request";
  value: string;
  onChange: (value: string) => void;
  onSend?: () => void;
  onSave?: () => void;
}

export const ScriptEditorPanel = memo(function ScriptEditorPanel({
  type,
  value,
  onChange,
  onSend,
  onSave,
}: ScriptEditorPanelProps) {
  const { settings: fontSettings } = useFontSettings();
  const scriptEditorFontSize = compactEditorFontSize(fontSettings.editorFontSize);
  const [showSnippets, setShowSnippets] = useState(true);
  const [copied, setCopied] = useState(false);
  const [wordWrap, setWordWrap] = useState(true);
  const editorRef = useRef<Parameters<NonNullable<CodeEditorProps["onReady"]>>[0] | null>(null);

  const isPre = type === "pre-request";
  const title = "JavaScript Code";
  const description = isPre
    ? "Pre-request scripts are written in JavaScript, and are run before the request is sent."
    : "Post-request scripts are written in JavaScript, and are run after the response is received.";
  const docsUrl = isPre
    ? "https://docs.hoppscotch.io/documentation/features/scripts"
    : "https://docs.hoppscotch.io/documentation/features/tests";
  const snippets = isPre ? PRE_REQUEST_SNIPPETS : POST_REQUEST_SNIPPETS;

  const handleCopy = useCallback(() => {
    if (!value) return;
    navigator.clipboard.writeText(value);
    setCopied(true);
    toast.success("Script copied to clipboard");
    setTimeout(() => setCopied(false), 2000);
  }, [value]);

  const handleClear = useCallback(() => {
    if (!value) return;
    onChange("");
    toast.success("Script cleared");
  }, [value, onChange]);

  const handleFormat = useCallback(async () => {
    const editor = editorRef.current;
    if (!editor || !editor.getValue().trim()) return;
    const sel = editor.getSelection();
    const hasSelection = Boolean(sel && !sel.isEmpty());
    const action = editor.getAction(
      hasSelection ? "editor.action.formatSelection" : "editor.action.formatDocument",
    );
    if (action) {
      await action.run();
    }
    // TypeScript's built-in formatter preserves extra empty lines; collapse 2+ blank lines cleanly.
    const model = editor.getModel();
    if (model && !hasSelection) {
      const current = editor.getValue();
      const collapsed = current.replace(/\r?\n(?:[ \t]*\r?\n){2,}/g, "\n\n").replace(/^\r?\n+/, "");
      if (collapsed !== current) {
        const prevSel = editor.getSelections();
        editor.executeEdits("format", [{ range: model.getFullModelRange(), text: collapsed }]);
        editor.pushUndoStop();
        if (prevSel?.length) editor.setSelections(prevSel);
      }
    }
    onChange(editor.getValue());
    toast.success(hasSelection ? "Selection formatted" : "Script formatted");
  }, [onChange]);

  const handleInsertSnippet = useCallback(
    (code: string) => {
      const current = value || "";
      const separator = current.trim() ? (current.endsWith("\n") ? "\n" : "\n\n") : "";
      const next = `${current.trim() ? current.trimEnd() + separator : ""}${code}`;
      onChange(next);
      toast.success("Snippet inserted");
    },
    [value, onChange],
  );

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-canvas">
      {/* Toolbar Header */}
      <div className={SECTION_BAR_CLASS}>
        <div className="flex items-center gap-8 min-w-0">
          <span className="text-[13px] font-semibold text-primary">{title}</span>
        </div>

        <div className="flex items-center gap-4">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => window.open(docsUrl, "_blank", "noopener,noreferrer")}
                  className="text-secondary hover:text-primary transition-colors"
                >
                  <HelpCircle className="size-15" />
                </Button>
              }
            />
            <TooltipContent side="bottom" sideOffset={6}>
              <p>Read documentation</p>
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-xs"
                  disabled={!value?.trim()}
                  onClick={handleClear}
                  className="text-secondary hover:text-rose-500 transition-colors"
                >
                  <Trash2 className="size-15" />
                </Button>
              }
            />
            <TooltipContent side="bottom" sideOffset={6}>
              <p>Clear script</p>
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-xs"
                  disabled={!value?.trim()}
                  onClick={handleCopy}
                  className="text-secondary hover:text-primary transition-colors"
                >
                  {copied ? (
                    <Check className="size-15 text-emerald-500" />
                  ) : (
                    <Copy className="size-15" />
                  )}
                </Button>
              }
            />
            <TooltipContent side="bottom" sideOffset={6}>
              <p>{copied ? "Copied" : "Copy script"}</p>
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-xs"
                  disabled={!value?.trim()}
                  onClick={() => void handleFormat()}
                  aria-label="Format JavaScript"
                  className="text-secondary hover:text-primary transition-colors"
                >
                  <Wand2 className="size-15" />
                </Button>
              }
            />
            <TooltipContent side="bottom" sideOffset={6}>
              <p>Format code</p>
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant={wordWrap ? "secondary" : "ghost"}
                  size="icon-xs"
                  onClick={() => setWordWrap((w) => !w)}
                  className={cn(
                    "text-secondary hover:text-primary transition-colors",
                    wordWrap && "text-primary bg-subtle",
                  )}
                >
                  <WrapText className="size-15" />
                </Button>
              }
            />
            <TooltipContent side="bottom" sideOffset={6}>
              <p>{wordWrap ? "Disable word wrap" : "Enable word wrap"}</p>
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant={showSnippets ? "secondary" : "ghost"}
                  size="icon-xs"
                  onClick={() => setShowSnippets((s) => !s)}
                  className={cn(
                    "text-secondary hover:text-primary transition-colors",
                    showSnippets && "text-action bg-subtle border border-line/60",
                  )}
                >
                  <Sparkles className="size-15 text-indigo-500" />
                </Button>
              }
            />
            <TooltipContent side="bottom" sideOffset={6}>
              <p>{showSnippets ? "Hide snippets" : "Show snippets"}</p>
            </TooltipContent>
          </Tooltip>
        </div>
      </div>

      {/* Main Split Area */}
      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
          <div className="absolute inset-0 min-w-0">
            <CodeEditor
              value={value}
              language="javascript"
              fontSize={scriptEditorFontSize}
              ariaLabel={isPre ? "Pre-request script editor" : "Post-request script editor"}
              wordWrap={wordWrap}
              onChange={onChange}
              onSend={onSend}
              onSave={onSave}
              onReady={(ed) => {
                editorRef.current = ed;
              }}
            />
          </div>
        </div>

        {/* Right: Snippets Sidebar */}
        {showSnippets && (
          <aside className="flex w-[320px] shrink-0 flex-col min-h-0 border-l border-line bg-canvas p-16 overflow-y-auto overflow-x-hidden scrollbar-minimal">
            <p className="text-[13px] text-secondary leading-relaxed">{description}</p>
            <a
              href={docsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-6 inline-flex items-center gap-4 text-[13px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline transition-colors w-fit"
            >
              <span>Read documentation</span>
              <ExternalLink className="size-11" />
            </a>

            <div className="mt-20 border-t border-line/60 pt-16">
              <h4 className="text-[13px] font-semibold text-primary mb-12">Snippets</h4>
              <div className="flex flex-col gap-6">
                {snippets.map((s) => (
                  <button
                    key={s.label}
                    type="button"
                    onClick={() => handleInsertSnippet(s.code)}
                    className="text-left text-[13px] font-medium text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 hover:underline transition-colors py-2 cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-line-focus rounded"
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
});
