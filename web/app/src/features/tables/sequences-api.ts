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
