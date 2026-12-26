export interface DiffLine {
  kind: "same" | "add" | "remove";
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

/**
 * Lightweight line diff (Myers/LCS trimmed) for comparing the current script
 * buffer against a historical run snapshot without loading Monaco DiffEditor.
 */
export function computeLineDiff(oldText: string, newText: string, maxLines = 1500): DiffLine[] {
  const a = oldText.replace(/\r\n/g, "\n").split("\n");
  const b = newText.replace(/\r\n/g, "\n").split("\n");

  // Trim common prefix and suffix for O(changed^2) performance on typical scripts.
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const out: DiffLine[] = [];
  for (let i = 0; i < prefix; i++) {
    out.push({ kind: "same", oldLine: i + 1, newLine: i + 1, text: a[i]! });
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);

  if (midA.length * midB.length > maxLines * 200) {
    // Fallback for huge files: show removed block then added block.
    midA.forEach((text, i) =>
      out.push({ kind: "remove", oldLine: prefix + i + 1, newLine: null, text }),
    );
    midB.forEach((text, i) =>
      out.push({ kind: "add", oldLine: null, newLine: prefix + i + 1, text }),
    );
  } else {
    const m = midA.length;
    const n = midB.length;
    const dp: Int32Array[] = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));
    for (let i = m - 1; i >= 0; i--) {
      const row = dp[i]!;
      const nextRow = dp[i + 1]!;
      for (let j = n - 1; j >= 0; j--) {
        row[j] =
          midA[i] === midB[j]
            ? (nextRow[j + 1] ?? 0) + 1
            : Math.max(nextRow[j] ?? 0, row[j + 1] ?? 0);
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        out.push({
          kind: "same",
          oldLine: prefix + i + 1,
          newLine: prefix + j + 1,
          text: midA[i]!,
        });
        i++;
        j++;
      } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
        out.push({ kind: "remove", oldLine: prefix + i + 1, newLine: null, text: midA[i]! });
        i++;
      } else {
        out.push({ kind: "add", oldLine: null, newLine: prefix + j + 1, text: midB[j]! });
        j++;
      }
    }
    while (i < m) {
      out.push({ kind: "remove", oldLine: prefix + i + 1, newLine: null, text: midA[i]! });
      i++;
    }
    while (j < n) {
      out.push({ kind: "add", oldLine: null, newLine: prefix + j + 1, text: midB[j]! });
      j++;
    }
  }

  for (let i = 0; i < suffix; i++) {
    const oldIdx = a.length - suffix + i;
    const newIdx = b.length - suffix + i;
    out.push({ kind: "same", oldLine: oldIdx + 1, newLine: newIdx + 1, text: a[oldIdx]! });
  }
  return out;
}

export function diffStats(lines: DiffLine[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of lines) {
    if (line.kind === "add") added++;
    else if (line.kind === "remove") removed++;
  }
  return { added, removed };
}
