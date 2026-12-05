export const RTT_HISTORY_LIMIT = 300;

export interface RttSummary {
  current: number | null;
  average: number | null;
  expectedP95: number | null;
}

export function appendRttSample(
  history: number[],
  sample: number,
  limit = RTT_HISTORY_LIMIT,
): number[] {
  if (!Number.isFinite(sample) || sample < 0) {
    throw new RangeError("RTT samples must be finite non-negative milliseconds.");
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > RTT_HISTORY_LIMIT) {
    throw new RangeError(`RTT history limit must be between 1 and ${RTT_HISTORY_LIMIT}.`);
  }
  return [...history.slice(-(limit - 1)), sample];
}

export function getRttSummary(samples: number[]): RttSummary {
  if (samples.length === 0) {
    return { current: null, average: null, expectedP95: null };
  }

  const sorted = [...samples].sort((a, b) => a - b);
  return {
    current: samples[samples.length - 1] ?? null,
    average: samples.reduce((sum, sample) => sum + sample, 0) / samples.length,
    expectedP95: sorted[Math.ceil(sorted.length * 0.95) - 1] ?? null,
  };
}

export function getRttSparklinePoints(
  samples: number[],
  width = 100,
  height = 28,
): string {
  if (samples.length === 0) return "";

  const padding = 2;
  const min = Math.min(...samples);
  const max = Math.max(...samples);
  const range = max - min || 1;
  const usableWidth = width - padding * 2;
  const usableHeight = height - padding * 2;

  return samples
    .map((sample, index) => {
      const x =
        samples.length === 1
          ? width / 2
          : padding + (index / (samples.length - 1)) * usableWidth;
      const y =
        samples.length === 1
          ? height / 2
          : padding + ((max - sample) / range) * usableHeight;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}
