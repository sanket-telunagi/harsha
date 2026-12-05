import { ChevronDown, ChevronRight, Database, Eye, Folder, Layers, Search } from "lucide-react";
import { useMemo, useState } from "react";
import type { WorkbookSchema, WorkbookTable } from "./api";
import { OverlayScrollArea } from "./overlay-scroll-area";

type CbScopeNode = { key: string; name: string; collections: WorkbookTable[] };
type CbBucketNode = {
  key: string;
  name: string;
  bucketOnly?: WorkbookTable;
  scopes: CbScopeNode[];
  collectionCount: number;
};
type CbDataverseNode = { key: string; name: string; datasets: WorkbookTable[] };

function buildQueryTree(tables: WorkbookTable[]): CbBucketNode[] {
  const buckets = new Map<string, CbBucketNode>();

  const bucketNode = (name: string) => {
    let node = buckets.get(name);
    if (!node) {
      node = { key: `b:${name}`, name, scopes: [], collectionCount: 0 };
      buckets.set(name, node);
    }
    return node;
  };

  for (const table of tables) {
    if (table.kind === "bucket") {
      const node = bucketNode(table.name);
      node.bucketOnly = table;
      continue;
    }
    if (table.kind !== "collection") continue;
    const parts = table.name.split(".");
    if (parts.length < 3) continue;
    const bucket = parts[0] ?? "";
    const scope = parts[1] ?? "";
    const node = bucketNode(bucket);
    let scopeNode = node.scopes.find((item) => item.name === scope);
    if (!scopeNode) {
      scopeNode = { key: `s:${bucket}.${scope}`, name: scope, collections: [] };
      node.scopes.push(scopeNode);
    }
    scopeNode.collections.push(table);
    node.collectionCount += 1;
  }

  for (const node of buckets.values()) {
    node.scopes.sort((a, b) => a.name.localeCompare(b.name));
    for (const scope of node.scopes) {
      scope.collections.sort((a, b) => a.name.localeCompare(b.name));
    }
  }
  return [...buckets.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function buildAnalyticsTree(tables: WorkbookTable[]): CbDataverseNode[] {
  const groups = new Map<string, CbDataverseNode>();
  for (const table of tables) {
    if (table.kind !== "dataset") continue;
    const parts = table.name.split(".");
    const dataverse = parts.length > 1 ? parts.slice(0, -1).join(".") : "(root)";
    let group = groups.get(dataverse);
    if (!group) {
      group = { key: `d:${dataverse}`, name: dataverse, datasets: [] };
      groups.set(dataverse, group);
    }
    group.datasets.push(table);
  }
  for (const group of groups.values()) {
    group.datasets.sort((a, b) => a.name.localeCompare(b.name));
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function matchesFilter(text: string, query: string) {
  return text.toLowerCase().includes(query);
}

function TreeToggle({
  open,
  label,
  onPress,
}: {
  open: boolean;
  label: string;
  onPress: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onPress}
      aria-expanded={open}
      aria-label={open ? `Collapse ${label}` : `Expand ${label}`}
      className="inline-flex size-22 shrink-0 items-center justify-center rounded-control text-secondary hover:bg-subtle hover:text-primary"
    >
      {open ? (
        <ChevronDown aria-hidden className="size-13" />
      ) : (
        <ChevronRight aria-hidden className="size-13" />
      )}
    </button>
  );
}

function PreviewButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <button
      type="button"
      onClick={onPress}
      className="inline-flex size-22 shrink-0 items-center justify-center rounded-control text-secondary hover:bg-subtle hover:text-primary"
      aria-label={`Preview ${label}`}
      title="Insert preview query"
    >
      <Eye aria-hidden className="size-13" />
    </button>
  );
}

export function CouchbaseSchemaPanel({
  schema,
  loading,
  databaseName,
  service,
  emptyMessage,
  error,
  onPreviewTable,
}: {
  schema: WorkbookSchema | null;
  loading: boolean;
  databaseName?: string;
  service: "query" | "analytics";
  emptyMessage?: string;
  error?: string | null;
  onPreviewTable: (table: WorkbookTable) => void;
}) {
  const [filter, setFilter] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const tables = schema?.tables ?? [];
  const queryTree = useMemo(() => buildQueryTree(tables), [tables]);
  const analyticsTree = useMemo(() => buildAnalyticsTree(tables), [tables]);

  const q = filter.trim().toLowerCase();

  const toggle = (key: string) => setExpanded((prev) => ({ ...prev, [key]: !prev[key] }));
  const isOpen = (key: string, force = false) => force || Boolean(expanded[key]);

  const bucketVisible = (bucket: CbBucketNode) => {
    if (!q) return true;
    if (matchesFilter(bucket.name, q)) return true;
    return bucket.scopes.some(
      (scope) =>
        matchesFilter(scope.name, q) ||
        scope.collections.some((coll) => matchesFilter(coll.name, q)),
    );
  };

  const scopeVisible = (bucket: CbBucketNode, scope: CbScopeNode) => {
    if (!q) return true;
    if (matchesFilter(bucket.name, q) || matchesFilter(scope.name, q)) return true;
    return scope.collections.some((coll) => matchesFilter(coll.name, q));
  };

  const collectionVisible = (bucket: CbBucketNode, scope: CbScopeNode, coll: WorkbookTable) => {
    if (!q) return true;
    return (
      matchesFilter(coll.name, q) || matchesFilter(scope.name, q) || matchesFilter(bucket.name, q)
    );
  };

  const dataverseVisible = (group: CbDataverseNode) => {
    if (!q) return true;
    if (matchesFilter(group.name, q)) return true;
    return group.datasets.some((item) => matchesFilter(item.name, q));
  };

  const collectionCount = tables.filter((t) => t.kind === "collection").length;
  const bucketCount = queryTree.length;
  const datasetCount = tables.filter((t) => t.kind === "dataset").length;

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      <div className="shrink-0 border-b border-line px-10 py-8">
        <div className="flex items-baseline justify-between gap-8">
          <p className="text-label-small text-primary">
            {service === "analytics" ? "Analytics datasets" : "Cluster explorer"}
          </p>
          <p className="truncate text-caption text-secondary">
            {service === "analytics"
              ? `${datasetCount} datasets`
              : `${bucketCount} buckets · ${collectionCount} collections`}
          </p>
        </div>
        {databaseName ? (
          <p className="mt-4 truncate font-mono text-[11px] text-secondary" title={databaseName}>
            {databaseName}
          </p>
        ) : null}
        <p className="mt-6 text-[11px] leading-snug text-secondary">
          Buckets and scopes stay collapsed until you open them. Pick a collection to insert a
          preview query.
        </p>
        <label className="relative mt-8 block">
          <span className="sr-only">Filter buckets, scopes, and collections</span>
          <Search
            aria-hidden
            className="pointer-events-none absolute left-8 top-1/2 size-12 -translate-y-1/2 text-secondary"
          />
          <input
            type="search"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="Filter…"
            className="h-28 w-full rounded-control border border-line bg-field pl-28 pr-8 text-label-small text-primary outline-none placeholder:text-placeholder focus:border-line-focus focus:ring-1 focus:ring-line-focus"
          />
        </label>
      </div>

      <OverlayScrollArea className="flex-1">
        {loading ? (
          <p className="px-10 py-12 text-caption text-secondary">Loading schema…</p>
        ) : null}
        {!loading && error ? (
          <p role="alert" className="px-10 py-12 text-caption text-error">
            {error}
          </p>
        ) : null}
        {!loading && !error && tables.length === 0 ? (
          <p className="px-10 py-12 text-caption text-secondary">{emptyMessage}</p>
        ) : null}

        {!loading && service === "query" && queryTree.length > 0 ? (
          <ul className="px-4 py-2">
            {queryTree.filter(bucketVisible).map((bucket) => {
              const bucketOpen = isOpen(bucket.key, Boolean(q));
              return (
                <li key={bucket.key} className="border-b border-line/60 last:border-b-0">
                  <div className="flex min-w-0 items-center gap-4 py-5 pl-4 pr-6">
                    <TreeToggle
                      open={bucketOpen}
                      label={`bucket ${bucket.name}`}
                      onPress={() => toggle(bucket.key)}
                    />
                    <Database aria-hidden className="size-14 shrink-0 text-action" />
                    <button
                      type="button"
                      onClick={() => toggle(bucket.key)}
                      className="min-w-0 flex-1 truncate text-left text-label-small font-medium text-primary"
                    >
                      {bucket.name}
                    </button>
                    <span className="shrink-0 tabular-nums text-[10px] text-secondary">
                      {bucket.collectionCount || (bucket.bucketOnly ? "bucket" : "0")}
                    </span>
                    {bucket.bucketOnly ? (
                      <PreviewButton
                        label={bucket.name}
                        onPress={() => onPreviewTable(bucket.bucketOnly as WorkbookTable)}
                      />
                    ) : null}
                  </div>
                  {bucketOpen ? (
                    <ul className="pb-4 pl-18">
                      {bucket.scopes
                        .filter((scope) => scopeVisible(bucket, scope))
                        .map((scope) => {
                          const scopeOpen = isOpen(scope.key, Boolean(q));
                          return (
                            <li key={scope.key}>
                              <div className="flex min-w-0 items-center gap-4 py-3 pl-4 pr-6">
                                <TreeToggle
                                  open={scopeOpen}
                                  label={`scope ${scope.name}`}
                                  onPress={() => toggle(scope.key)}
                                />
                                <Folder aria-hidden className="size-13 shrink-0 text-secondary" />
                                <button
                                  type="button"
                                  onClick={() => toggle(scope.key)}
                                  className="min-w-0 flex-1 truncate text-left text-caption text-primary"
                                >
                                  {scope.name}
                                </button>
                                <span className="shrink-0 tabular-nums text-[10px] text-secondary">
                                  {scope.collections.length}
                                </span>
                              </div>
                              {scopeOpen ? (
                                <ul className="pb-2 pl-26">
                                  {scope.collections
                                    .filter((coll) => collectionVisible(bucket, scope, coll))
                                    .map((coll) => {
                                      const shortName =
                                        coll.name.split(".").slice(2).join(".") || coll.name;
                                      return (
                                        <li key={coll.name}>
                                          <div className="flex min-w-0 items-center gap-4 py-2 pl-4 pr-6">
                                            <span aria-hidden className="size-22 shrink-0" />
                                            <Layers
                                              aria-hidden
                                              className="size-12 shrink-0 text-secondary"
                                            />
                                            <button
                                              type="button"
                                              onClick={() => onPreviewTable(coll)}
                                              className="min-w-0 flex-1 truncate text-left font-mono text-[11px] text-primary hover:underline"
                                              title={coll.name}
                                            >
                                              {shortName}
                                            </button>
                                            <PreviewButton
                                              label={shortName}
                                              onPress={() => onPreviewTable(coll)}
                                            />
                                          </div>
                                        </li>
                                      );
                                    })}
                                </ul>
                              ) : null}
                            </li>
                          );
                        })}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null}

        {!loading && service === "analytics" && analyticsTree.length > 0 ? (
          <ul className="px-4 py-2">
            {analyticsTree.filter(dataverseVisible).map((group) => {
              const open = isOpen(group.key, Boolean(q));
              return (
                <li key={group.key} className="border-b border-line/60 last:border-b-0">
                  <div className="flex min-w-0 items-center gap-4 py-5 pl-4 pr-6">
                    <TreeToggle
                      open={open}
                      label={`dataverse ${group.name}`}
                      onPress={() => toggle(group.key)}
                    />
                    <Folder aria-hidden className="size-14 shrink-0 text-secondary" />
                    <button
                      type="button"
                      onClick={() => toggle(group.key)}
                      className="min-w-0 flex-1 truncate text-left text-label-small text-primary"
                    >
                      {group.name}
                    </button>
                    <span className="shrink-0 tabular-nums text-[10px] text-secondary">
                      {group.datasets.length}
                    </span>
                  </div>
                  {open ? (
                    <ul className="pb-4 pl-26">
                      {group.datasets
                        .filter(
                          (item) =>
                            !q || matchesFilter(item.name, q) || matchesFilter(group.name, q),
                        )
                        .map((item) => {
                          const shortName = item.name.split(".").pop() ?? item.name;
                          return (
                            <li key={item.name}>
                              <div className="flex min-w-0 items-center gap-4 py-2 pl-4 pr-6">
                                <span aria-hidden className="size-22 shrink-0" />
                                <Database aria-hidden className="size-12 shrink-0 text-secondary" />
                                <button
                                  type="button"
                                  onClick={() => onPreviewTable(item)}
                                  className="min-w-0 flex-1 truncate text-left font-mono text-[11px] text-primary hover:underline"
                                  title={item.name}
                                >
                                  {shortName}
                                </button>
                                <PreviewButton
                                  label={shortName}
                                  onPress={() => onPreviewTable(item)}
                                />
                              </div>
                            </li>
                          );
                        })}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null}

        {!loading && tables.length > 0 && q ? (
          <>
            {service === "query" && queryTree.filter(bucketVisible).length === 0 ? (
              <p className="px-10 py-12 text-caption text-secondary">No matches for this filter.</p>
            ) : null}
            {service === "analytics" && analyticsTree.filter(dataverseVisible).length === 0 ? (
              <p className="px-10 py-12 text-caption text-secondary">No matches for this filter.</p>
            ) : null}
          </>
        ) : null}
      </OverlayScrollArea>
    </div>
  );
}
