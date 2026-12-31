export interface JsonSearchResult {
  matchCount: number;
  matchingPaths: Set<string>;
  matchingArrayIndices: Set<number>;
  matchingChildrenByPath: Map<string, Set<string>>;
  truncated: boolean;
}

const SEARCH_SLICE_MS = 8;
const SEARCH_CHECK_INTERVAL = 128;
export const MAX_VISIBLE_JSON_SEARCH_MATCHES = 500;

function getNextPath(currentPath: string, key: string, isArray: boolean): string {
  if (isArray) return `${currentPath}[${key}]`;
  if (/^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(key)) {
    return currentPath === "$" ? `$.${key}` : `${currentPath}.${key}`;
  }
  return `${currentPath}["${key.replace(/"/g, '\\"')}"]`;
}

function fuzzyMatches(candidate: string, query: string): boolean {
  const normalized = candidate.toLowerCase();
  let queryIndex = 0;
  for (let index = 0; index < normalized.length && queryIndex < query.length; index += 1) {
    if (normalized[index] === query[queryIndex]) queryIndex += 1;
  }
  return queryIndex === query.length;
}

async function yieldToMain(): Promise<void> {
  const taskScheduler = (
    globalThis as typeof globalThis & { scheduler?: { yield?: () => Promise<void> } }
  ).scheduler;
  if (taskScheduler?.yield) {
    await taskScheduler.yield();
  } else {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

interface SearchNode {
  value: unknown;
  path: string;
  label?: string;
  parent: SearchNode | null;
}

type SearchFrame =
  | { kind: "node"; node: SearchNode }
  | {
      kind: "children";
      node: SearchNode;
      iterator: Iterator<[string, unknown]> | null;
      length: number;
      index: number;
    };

function* objectChildren(value: Record<string, unknown>): Generator<[string, unknown]> {
  for (const key in value) {
    if (Object.prototype.hasOwnProperty.call(value, key)) yield [key, value[key]];
  }
}

export async function searchJsonTree(
  data: unknown,
  query: string,
  signal?: AbortSignal,
): Promise<JsonSearchResult | null> {
  const q = query.trim().toLowerCase().replace(/\s+/g, "");
  const matchingPaths = new Set<string>();
  const matchingArrayIndices = new Set<number>();
  const matchingChildrenByPath = new Map<string, Set<string>>();
  if (!q)
    return {
      matchCount: 0,
      matchingPaths,
      matchingArrayIndices,
      matchingChildrenByPath,
      truncated: false,
    };

  let matchCount = 0;
  const stack: SearchFrame[] = [{ kind: "node", node: { value: data, path: "$", parent: null } }];
  let processedSinceYield = 0;
  let sliceStartedAt = performance.now();

  while (stack.length > 0) {
    if (signal?.aborted) return null;
    const frame = stack.pop();
    if (!frame) continue;

    if (frame.kind === "node") {
      const { node } = frame;
      const labelMatches = node.label ? fuzzyMatches(node.label, q) : false;
      const pathMatches = fuzzyMatches(node.path, q);
      const valueMatches =
        node.value === null || typeof node.value !== "object"
          ? fuzzyMatches(String(node.value), q)
          : false;

      if (labelMatches || pathMatches || valueMatches) {
        matchCount += 1;
        if (matchCount <= MAX_VISIBLE_JSON_SEARCH_MATCHES) {
          let ancestor: SearchNode | null = node;
          let child: SearchNode | null = null;
          while (ancestor) {
            matchingPaths.add(ancestor.path);
            if (child?.label !== undefined) {
              const keys = matchingChildrenByPath.get(ancestor.path) ?? new Set<string>();
              keys.add(child.label);
              matchingChildrenByPath.set(ancestor.path, keys);
            }
            if (Array.isArray(data) && ancestor.parent?.path === "$") {
              const index = Number(ancestor.path.slice(2, -1));
              if (Number.isInteger(index)) matchingArrayIndices.add(index);
            }
            child = ancestor;
            ancestor = ancestor.parent;
          }
        }
      }

      if (node.value !== null && typeof node.value === "object") {
        const arrayValue = Array.isArray(node.value) ? node.value : null;
        const length = arrayValue ? arrayValue.length : Number.POSITIVE_INFINITY;
        const iterator = arrayValue
          ? null
          : objectChildren(node.value as Record<string, unknown>)[Symbol.iterator]();
        if (length > 0) stack.push({ kind: "children", node, iterator, length, index: 0 });
      }
    } else {
      const container = frame.node.value;
      const arrayContainer = Array.isArray(container) ? container : null;
      if (arrayContainer && frame.index < frame.length) {
        const key = String(frame.index);
        stack.push({ ...frame, index: frame.index + 1 });
        stack.push({
          kind: "node",
          node: {
            value: arrayContainer[frame.index],
            path: getNextPath(frame.node.path, key, true),
            label: key,
            parent: frame.node,
          },
        });
      } else if (arrayContainer === null) {
        const next = frame.iterator?.next();
        if (next && !next.done) {
          const [key, value] = next.value;
          stack.push(frame);
          stack.push({
            kind: "node",
            node: {
              value,
              path: getNextPath(frame.node.path, key, false),
              label: key,
              parent: frame.node,
            },
          });
        }
      }
    }

    processedSinceYield += 1;
    if (
      processedSinceYield >= SEARCH_CHECK_INTERVAL &&
      performance.now() - sliceStartedAt >= SEARCH_SLICE_MS
    ) {
      await yieldToMain();
      if (signal?.aborted) return null;
      processedSinceYield = 0;
      sliceStartedAt = performance.now();
    }
  }

  return {
    matchCount,
    matchingPaths,
    matchingArrayIndices,
    matchingChildrenByPath,
    truncated: matchCount > MAX_VISIBLE_JSON_SEARCH_MATCHES,
  };
}
