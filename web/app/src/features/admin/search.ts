export interface AdminListSearch {
  page?: number;
  pageSize?: number;
  sort?: string;
  q?: string;
  role?: string;
  status?: string;
  action?: string;
  outcome?: string;
  kind?: string;
  succeeded?: string;
  method?: string;
  level?: string;
  tab?: string;
  includeInactive?: boolean;
  since?: number;
  until?: number;
}

function asPositiveInt(value: unknown, fallback: number, max = 200): number {
  const num = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(num) || num < 1) return fallback;
  return Math.min(Math.floor(num), max);
}

function asOptionalTimestamp(value: unknown): number | undefined {
  const num = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(num) || num <= 0) return undefined;
  return Math.floor(num);
}

function asString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

export function parseAdminSearch(search: Record<string, unknown>): AdminListSearch {
  const page = search.page !== undefined ? asPositiveInt(search.page, 1, 100_000) : undefined;
  const pageSize =
    search.pageSize !== undefined ? asPositiveInt(search.pageSize, 25, 200) : undefined;
  const includeInactive =
    search.includeInactive === true || search.includeInactive === "true" ? true : undefined;

  return {
    ...(page && page > 1 ? { page } : {}),
    ...(pageSize && pageSize !== 25 ? { pageSize } : {}),
    ...(asString(search.sort) ? { sort: asString(search.sort) } : {}),
    ...(asString(search.q) ? { q: asString(search.q) } : {}),
    ...(asString(search.role) ? { role: asString(search.role) } : {}),
    ...(asString(search.status) ? { status: asString(search.status) } : {}),
    ...(asString(search.action) ? { action: asString(search.action) } : {}),
    ...(asString(search.outcome) ? { outcome: asString(search.outcome) } : {}),
    ...(asString(search.kind) ? { kind: asString(search.kind) } : {}),
    ...(asString(search.succeeded) ? { succeeded: asString(search.succeeded) } : {}),
    ...(asString(search.method) ? { method: asString(search.method) } : {}),
    ...(asString(search.level) ? { level: asString(search.level) } : {}),
    ...(asString(search.tab) ? { tab: asString(search.tab) } : {}),
    ...(includeInactive ? { includeInactive: true } : {}),
    ...(asOptionalTimestamp(search.since) !== undefined
      ? { since: asOptionalTimestamp(search.since) }
      : {}),
    ...(asOptionalTimestamp(search.until) !== undefined
      ? { until: asOptionalTimestamp(search.until) }
      : {}),
  };
}
