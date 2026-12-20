import { del, get, post, put } from "@/api/client";

export interface PrefixPoolEntry {
  npa: string;
  nxx: string;
  extra?: Record<string, string>;
}

export interface SequenceSpec {
  id: string;
  owner_user_id: string;
  name: string;
  description: string;
  min_value: number;
  max_value: number;
  current_value: number;
  increment_by: number;
  cache_size: number;
  zero_pad: number;
  format_template: string;
  cycle: boolean;
  alert_threshold_pct: number;
  prefix_pool: PrefixPoolEntry[];
  prefix_index: number;
  pool_connection_id: string | null;
  pool_query: string | null;
  remaining: number;
  usage_pct: number;
  near_exhaustion: boolean;
  exhausted: boolean;
  created_at: number;
  updated_at: number;
}

export interface CreateSequenceInput {
  name: string;
  description?: string;
  min_value?: number;
  max_value?: number;
  increment_by?: number;
  cache_size?: number;
  zero_pad?: number;
  format_template?: string;
  cycle?: boolean;
  alert_threshold_pct?: number;
  prefix_pool?: PrefixPoolEntry[];
  pool_connection_id?: string | null;
  pool_query?: string | null;
}

export interface NextSequenceValue {
  name: string;
  value: number;
  formatted: string;
  line: string;
  npa: string | null;
  nxx: string | null;
  prefix_index: number;
  remaining: number;
  usage_pct: number;
  near_exhaustion: boolean;
  exhausted: boolean;
  warning?: string | null;
}

export interface NextSequenceBatchResponse {
  items: NextSequenceValue[];
}

export const sequencesApi = {
  list: () => get<SequenceSpec[]>("/api/sequences"),
  create: (input: CreateSequenceInput) => post<SequenceSpec>("/api/sequences", input),
  update: (id: string, input: Partial<CreateSequenceInput>) =>
    put<SequenceSpec>(`/api/sequences/${id}`, input),
  delete: (id: string) => del<void>(`/api/sequences/${id}`),
  reset: (id: string) => post<SequenceSpec>(`/api/sequences/${id}/reset`),
  next: (name: string) =>
    post<NextSequenceValue>(`/api/sequences/${encodeURIComponent(name)}/next?count=1`),
  nextBatch: async (name: string, count: number): Promise<NextSequenceBatchResponse> => {
    const response = await post<NextSequenceBatchResponse | NextSequenceValue>(
      `/api/sequences/${encodeURIComponent(name)}/next?count=${count}`,
    );
    if (typeof response !== "object" || response === null) {
      throw new Error("Sequence API returned an invalid batch response.");
    }
    if ("items" in response && Array.isArray(response.items)) return response;
    if ("formatted" in response && typeof response.formatted === "string") {
      return { items: [response] };
    }
    throw new Error("Sequence API returned an invalid batch response.");
  },
};

/**
 * Strip JavaScript line (`//`) and block (`/* ... *\/`) comments while preserving
 * string and template literals so commented-out `.seq.next("...")` calls are ignored.
 */
function stripJsComments(code: string): string {
  let out = "";
  let i = 0;
  const len = code.length;
  while (i < len) {
    const ch = code[i]!;
    const next = code[i + 1];

    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      out += ch;
      i += 1;
      while (i < len) {
        const c = code[i]!;
        out += c;
        i += 1;
        if (c === "\\" && i < len) {
          out += code[i]!;
          i += 1;
        } else if (c === quote) {
          break;
        }
      }
      continue;
    }

    if (ch === "/" && next === "/") {
      i += 2;
      while (i < len && code[i] !== "\n") i += 1;
      continue;
    }

    if (ch === "/" && next === "*") {
      i += 2;
      while (i < len && !(code[i] === "*" && code[i + 1] === "/")) i += 1;
      if (i < len) i += 2;
      out += " ";
      continue;
    }

    out += ch;
    i += 1;
  }
  return out;
}

/**
 * Count active `.seq.next("Name")` calls in script source, ignoring comments.
 */
export function extractSequenceCallCounts(code: string): Map<string, number> {
  const counts = new Map<string, number>();
  const activeCode = stripJsComments(code);
  for (const match of activeCode.matchAll(
    /\.seq\.next\(\s*(['"`])([A-Za-z_][A-Za-z0-9_.-]*)\1\s*\)/g,
  )) {
    const seqName = match[2]!;
    counts.set(seqName, (counts.get(seqName) ?? 0) + 1);
  }
  return counts;
}

export interface PreallocatedSequencesResult {
  sequences: Record<string, NextSequenceValue[]>;
  errors: Record<string, string>;
}

/**
 * Preallocate sequences referenced in a script.
 *
 * Missing or failing sequences are recorded in `errors` instead of throwing so
 * the script still runs: unexecuted branches won't block execution, while actual
 * runtime `seq.next(name)` calls surface the exact error in script output.
 */
export async function preallocateSequencesForCode(
  code: string,
  options?: {
    nextBatch?: (name: string, count: number) => Promise<NextSequenceBatchResponse>;
    onWarning?: (seqName: string, warning: string) => void;
  },
): Promise<PreallocatedSequencesResult> {
  const counts = extractSequenceCallCounts(code);
  const sequences: Record<string, NextSequenceValue[]> = {};
  const errors: Record<string, string> = {};
  if (counts.size === 0) return { sequences, errors };

  const fetchBatch = options?.nextBatch ?? sequencesApi.nextBatch;
  await Promise.all(
    [...counts].map(async ([seqName, count]) => {
      try {
        const batch = await fetchBatch(seqName, count);
        sequences[seqName] = batch.items;
        const lastItem = batch.items[batch.items.length - 1];
        if (lastItem?.warning) {
          options?.onWarning?.(seqName, lastItem.warning);
        }
      } catch (err) {
        errors[seqName] = err instanceof Error ? err.message : String(err);
      }
    }),
  );

  return { sequences, errors };
}
