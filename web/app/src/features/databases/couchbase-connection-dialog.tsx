import { Link } from "@tanstack/react-router";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  CircleCheck,
  CircleX,
  ClipboardPaste,
  Gauge,
  LoaderCircle,
  Plus,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { type ReactNode, useEffect, useId, useMemo, useState } from "react";
import { ApiError, del, get, post, put } from "@/api/client";
import { type Tunnel, tunnelsApi } from "@/features/tunnels";
import {
  Action,
  Badge,
  Checkbox,
  DialogShell,
  ErrorLine,
  Field,
  Select,
  TextArea,
  TextInput,
} from "@/features/tunnels/controls";
import {
  type ConnectionTestResult,
  type CouchbaseService,
  connectionsApi,
  type RouteKind,
  type RouteTargetOption,
  type RouteTestResult,
  type RoutingStrategy,
  type ScanConsistency,
  type WorkbookConnection,
} from "./api";
import {
  applyFix,
  buildConfig,
  defaultTargetName,
  emptyRoute,
  type FormState,
  MAX_ROUTES,
  PROXY_PATHS,
  parseAddress,
  parsePath,
  type RouteDraft,
  type RouteFix,
  type RouteWarning,
  routesFromConnectionString,
  routeWarning,
  SERVICE_NAMES,
  SERVICE_PORTS,
  sameNodeAnalytics,
  serviceUrl,
  targetWarning,
  toDrafts,
  usesSameNodes,
  validateForm,
} from "./couchbase-form";
import { CouchbaseIcon } from "./couchbase-icon";

const STRATEGY_OPTIONS: { value: RoutingStrategy; label: string }[] = [
  { value: "fastest", label: "Fastest node" },
  { value: "ordered", label: "In order (first reachable)" },
  { value: "round_robin", label: "Round robin" },
];

const STRATEGY_HINT: Record<RoutingStrategy, string> = {
  fastest: "Pings every node and uses the quickest. Re-ranked every 5 minutes.",
  ordered: "Uses the first node. Later nodes are only used when earlier ones are down.",
  round_robin: "Each request starts at the next node. Unreachable nodes are skipped.",
};

const CONSISTENCY_OPTIONS: { value: ScanConsistency; label: string }[] = [
  { value: "not_bounded", label: "Not bounded (fastest)" },
  { value: "request_plus", label: "Request plus (read your own writes)" },
];

const smallInput =
  "h-32 w-full min-w-0 rounded-input border border-line bg-field px-8 text-label-small text-primary outline-none placeholder:text-placeholder focus:border-line-focus focus:ring-1 focus:ring-line-focus aria-invalid:border-error";

function emptyForm(): FormState {
  return {
    name: "",
    username: "",
    password: "",
    editing: false,
    bucket: "",
    scope: "",
    readonly: true,
    queryRoutes: [emptyRoute()],
    analyticsEnabled: false,
    analyticsSameNodes: true,
    analyticsRoutes: [emptyRoute()],
    strategy: "fastest",
    consistency: "not_bounded",
    parallelism: "",
    timeoutSeconds: "30",
    tlsVerify: true,
    caCertificate: "",
  };
}

function formFrom(connection: WorkbookConnection | null): FormState {
  if (!connection || !connection.couchbase) return emptyForm();
  const config = connection.couchbase;
  const analytics = config.analytics;
  const sameNodes = analytics ? usesSameNodes(config.query.routes, analytics.routes) : true;
  return {
    name: connection.name,
    username: config.username,
    password: "",
    editing: true,
    bucket: config.bucket ?? "",
    scope: config.scope ?? "",
    readonly: config.readonly,
    queryRoutes: toDrafts(config.query.routes),
    analyticsEnabled: analytics !== null,
    analyticsSameNodes: sameNodes,
    analyticsRoutes: analytics && !sameNodes ? toDrafts(analytics.routes) : [emptyRoute()],
    strategy: config.routing.strategy,
    consistency: config.routing.scanConsistency,
    parallelism: config.routing.maxParallelism ? String(config.routing.maxParallelism) : "",
    timeoutSeconds: String(config.timeoutSeconds),
    tlsVerify: config.query.tlsVerify,
    caCertificate: config.query.caCertificate ?? "",
  };
}

function Step({
  number,
  title,
  description,
  aside,
  children,
}: {
  number: number;
  title: string;
  description?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-12 rounded-control border border-line p-14">
      <div className="flex items-start justify-between gap-12">
        <div className="flex min-w-0 items-start gap-10">
          <span className="inline-flex size-22 shrink-0 items-center justify-center rounded-full bg-subtle text-caption font-medium tabular-nums text-primary">
            {number}
          </span>
          <div className="min-w-0">
            <h3 className="text-label-strong text-primary">{title}</h3>
            {description && <p className="mt-2 text-caption text-secondary">{description}</p>}
          </div>
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

function IconButton({
  label,
  onPress,
  disabled,
  children,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onPress}
      className="inline-flex size-28 shrink-0 items-center justify-center rounded-control text-secondary hover:bg-subtle hover:text-primary focus-visible:outline-2 focus-visible:outline-line-focus disabled:pointer-events-none disabled:opacity-30"
    >
      {children}
    </button>
  );
}

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="inline-flex h-32 shrink-0 rounded-input border border-line bg-subtle/60 p-2">
      <legend className="sr-only">{label}</legend>
      {options.map((option) => (
        <label
          key={option.value}
          className={`inline-flex cursor-pointer items-center rounded-[5px] px-10 text-caption has-focus-visible:outline-2 has-focus-visible:outline-line-focus ${
            value === option.value
              ? "bg-canvas font-medium text-primary shadow-sm"
              : "text-secondary hover:text-primary"
          }`}
        >
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={value === option.value}
            onChange={() => onChange(option.value)}
            className="sr-only"
          />
          {option.label}
        </label>
      ))}
    </fieldset>
  );
}

function Switch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-20 w-36 shrink-0 items-center rounded-full outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus ${
        checked ? "bg-action" : "bg-line"
      }`}
    >
      <span
        className={`inline-block size-16 rounded-full bg-canvas shadow transition-transform ${
          checked ? "translate-x-18" : "translate-x-2"
        }`}
      />
    </button>
  );
}

function RouteStatus({ result, testing }: { result?: RouteTestResult; testing: boolean }) {
  if (testing) {
    return (
      <LoaderCircle aria-label="Testing" className="size-14 shrink-0 animate-spin text-secondary" />
    );
  }
  if (!result) return null;
  return result.ok ? (
    <span className="inline-flex shrink-0 items-center gap-4 text-caption tabular-nums text-[#047857]">
      <CircleCheck aria-hidden className="size-14" />
      {result.latencyMs} ms
    </span>
  ) : (
    <span className="inline-flex shrink-0 items-center gap-4 text-caption text-error">
      <CircleX aria-hidden className="size-14" />
      Failed
    </span>
  );
}

function Hint({ tone, children }: { tone: "info" | "warn" | "error"; children: ReactNode }) {
  const tones = {
    info: "text-secondary",
    warn: "text-[#92400e]",
    error: "text-error",
  } as const;
  return (
    <div className={`flex items-start gap-6 text-caption ${tones[tone]}`}>
      {tone === "warn" && <TriangleAlert aria-hidden className="mt-1 size-13 shrink-0" />}
      {tone === "error" && <CircleX aria-hidden className="mt-1 size-13 shrink-0" />}
      <div className="min-w-0 break-words">{children}</div>
    </div>
  );
}

function WarningHint({
  warning,
  onFix,
}: {
  warning: RouteWarning;
  onFix?: (fix: RouteFix) => void;
}) {
  return (
    <Hint tone="warn">
      {warning.message}
      {onFix &&
        warning.fixes?.map((fix) => (
          <button
            key={fix.label}
            type="button"
            onClick={() => onFix(fix)}
            className="ml-6 font-medium underline underline-offset-2 hover:text-primary"
          >
            {fix.label}
          </button>
        ))}
    </Hint>
  );
}

function targetLabel(target: RouteTargetOption) {
  const where = target.targetHost ? ` — ${target.targetHost}:${target.targetPort}` : "";
  return `${target.name}${where}${target.access ? "" : " (needs access)"}`;
}

function TargetSelect({
  id,
  value,
  targets,
  canCreate,
  invalid,
  onChange,
  onCreate,
}: {
  id: string;
  value: string;
  targets: RouteTargetOption[];
  canCreate: boolean;
  invalid: boolean;
  onChange: (targetId: string) => void;
  onCreate: () => void;
}) {
  const groups = new Map<string, RouteTargetOption[]>();
  for (const target of targets) {
    const key = target.tunnelName || "Other tunnels";
    groups.set(key, [...(groups.get(key) ?? []), target]);
  }
  return (
    <select
      id={id}
      aria-label="Tunnel target"
      aria-invalid={invalid || undefined}
      value={value}
      onChange={(event) => {
        if (event.target.value === "__new__") onCreate();
        else onChange(event.target.value);
      }}
      className={`${smallInput} flex-1`}
    >
      <option value="">
        {targets.length ? "Choose a tunnel target…" : "No HTTP tunnel targets yet"}
      </option>
      {[...groups].map(([tunnel, items]) => (
        <optgroup key={tunnel} label={`via ${tunnel}`}>
          {items.map((target) => (
            <option key={target.id} value={target.id}>
              {targetLabel(target)}
            </option>
          ))}
        </optgroup>
      ))}
      {canCreate && <option value="__new__">+ New target on one of your tunnels…</option>}
    </select>
  );
}

function NewTargetForm({
  service,
  tunnels,
  onCancel,
  onCreated,
}: {
  service: CouchbaseService;
  tunnels: Tunnel[];
  onCancel: () => void;
  onCreated: (target: { id: string; path: string }) => Promise<void>;
}) {
  const [tunnelId, setTunnelId] = useState(tunnels[0]?.id ?? "");
  const [address, setAddress] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const parsed = address.trim() ? parseAddress(address, service) : null;
  const warning = parsed?.ok ? routeWarning(service, parsed.address) : null;
  const ports = SERVICE_PORTS[service];
  const tunnel = tunnels.find((item) => item.id === tunnelId);

  const create = async () => {
    if (!tunnel) return setError("Choose a tunnel.");
    if (!parsed?.ok) return setError(parsed?.message ?? "Enter the node address.");
    setBusy(true);
    setError(null);
    try {
      const { scheme, host, port } = parsed.address;
      const response = await tunnelsApi.createTarget(tunnel.id, {
        name: name.trim() || defaultTargetName(service, parsed.address),
        description: `Couchbase ${SERVICE_NAMES[service]} service`,
        environment: "",
        protocol: scheme,
        targetHost: host,
        targetPort: port,
        databaseName: null,
        tlsMode: scheme === "https" ? "prefer" : "disable",
        tlsServerName: null,
        requestPolicy: tunnel.ownerTeamId ? "team" : "everyone",
        autoAccess: "none",
        allowBastionLoopback: false,
        maxConnections: 16,
        enabled: true,
      });
      await onCreated({ id: response.target.id, path: parsed.address.basePath });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the target.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-8 flex flex-col gap-10 rounded-control border border-line bg-canvas p-12">
      <div>
        <p className="text-label-strong text-primary">New tunnel target</p>
        <p className="mt-2 text-caption text-secondary">
          Use the node's address as the tunnel's last SSH hop sees it — usually a private IP or
          internal host name.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-10 sm:grid-cols-2">
        <Field label="Tunnel">
          <select
            value={tunnelId}
            onChange={(event) => setTunnelId(event.target.value)}
            className={smallInput}
          >
            {tunnels.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
                {item.hops.length ? ` (${item.hops[item.hops.length - 1]?.host})` : ""}
                {item.enabled ? "" : " — disabled"}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Node address">
          <input
            value={address}
            spellCheck={false}
            autoCapitalize="none"
            aria-invalid={parsed?.ok === false || undefined}
            onChange={(event) => setAddress(event.target.value)}
            placeholder={`10.0.1.20 or https://cb.internal${PROXY_PATHS[service]}`}
            className={`${smallInput} font-mono`}
          />
        </Field>
      </div>
      {parsed?.ok ? (
        <Hint tone="info">
          Tester will call{" "}
          <span className="font-mono text-primary">{serviceUrl(parsed.address, service)}</span>{" "}
          through {tunnel?.name ?? "the tunnel"}.
        </Hint>
      ) : parsed ? (
        <Hint tone="error">{parsed.message}</Hint>
      ) : (
        <Hint tone="info">
          Port defaults to {ports.http}, or {ports.https} with https://. Behind a proxy, add its
          path, e.g. {PROXY_PATHS[service]}; the port then defaults to 80 or 443.
        </Hint>
      )}
      {warning && (
        <WarningHint
          warning={warning}
          onFix={(fix) => setAddress(applyFix(address, service, fix))}
        />
      )}
      <Field label="Target name" hint="Shown in Tunnels and in the route list.">
        <input
          value={name}
          maxLength={80}
          onChange={(event) => setName(event.target.value)}
          placeholder={
            parsed?.ok
              ? defaultTargetName(service, parsed.address)
              : `Couchbase ${SERVICE_NAMES[service]}`
          }
          className={smallInput}
        />
      </Field>
      {error && <Hint tone="error">{error}</Hint>}
      <div className="flex justify-end gap-6">
        <Action small tone="ghost" onPress={onCancel}>
          Cancel
        </Action>
        <Action
          small
          tone="primary"
          disabled={busy || !tunnel || !parsed?.ok}
          onPress={() => void create()}
        >
          {busy ? "Creating…" : "Create and use target"}
        </Action>
      </div>
    </div>
  );
}

function RouteRow({
  service,
  route,
  index,
  count,
  targets,
  tunnels,
  result,
  testing,
  errors,
  onChange,
  onMove,
  onRemove,
  onRefreshTargets,
}: {
  service: CouchbaseService;
  route: RouteDraft;
  index: number;
  count: number;
  targets: RouteTargetOption[];
  tunnels: Tunnel[];
  result?: RouteTestResult;
  testing: boolean;
  errors: Record<string, string>;
  onChange: (patch: Partial<RouteDraft>) => void;
  onMove: (delta: number) => void;
  onRemove: () => void;
  onRefreshTargets: () => Promise<void>;
}) {
  const [creating, setCreating] = useState(false);
  const prefix = `${service}.routes.${index}`;
  const error =
    errors[`${prefix}.url`] ??
    errors[`${prefix}.targetId`] ??
    errors[`${prefix}.path`] ??
    errors[`${prefix}.label`];
  const ports = SERVICE_PORTS[service];
  const parsed =
    route.kind === "direct" && route.url.trim() ? parseAddress(route.url, service) : null;
  const target = targets.find((item) => item.id === route.targetId);
  const warning =
    route.kind === "direct"
      ? parsed?.ok
        ? routeWarning(service, parsed.address)
        : null
      : targetWarning(service, target, route.path);
  const tunnelPath = route.kind === "tunnel" ? parsePath(route.path) : null;
  const applyRouteFix = (fix: RouteFix) => {
    if (route.kind === "direct") onChange({ url: applyFix(route.url, service, fix) });
    else if (fix.basePath !== undefined) onChange({ path: fix.basePath });
  };
  const inputId = `${prefix}.input`;

  return (
    <li className="rounded-control border border-line bg-subtle/30 p-8">
      <div className="flex flex-wrap items-center gap-6 sm:flex-nowrap">
        <span className="w-16 shrink-0 text-center text-caption tabular-nums text-secondary">
          {index + 1}
        </span>
        <Segmented<RouteKind>
          label={`Node ${index + 1} connection`}
          value={route.kind}
          onChange={(kind) => {
            onChange({ kind });
            setCreating(false);
          }}
          options={[
            { value: "direct", label: "Direct" },
            { value: "tunnel", label: "SSH tunnel" },
          ]}
        />
        {route.kind === "direct" ? (
          <input
            id={inputId}
            aria-label={`Node ${index + 1} address`}
            aria-invalid={Boolean(error) || parsed?.ok === false || undefined}
            value={route.url}
            spellCheck={false}
            autoCapitalize="none"
            onChange={(event) => onChange({ url: event.target.value })}
            placeholder={`cb${index + 1}.example.com or https://cb.example.com${PROXY_PATHS[service]}`}
            className={`${smallInput} flex-1 font-mono`}
          />
        ) : (
          <TargetSelect
            id={inputId}
            value={route.targetId}
            targets={targets}
            canCreate={tunnels.length > 0}
            invalid={Boolean(error)}
            onChange={(targetId) => onChange({ targetId })}
            onCreate={() => setCreating(true)}
          />
        )}
        <RouteStatus result={result} testing={testing} />
        <div className="flex shrink-0 items-center">
          <IconButton label="Move up" onPress={() => onMove(-1)} disabled={index === 0}>
            <ArrowUp aria-hidden className="size-14" />
          </IconButton>
          <IconButton label="Move down" onPress={() => onMove(1)} disabled={index === count - 1}>
            <ArrowDown aria-hidden className="size-14" />
          </IconButton>
          <IconButton label="Remove node" onPress={onRemove} disabled={count === 1}>
            <Trash2 aria-hidden className="size-14" />
          </IconButton>
        </div>
      </div>

      <div className="mt-6 flex flex-col gap-4 pl-22">
        {route.kind === "direct" && parsed?.ok && !error && (
          <Hint tone="info">
            <span className="inline-flex items-center gap-4">
              <ArrowRight aria-hidden className="size-12" />
              <span className="font-mono">{serviceUrl(parsed.address, service)}</span>
            </span>
          </Hint>
        )}
        {route.kind === "direct" && !route.url.trim() && !error && (
          <Hint tone="info">
            Host name or IP the server can reach. Port defaults to {ports.http} ({ports.https} with
            https://). Behind an ingress or the Web Console, add the path, e.g.{" "}
            <span className="font-mono">https://cb.example.com{PROXY_PATHS[service]}</span> — the
            port then defaults to 443.
          </Hint>
        )}
        {route.kind === "direct" && parsed && !parsed.ok && !error && (
          <Hint tone="error">{parsed.message}</Hint>
        )}
        {route.kind === "tunnel" && target && (
          <Hint tone="info">
            via {target.tunnelName ?? "tunnel"} to{" "}
            <span className="font-mono">
              {target.protocol}://{target.targetHost}:{target.targetPort}
              {tunnelPath?.ok ? tunnelPath.basePath : ""}/{service}/service
            </span>{" "}
            <Badge
              tone={
                target.state === "ready" ? "good" : target.state === "failed" ? "bad" : "neutral"
              }
            >
              {target.state}
            </Badge>
            {!target.access && (
              <>
                {" "}
                You need access to this target.{" "}
                <Link to="/tunnels" className="text-action underline">
                  Request it in Tunnels
                </Link>
                .
              </>
            )}
          </Hint>
        )}
        {route.kind === "tunnel" && targets.length === 0 && tunnels.length === 0 && !creating && (
          <Hint tone="info">
            No HTTP or HTTPS tunnel targets are visible to you. Add a tunnel or ask its owner for a
            target in{" "}
            <Link to="/tunnels" className="text-action underline">
              Tunnels
            </Link>
            .
          </Hint>
        )}
        {route.kind === "tunnel" && !route.targetId && tunnels.length > 0 && !creating && (
          <Hint tone="info">
            Not listed?{" "}
            <button
              type="button"
              onClick={() => setCreating(true)}
              className="font-medium text-action underline underline-offset-2"
            >
              Add this node as a target on your tunnel
            </button>
          </Hint>
        )}
        {route.kind === "tunnel" && route.targetId && (
          <input
            aria-label={`Node ${index + 1} path prefix`}
            aria-invalid={tunnelPath?.ok === false || undefined}
            value={route.path}
            spellCheck={false}
            autoCapitalize="none"
            maxLength={200}
            onChange={(event) => onChange({ path: event.target.value })}
            placeholder={`Path prefix (optional), e.g. ${PROXY_PATHS[service]}`}
            className={`${smallInput} h-28 max-w-320 font-mono`}
          />
        )}
        {tunnelPath && !tunnelPath.ok && !error && <Hint tone="error">{tunnelPath.message}</Hint>}
        {warning && <WarningHint warning={warning} onFix={applyRouteFix} />}
        {error && <Hint tone="error">{error}</Hint>}
        {result && !result.ok && result.message && (
          <Hint tone="error">Test failed: {result.message}</Hint>
        )}
        {count > 1 && (
          <input
            aria-label={`Node ${index + 1} label`}
            value={route.label}
            maxLength={60}
            onChange={(event) => onChange({ label: event.target.value })}
            placeholder="Label (optional), e.g. Primary"
            className={`${smallInput} h-28 max-w-240`}
          />
        )}
      </div>

      {creating && route.kind === "tunnel" && (
        <NewTargetForm
          service={service}
          tunnels={tunnels}
          onCancel={() => setCreating(false)}
          onCreated={async (created) => {
            await onRefreshTargets();
            onChange({ targetId: created.id, path: created.path });
            setCreating(false);
          }}
        />
      )}
    </li>
  );
}

function RouteList({
  service,
  routes,
  onChange,
  results,
  ...shared
}: {
  service: CouchbaseService;
  routes: RouteDraft[];
  onChange: (routes: RouteDraft[]) => void;
  results?: RouteTestResult[];
  targets: RouteTargetOption[];
  tunnels: Tunnel[];
  testing: boolean;
  errors: Record<string, string>;
  onRefreshTargets: () => Promise<void>;
}) {
  const move = (index: number, delta: number) => {
    const next = [...routes];
    const [item] = next.splice(index, 1);
    if (!item) return;
    next.splice(index + delta, 0, item);
    onChange(next);
  };
  const last = routes[routes.length - 1];
  return (
    <div className="flex flex-col gap-8">
      <ul className="flex flex-col gap-8">
        {routes.map((route, index) => (
          <RouteRow
            key={route.key}
            service={service}
            route={route}
            index={index}
            count={routes.length}
            result={results?.find((item) => item.index === index)}
            onChange={(patch) =>
              onChange(routes.map((item, i) => (i === index ? { ...item, ...patch } : item)))
            }
            onMove={(delta) => move(index, delta)}
            onRemove={() => onChange(routes.filter((_, i) => i !== index))}
            {...shared}
          />
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-8">
        <p className="text-caption text-secondary">
          {routes.length > 1
            ? "Tester fails over between nodes. Pick how in Advanced options."
            : "Add more nodes for failover."}
        </p>
        <Action
          small
          tone="secondary"
          disabled={routes.length >= MAX_ROUTES}
          onPress={() => onChange([...routes, emptyRoute(last?.kind ?? "direct")])}
        >
          <Plus aria-hidden className="size-14" /> Add node
        </Action>
      </div>
    </div>
  );
}

function ConnectionStringFill({ onFill }: { onFill: (text: string) => string | null }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  if (!open) {
    return (
      <Action small tone="ghost" onPress={() => setOpen(true)}>
        <ClipboardPaste aria-hidden className="size-14" /> Paste connection string
      </Action>
    );
  }
  const fill = () => {
    const problem = onFill(text);
    setError(problem);
    if (!problem) {
      setText("");
      setOpen(false);
    }
  };
  return (
    <div className="flex flex-col gap-6 rounded-control border border-dashed border-line p-10">
      <label htmlFor="couchbase-connection-string" className="text-label text-primary">
        Connection string
      </label>
      <div className="flex items-center gap-8">
        <input
          id="couchbase-connection-string"
          // biome-ignore lint/a11y/noAutofocus: opened on demand by the user
          autoFocus
          value={text}
          spellCheck={false}
          autoCapitalize="none"
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              fill();
            }
          }}
          placeholder="couchbases://cb1.example.com,cb2.example.com"
          className={`${smallInput} flex-1 font-mono`}
        />
        <Action small tone="primary" onPress={fill} disabled={!text.trim()}>
          Fill nodes
        </Action>
        <Action small tone="ghost" onPress={() => setOpen(false)}>
          Cancel
        </Action>
      </div>
      {error ? (
        <Hint tone="error">{error}</Hint>
      ) : (
        <Hint tone="info">
          Replaces the node list with one direct route per host, on the Query and Analytics ports.
          couchbases:// uses TLS.
        </Hint>
      )}
    </div>
  );
}

function TestSummary({
  result,
  analyticsEnabled,
}: {
  result: ConnectionTestResult;
  analyticsEnabled: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-12 gap-y-4 text-caption" role="status">
      {(result.services ?? [])
        .filter((service) => service.service === "query" || analyticsEnabled)
        .map((service) => {
          const ok = service.routes.filter((route) => route.ok).length;
          const serviceName = SERVICE_NAMES[service.service as CouchbaseService] ?? service.service;
          return (
            <span
              key={service.service}
              className={`inline-flex items-center gap-4 ${service.ok ? "text-[#047857]" : "text-error"}`}
            >
              {service.ok ? (
                <CircleCheck aria-hidden className="size-14" />
              ) : (
                <CircleX aria-hidden className="size-14" />
              )}
              {serviceName}: {ok} of {service.routes.length} reachable
            </span>
          );
        })}
    </div>
  );
}

export interface CouchbaseConnectionDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  connection: WorkbookConnection | null;
  onSaved: (connection: WorkbookConnection) => void;
  onDeleted: (connectionId: string) => void;
}

const ADVANCED_FIELDS = [
  "timeoutSeconds",
  "routing.maxParallelism",
  "query.caCertificate",
  "analytics.caCertificate",
];

export function CouchbaseConnectionDialog({
  isOpen,
  onOpenChange,
  connection,
  onSaved,
  onDeleted,
}: CouchbaseConnectionDialogProps) {
  const editing = connection !== null;
  const [form, setForm] = useState<FormState>(emptyForm);
  const [targets, setTargets] = useState<RouteTargetOption[]>([]);
  const [tunnels, setTunnels] = useState<Tunnel[]>([]);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [validateMode, setValidateMode] = useState<"save" | "test" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const update = (patch: Partial<FormState>) => setForm((current) => ({ ...current, ...patch }));

  const refreshTargets = async () => {
    try {
      const response = await get<{ targets: RouteTargetOption[] }>(
        `${connectionsApi.base}/route-targets`,
      );
      setTargets(response.targets);
    } catch {
      setTargets([]);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setForm(formFrom(connection));
    setServerErrors({});
    setValidateMode(null);
    setError(null);
    setTestResult(null);
    setConfirmDelete(false);
    setAdvancedOpen(false);
    void refreshTargets();
    void tunnelsApi
      .list()
      .then((response) => setTunnels(response.tunnels))
      .catch(() => setTunnels([]));
  }, [isOpen, connection]);

  const formKey = JSON.stringify(form);
  useEffect(() => {
    setTestResult(null);
    setServerErrors({});
    setError(null);
  }, [formKey]);

  const clientErrors = useMemo(
    () => (validateMode ? validateForm(form, validateMode) : {}),
    [form, validateMode],
  );
  const errors = { ...serverErrors, ...clientErrors };
  const analyticsErrors = Object.entries(errors)
    .filter(([key]) => key.startsWith("analytics.") && form.analyticsSameNodes)
    .map(([, message]) => message);

  const queryHasTunnel = form.queryRoutes.some((route) => route.kind === "tunnel");
  const derivedAnalytics = form.analyticsSameNodes ? sameNodeAnalytics(form.queryRoutes) : null;
  const multipleRoutes =
    form.queryRoutes.length > 1 ||
    (form.analyticsEnabled && !form.analyticsSameNodes && form.analyticsRoutes.length > 1);

  const resultsFor = (service: CouchbaseService) =>
    testResult?.services?.find((item) => item.service === service)?.routes;

  const check = (mode: "save" | "test") => {
    const found = validateForm(form, mode);
    setValidateMode(mode);
    if (Object.keys(found).length === 0) return true;
    setError("Fix the highlighted fields first.");
    if (ADVANCED_FIELDS.some((key) => key in found)) setAdvancedOpen(true);
    return false;
  };

  const showError = (err: unknown, fallback: string) => {
    if (err instanceof ApiError) {
      setServerErrors(err.fields);
      setError(err.message);
      if (ADVANCED_FIELDS.some((key) => key in err.fields)) setAdvancedOpen(true);
    } else {
      setError(err instanceof Error ? err.message : fallback);
    }
  };

  const fillFromConnectionString = (text: string): string | null => {
    const query = routesFromConnectionString(text, "query");
    const analytics = routesFromConnectionString(text, "analytics");
    if (!query || !analytics) {
      return "Use couchbase://host1,host2, couchbases://host, or http(s)://host:port.";
    }
    update({
      queryRoutes: toDrafts(query),
      analyticsRoutes: toDrafts(analytics),
      analyticsSameNodes: true,
    });
    return null;
  };

  const runTest = async () => {
    setError(null);
    if (!check("test")) return;
    setTesting(true);
    setTestResult(null);
    try {
      const result = await post<ConnectionTestResult>(`${connectionsApi.base}/test`, {
        couchbase: buildConfig(form),
        password: form.password || null,
        connectionId: connection?.id ?? null,
      });
      setTestResult(result);
    } catch (err: unknown) {
      showError(err, "Could not test the connection.");
    } finally {
      setTesting(false);
    }
  };

  const save = async () => {
    setError(null);
    if (!check("save")) return;
    setSaving(true);
    try {
      const body = {
        name: form.name.trim(),
        couchbase: buildConfig(form),
        password: form.password || null,
      };
      const response = editing
        ? await put<{ connection: WorkbookConnection }>(connectionsApi.item(connection.id), body)
        : await post<{ connection: WorkbookConnection }>(connectionsApi.base, body);
      onOpenChange(false);
      onSaved(response.connection);
    } catch (err: unknown) {
      showError(err, "Could not save the connection.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!connection) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    try {
      await del(connectionsApi.item(connection.id));
      onOpenChange(false);
      onDeleted(connection.id);
    } catch (err: unknown) {
      showError(err, "Could not delete the connection.");
    }
  };

  const shared = {
    targets,
    tunnels,
    testing,
    errors,
    onRefreshTargets: refreshTargets,
  };

  const advancedSummary = [
    multipleRoutes ? STRATEGY_OPTIONS.find((item) => item.value === form.strategy)?.label : null,
    `${form.timeoutSeconds || "30"} s timeout`,
    form.consistency === "request_plus" ? "request plus" : null,
    form.tlsVerify ? "TLS verified" : "TLS not verified",
    form.caCertificate.trim() ? "custom CA" : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <DialogShell
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      width="max-w-760"
      title={editing ? `Edit ${connection.name}` : "New Couchbase connection"}
      description={
        <span className="flex items-center gap-8">
          <CouchbaseIcon className="size-20 shrink-0" />
          Connect to a cluster's Query service, and optionally its Analytics service.
        </span>
      }
    >
      <form
        noValidate
        className="flex flex-col gap-12"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <Step
          number={1}
          title="Cluster sign-in"
          description="A Couchbase user with query permissions."
        >
          <Field label="Connection name" error={errors.name}>
            <TextInput
              value={form.name}
              onChange={(name) => update({ name })}
              maxLength={64}
              autoFocus
              placeholder="Orders cluster (prod)"
            />
          </Field>
          <div className="grid grid-cols-1 gap-10 sm:grid-cols-2">
            <Field label="Username" error={errors.username}>
              <TextInput
                value={form.username}
                onChange={(username) => update({ username })}
                autoComplete="off"
                placeholder="Administrator"
              />
            </Field>
            <Field
              label="Password"
              error={errors.password}
              hint={
                editing
                  ? "Leave blank to keep the saved password."
                  : "Encrypted on this server and never sent back."
              }
            >
              <TextInput
                value={form.password}
                onChange={(password) => update({ password })}
                type="password"
                autoComplete="new-password"
                placeholder={editing ? "••••••••" : undefined}
              />
            </Field>
            <Field label="Default bucket" hint="Optional." error={errors.bucket}>
              <TextInput
                value={form.bucket}
                onChange={(bucket) => update({ bucket })}
                placeholder="travel-sample"
              />
            </Field>
            <Field
              label="Default scope"
              hint="Optional. Lets statements use collection names alone."
              error={errors.scope}
            >
              <TextInput
                value={form.scope}
                onChange={(scope) => update({ scope })}
                placeholder="inventory"
              />
            </Field>
          </div>
          <Checkbox checked={form.readonly} onChange={(readonly) => update({ readonly })}>
            <span className="text-label">Read-only (recommended)</span>
            <span className="block text-caption text-secondary">
              Couchbase rejects INSERT, UPDATE, DELETE, and DDL from this connection.
            </span>
          </Checkbox>
        </Step>

        <Step
          number={2}
          title="Query service"
          description={`Where Tester sends N1QL / SQL++. Port ${SERVICE_PORTS.query.http}, or ${SERVICE_PORTS.query.https} with TLS.`}
        >
          <ConnectionStringFill onFill={fillFromConnectionString} />
          <RouteList
            service="query"
            routes={form.queryRoutes}
            onChange={(queryRoutes) => update({ queryRoutes })}
            results={resultsFor("query")}
            {...shared}
          />
        </Step>

        <Step
          number={3}
          title="Analytics service"
          description={
            form.analyticsEnabled
              ? `Runs SQL++ for Analytics. Port ${SERVICE_PORTS.analytics.http}, or ${SERVICE_PORTS.analytics.https} with TLS.`
              : "Optional. Turn on if the cluster runs the Analytics service."
          }
          aside={
            <Switch
              label="Connect to the Analytics service"
              checked={form.analyticsEnabled}
              onChange={(analyticsEnabled) =>
                update({
                  analyticsEnabled,
                  analyticsSameNodes: analyticsEnabled
                    ? !queryHasTunnel && form.analyticsSameNodes
                    : form.analyticsSameNodes,
                })
              }
            />
          }
        >
          {form.analyticsEnabled && (
            <>
              <Segmented<"same" | "custom">
                label="Analytics nodes"
                value={form.analyticsSameNodes ? "same" : "custom"}
                onChange={(value) => update({ analyticsSameNodes: value === "same" })}
                options={[
                  { value: "same", label: "Same nodes as Query" },
                  { value: "custom", label: "Different nodes or tunnels" },
                ]}
              />
              {form.analyticsSameNodes ? (
                <div className="flex flex-col gap-6">
                  {queryHasTunnel ? (
                    <Hint tone="warn">
                      Query uses tunnel targets, which point at one port only. Choose “Different
                      nodes or tunnels” and pick Analytics targets.
                    </Hint>
                  ) : derivedAnalytics && derivedAnalytics.length > 0 ? (
                    <ul className="flex flex-col gap-4 rounded-control border border-line bg-subtle/30 p-8">
                      {derivedAnalytics.map((route, index) => {
                        const result = resultsFor("analytics")?.find(
                          (item) => item.index === index,
                        );
                        return (
                          <li key={`${route.url}-${index}`} className="flex flex-col gap-2">
                            <div className="flex items-center gap-8">
                              <span className="w-16 shrink-0 text-center text-caption tabular-nums text-secondary">
                                {index + 1}
                              </span>
                              <span className="min-w-0 flex-1 truncate font-mono text-caption text-primary">
                                {route.url}/analytics/service
                              </span>
                              <RouteStatus result={result} testing={testing} />
                            </div>
                            {result && !result.ok && result.message && (
                              <div className="pl-24">
                                <Hint tone="error">Test failed: {result.message}</Hint>
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <Hint tone="info">
                      Enter the Query nodes above; Analytics will use the same hosts.
                    </Hint>
                  )}
                  {analyticsErrors.map((message) => (
                    <Hint key={message} tone="error">
                      {message}
                    </Hint>
                  ))}
                </div>
              ) : (
                <RouteList
                  service="analytics"
                  routes={form.analyticsRoutes}
                  onChange={(analyticsRoutes) => update({ analyticsRoutes })}
                  results={resultsFor("analytics")}
                  {...shared}
                />
              )}
            </>
          )}
        </Step>

        <section className="rounded-control border border-line">
          <button
            type="button"
            aria-expanded={advancedOpen}
            onClick={() => setAdvancedOpen((open) => !open)}
            className="flex w-full items-center gap-10 rounded-control px-14 py-12 text-left outline-none hover:bg-subtle/50 focus-visible:outline-2 focus-visible:outline-line-focus"
          >
            <ChevronDown
              aria-hidden
              className={`size-16 shrink-0 text-secondary transition-transform ${advancedOpen ? "" : "-rotate-90"}`}
            />
            <span className="text-label-strong text-primary">Advanced options</span>
            <span className="min-w-0 flex-1 truncate text-right text-caption text-secondary">
              {advancedSummary}
            </span>
          </button>
          {advancedOpen && (
            <div className="flex flex-col gap-12 border-t border-line p-14">
              <div className="grid grid-cols-1 gap-10 sm:grid-cols-2">
                <Field
                  label="Node selection"
                  hint={
                    multipleRoutes
                      ? STRATEGY_HINT[form.strategy]
                      : "Only matters when a service has more than one node."
                  }
                >
                  <Select
                    value={form.strategy}
                    onChange={(strategy) => update({ strategy })}
                    options={STRATEGY_OPTIONS}
                  />
                </Field>
                <Field label="Scan consistency">
                  <Select
                    value={form.consistency}
                    onChange={(consistency) => update({ consistency })}
                    options={CONSISTENCY_OPTIONS}
                  />
                </Field>
                <Field label="Timeout (seconds)" hint="1 to 600." error={errors.timeoutSeconds}>
                  <TextInput
                    value={form.timeoutSeconds}
                    onChange={(timeoutSeconds) => update({ timeoutSeconds })}
                    type="number"
                    min={1}
                    max={600}
                  />
                </Field>
                <Field
                  label="Max parallelism"
                  hint="Query only. Blank uses the server default."
                  error={errors["routing.maxParallelism"]}
                >
                  <TextInput
                    value={form.parallelism}
                    onChange={(parallelism) => update({ parallelism })}
                    type="number"
                    min={1}
                    max={64}
                  />
                </Field>
              </div>
              <Checkbox checked={form.tlsVerify} onChange={(tlsVerify) => update({ tlsVerify })}>
                Verify TLS certificates on https:// nodes
              </Checkbox>
              <Field
                label="CA certificate"
                hint="Optional PEM for clusters signed by a private certificate authority."
                error={errors["query.caCertificate"] ?? errors["analytics.caCertificate"]}
              >
                <TextArea
                  value={form.caCertificate}
                  onChange={(caCertificate) => update({ caCertificate })}
                  rows={3}
                  mono
                  placeholder="-----BEGIN CERTIFICATE-----"
                />
              </Field>
            </div>
          )}
        </section>

        <div className="sticky bottom-0 -mx-16 -mb-16 flex flex-col gap-8 rounded-b-control border-t border-line bg-canvas px-16 pt-12 pb-16">
          <ErrorLine>{error}</ErrorLine>
          {testResult && (
            <TestSummary result={testResult} analyticsEnabled={form.analyticsEnabled} />
          )}
          <div className="flex items-center justify-between gap-8">
            <div>
              {editing && (
                <Action tone="danger" onPress={() => void remove()}>
                  <Trash2 aria-hidden className="size-14" />
                  {confirmDelete ? "Click again to delete" : "Delete"}
                </Action>
              )}
            </div>
            <div className="flex items-center gap-8">
              <Action onPress={() => void runTest()} disabled={testing || saving}>
                {testing ? (
                  <LoaderCircle aria-hidden className="size-14 animate-spin" />
                ) : (
                  <Gauge aria-hidden className="size-14" />
                )}
                {testing ? "Testing…" : "Test connection"}
              </Action>
              <Action tone="primary" type="submit" disabled={saving || testing}>
                {saving ? "Saving…" : editing ? "Save changes" : "Create connection"}
              </Action>
            </div>
          </div>
        </div>
      </form>
    </DialogShell>
  );
}
