import {
  AlertTriangle,
  Check,
  ChevronRight,
  CircleSlash,
  Info,
  Loader2,
  ShieldAlert,
  Wrench,
  X,
} from "lucide-react";
import { useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import type { ToolPart, UiBlock, UiSpec } from "./api";
import { Markdown } from "./markdown";

export type UiHandlers = {
  onPrompt: (prompt: string) => void;
  onNavigate: (path: string) => void;
};

function cell(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function DataTable({
  columns,
  rows,
  max = 100,
}: {
  columns: string[];
  rows: unknown[][];
  max?: number;
}) {
  const shown = rows.slice(0, max);
  return (
    <div className="max-h-[320px] overflow-auto rounded-xl border border-line shadow-2xs">
      <Table className="text-sm">
        <TableHeader className="sticky top-0 bg-canvas border-b border-line">
          <TableRow>
            {columns.map((c, i) => (
              <TableHead
                key={i}
                className="h-32 whitespace-nowrap px-12 text-xs font-semibold text-primary normal-case tracking-normal"
              >
                {c}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map((row, r) => (
            <TableRow
              key={r}
              className="border-b border-line/50 last:border-b-0 hover:bg-subtle/30"
            >
              {row.map((v, c) => (
                <TableCell
                  key={c}
                  className={cn(
                    "max-w-[220px] truncate px-12 py-8 font-mono text-xs",
                    v === null && "text-secondary",
                  )}
                  title={cell(v)}
                >
                  {cell(v)}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {rows.length > max && (
        <p className="border-t border-line px-12 py-6 text-xs text-secondary">
          Showing {max} of {rows.length} rows
        </p>
      )}
    </div>
  );
}

const toneVariant = {
  info: "info",
  success: "success",
  warning: "warning",
  error: "destructive",
} as const;

const statTone: Record<string, string> = {
  good: "text-emerald-600",
  success: "text-emerald-600",
  warn: "text-amber-600",
  warning: "text-amber-600",
  bad: "text-line-error",
  error: "text-line-error",
};

function Block({ block, handlers }: { block: UiBlock; handlers: UiHandlers }) {
  const title = block.title ? (
    <p className="mb-8 text-xs font-semibold uppercase tracking-wider text-secondary">
      {block.title}
    </p>
  ) : null;
  const items = block.items ?? [];
  switch (block.type) {
    case "table":
      return (
        <div>
          {title}
          <DataTable columns={block.columns ?? []} rows={block.rows ?? []} />
        </div>
      );
    case "stats":
      return (
        <div>
          {title}
          <div className="grid grid-cols-2 gap-8">
            {items.map((item, i) => (
              <div key={i} className="rounded-xl border border-line bg-subtle/50 px-12 py-10">
                <p className="truncate text-xs text-secondary">{cell(item.label)}</p>
                <p
                  className={cn(
                    "truncate text-sm font-semibold text-primary mt-2",
                    statTone[String(item.tone)],
                  )}
                >
                  {cell(item.value)}
                </p>
                {item.hint !== undefined && (
                  <p className="truncate text-[11px] text-secondary mt-2">{cell(item.hint)}</p>
                )}
              </div>
            ))}
          </div>
        </div>
      );
    case "keyValue":
      return (
        <div>
          {title}
          <dl className="divide-y divide-line rounded-xl border border-line">
            {items.map((item, i) => (
              <div key={i} className="flex gap-10 px-12 py-8 text-sm">
                <dt className="w-2/5 shrink-0 truncate text-xs text-secondary">
                  {cell(item.label)}
                </dt>
                <dd className="min-w-0 flex-1 break-words font-mono text-xs text-primary">
                  {cell(item.value)}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      );
    case "list":
      return (
        <div>
          {title}
          <ul className="space-y-6">
            {items.map((item, i) => {
              const href = typeof item.href === "string" ? item.href : null;
              const body = (
                <>
                  <p className="truncate text-sm font-medium text-primary">
                    {cell(item.title ?? item.label)}
                  </p>
                  {item.description !== undefined && (
                    <p className="line-clamp-2 text-xs text-secondary mt-2">
                      {cell(item.description)}
                    </p>
                  )}
                </>
              );
              return (
                <li key={i}>
                  {href?.startsWith("/") ? (
                    <button
                      type="button"
                      className="w-full rounded-xl border border-line px-12 py-10 text-left hover:bg-subtle transition-colors cursor-pointer"
                      onClick={() => handlers.onNavigate(href)}
                    >
                      {body}
                    </button>
                  ) : (
                    <div className="rounded-xl border border-line px-12 py-10">{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      );
    case "callout":
      return (
        <Alert variant={toneVariant[block.tone ?? "info"]} className="rounded-xl p-12">
          {block.tone === "error" || block.tone === "warning" ? <AlertTriangle /> : <Info />}
          {block.title && <AlertTitle className="text-sm font-semibold">{block.title}</AlertTitle>}
          <AlertDescription>
            <Markdown text={block.text ?? ""} className="text-inherit" />
          </AlertDescription>
        </Alert>
      );
    case "code":
      return (
        <div>
          {title}
          <pre className="max-h-[320px] overflow-auto rounded-xl border border-line bg-subtle/50 p-12 font-mono text-xs leading-relaxed">
            <code>{block.code}</code>
          </pre>
        </div>
      );
    case "bar": {
      const values = items.map((item) => Number(item.value) || 0);
      const peak = Math.max(1, ...values.map(Math.abs));
      return (
        <div>
          {title}
          <div className="space-y-6">
            {items.map((item, i) => (
              <div
                key={i}
                className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] items-center gap-8 text-xs"
              >
                <span className="truncate text-secondary" title={cell(item.label)}>
                  {cell(item.label)}
                </span>
                <span className="h-8 overflow-hidden rounded-full bg-subtle">
                  <span
                    className="block h-full rounded-full bg-action"
                    style={{ width: `${(Math.abs(values[i] ?? 0) / peak) * 100}%` }}
                  />
                </span>
                <span className="font-mono text-primary">{cell(item.value)}</span>
              </div>
            ))}
          </div>
        </div>
      );
    }
    case "actions":
      return (
        <div className="flex flex-wrap gap-6">
          {items.map((item, i) => {
            const href =
              typeof item.href === "string" && item.href.startsWith("/") ? item.href : null;
            const prompt = typeof item.prompt === "string" ? item.prompt : null;
            return (
              <Button
                key={i}
                size="xs"
                variant="outline"
                disabled={!href && !prompt}
                onClick={() =>
                  href ? handlers.onNavigate(href) : prompt && handlers.onPrompt(prompt)
                }
              >
                {cell(item.label)}
              </Button>
            );
          })}
        </div>
      );
    default:
      return null;
  }
}

export function GenerativeUi({ spec, handlers }: { spec: UiSpec; handlers: UiHandlers }) {
  return (
    <Card className="rounded-xl border border-line shadow-2xs bg-canvas overflow-hidden">
      {spec.title && (
        <CardHeader className="p-14 pb-0">
          <CardTitle className="text-sm font-semibold text-primary">{spec.title}</CardTitle>
        </CardHeader>
      )}
      <CardContent className={cn("space-y-12 p-14", spec.title && "pt-10")}>
        {spec.blocks.map((block, i) => (
          <Block key={i} block={block} handlers={handlers} />
        ))}
      </CardContent>
    </Card>
  );
}

function parseMaybeJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return value;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return value;
  }
}

/** Tool results that look like rows render as a table; anything else as JSON. */
function ResultView({ result }: { result: unknown }) {
  const data = parseMaybeJson(result);
  if (typeof data === "string") {
    return (
      <pre className="max-h-[240px] overflow-auto whitespace-pre-wrap rounded-xl bg-subtle/60 p-12 font-mono text-xs leading-relaxed">
        {data}
      </pre>
    );
  }
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const r = data as Record<string, unknown>;
    if (Array.isArray(r.columns) && Array.isArray(r.rows)) {
      const columns = (r.columns as unknown[]).map((c) =>
        typeof c === "object" && c !== null && "name" in c
          ? String((c as { name: unknown }).name)
          : String(c),
      );
      const rows = (r.rows as unknown[]).map((row) =>
        Array.isArray(row)
          ? row
          : typeof row === "object" && row !== null
            ? columns.map((c) => (row as Record<string, unknown>)[c])
            : [row],
      );
      return <DataTable columns={columns} rows={rows} max={50} />;
    }
    const list = Object.values(r).find(
      (v) =>
        Array.isArray(v) &&
        v.length > 0 &&
        v.every((x) => x && typeof x === "object" && !Array.isArray(x)),
    ) as Record<string, unknown>[] | undefined;
    if (list && Object.keys(r).length <= 3) {
      const columns = Array.from(new Set(list.slice(0, 20).flatMap((x) => Object.keys(x)))).slice(
        0,
        8,
      );
      return (
        <DataTable columns={columns} rows={list.map((x) => columns.map((c) => x[c]))} max={50} />
      );
    }
  }
  if (Array.isArray(data) && data.length > 0 && typeof data[0] === "object" && data[0] !== null) {
    const list = data as Record<string, unknown>[];
    const columns = Array.from(new Set(list.slice(0, 30).flatMap((x) => Object.keys(x)))).slice(
      0,
      10,
    );
    return (
      <DataTable columns={columns} rows={list.map((x) => columns.map((c) => x[c]))} max={50} />
    );
  }
  return (
    <pre className="max-h-[240px] overflow-auto rounded-xl bg-subtle/60 p-12 font-mono text-xs leading-relaxed">
      {JSON.stringify(data, null, 2)}
    </pre>
  );
}

const statusIcon = {
  awaiting_approval: <ShieldAlert className="size-14 text-amber-600" />,
  running: <Loader2 className="size-14 animate-spin text-secondary" />,
  completed: <Check className="size-14 text-emerald-600" />,
  error: <X className="size-14 text-line-error" />,
  rejected: <CircleSlash className="size-14 text-secondary" />,
} as const;

const statusLabel = {
  awaiting_approval: "Needs approval",
  running: "Running",
  completed: "Done",
  error: "Failed",
  rejected: "Declined",
} as const;

export function ToolCallCard({
  part,
  onAnswer,
}: {
  part: ToolPart;
  onAnswer: (approvalId: string, approve: boolean, remember: boolean) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const pending = part.status === "awaiting_approval" && part.approvalId;
  const hasArgs = part.args && Object.keys(part.args).length > 0;

  async function answer(approve: boolean, remember = false) {
    if (!part.approvalId) return;
    setBusy(true);
    try {
      await onAnswer(part.approvalId, approve, remember);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Collapsible
      defaultOpen={Boolean(pending)}
      className={cn(
        "rounded-xl border border-line bg-canvas shadow-2xs overflow-hidden",
        pending && "border-amber-500/40 bg-amber-500/5",
      )}
    >
      <CollapsibleTrigger className="group flex w-full items-center gap-8 px-12 py-10 text-left cursor-pointer">
        <ChevronRight className="size-13 shrink-0 text-secondary transition-transform group-aria-expanded:rotate-90" />
        <Wrench className="size-13 shrink-0 text-secondary" />
        <span className="min-w-0 flex-1 truncate text-xs font-semibold text-primary">
          {part.title ?? part.name}
        </span>
        {(part.destructive || part.writes) && (
          <Badge variant={part.destructive ? "bad" : "warn"} className="text-[10px]">
            {part.destructive ? "destructive" : "writes"}
          </Badge>
        )}
        <span className="flex items-center gap-6 text-xs text-secondary">
          {statusIcon[part.status]}
          {statusLabel[part.status]}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-8 border-t border-line px-12 py-10">
        <p className="font-mono text-xs text-secondary">{part.name}</p>
        {hasArgs && (
          <pre className="max-h-[180px] overflow-auto rounded-lg bg-subtle/60 p-10 font-mono text-xs leading-relaxed">
            {JSON.stringify(part.args, null, 2)}
          </pre>
        )}
        {part.status === "completed" && part.result !== undefined && (
          <ResultView result={part.result} />
        )}
        {part.status === "error" && part.error && (
          <p className="text-xs text-line-error">{part.error}</p>
        )}
      </CollapsibleContent>
      {pending && (
        <div className="flex flex-wrap items-center gap-8 border-t border-amber-500/30 px-12 py-10">
          <span className="mr-auto text-xs text-secondary">Allow the assistant to run this?</span>
          <Button size="xs" variant="ghost" disabled={busy} onClick={() => void answer(false)}>
            Deny
          </Button>
          {!part.destructive && !part.writes && (
            <Button
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => void answer(true, true)}
            >
              Always in this chat
            </Button>
          )}
          <Button
            size="xs"
            variant={part.destructive ? "destructive" : "default"}
            disabled={busy}
            onClick={() => void answer(true)}
          >
            Approve
          </Button>
        </div>
      )}
    </Collapsible>
  );
}
