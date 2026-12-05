const integerFormatter = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 0,
});

const decimalFormatter = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 3,
});

export function formatRowCount(count: number): string {
  return integerFormatter.format(Math.max(0, Math.trunc(count)));
}

function formatSeconds(seconds: number): string {
  return `${decimalFormatter.format(seconds)} s`;
}

export function formatDuration(milliseconds: number): string {
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return "—";
  if (milliseconds === 0) return "0 ms";

  if (milliseconds < 1) {
    const microseconds = milliseconds * 1_000;
    if (microseconds >= 1) return `${decimalFormatter.format(microseconds)} µs`;
    const nanoseconds = microseconds * 1_000;
    return nanoseconds >= 1 ? `${decimalFormatter.format(nanoseconds)} ns` : "<1 ns";
  }

  if (milliseconds < 1_000) {
    return `${decimalFormatter.format(milliseconds)} ms`;
  }

  const totalMilliseconds = Math.round(milliseconds);
  const totalSeconds = Math.floor(totalMilliseconds / 1_000);
  const remainingMilliseconds = totalMilliseconds % 1_000;
  const seconds = remainingMilliseconds / 1_000;

  if (totalSeconds < 60) {
    return formatSeconds(totalSeconds + seconds);
  }

  const totalMinutes = Math.floor(totalSeconds / 60);
  const remainingSeconds = totalSeconds % 60;
  const minutes = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);

  if (hours === 0) {
    const minuteLabel = `${integerFormatter.format(totalMinutes)} min`;
    return remainingSeconds === 0 && remainingMilliseconds === 0
      ? minuteLabel
      : `${minuteLabel} ${formatSeconds(remainingSeconds + seconds)}`;
  }

  const hourLabel = `${integerFormatter.format(hours)} h`;
  const minuteLabel = minutes > 0 ? ` ${integerFormatter.format(minutes)} min` : "";
  const secondsLabel =
    remainingSeconds > 0 || remainingMilliseconds > 0
      ? ` ${formatSeconds(remainingSeconds + seconds)}`
      : "";
  const days = Math.floor(hours / 24);

  if (days === 0) {
    return `${hourLabel}${minuteLabel}${secondsLabel}`;
  }

  const remainingHours = hours % 24;
  const dayLabel = `${integerFormatter.format(days)} d`;
  const remainingHourLabel =
    remainingHours > 0 ? ` ${integerFormatter.format(remainingHours)} h` : "";
  return `${dayLabel}${remainingHourLabel}${minuteLabel}${secondsLabel}`;
}

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB", "PB", "EB"] as const;

export function formatBytes(bytes: number | null | undefined, decimals = 1): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }
  const k = 1024;
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  const unitIndex = Math.min(Math.max(0, i), BYTE_UNITS.length - 1);
  const value = bytes / k ** unitIndex;

  if (unitIndex === 0) {
    return `${Math.round(value)} B`;
  }
  return `${value.toFixed(decimals)} ${BYTE_UNITS[unitIndex]}`;
}

export function isDuplicateServerTime(
  durationMs: number | null,
  serverElapsed: string | null | undefined,
): boolean {
  if (!serverElapsed || durationMs === null) return true;
  const cleanServer = serverElapsed.trim().toLowerCase().replace(/\s+/g, "");
  const formattedClient = formatDuration(durationMs).toLowerCase().replace(/\s+/g, "");
  const rawMs = `${Math.round(durationMs)}ms`;
  return cleanServer === formattedClient || cleanServer === rawMs;
}

export function getInitials(name?: string | null, email?: string | null): string {
  const cleaned = name?.trim();
  if (cleaned) {
    const parts = cleaned.split(/\s+/);
    if (parts.length >= 2) {
      return `${parts[0]?.[0] ?? ""}${parts[1]?.[0] ?? ""}`.toUpperCase();
    }
    return cleaned.slice(0, 2).toUpperCase();
  }
  const mail = email?.trim();
  if (mail) return mail[0]?.toUpperCase() ?? "U";
  return "U";
}

export function formatRelativeTime(timestampMs: number | null | undefined): string {
  if (timestampMs === null || timestampMs === undefined) return "Never";
  const diffMs = timestampMs - Date.now();
  if (diffMs > 0) {
    const secs = Math.floor(diffMs / 1000);
    if (secs < 60) return `in ${secs}s`;
    const mins = Math.floor(secs / 60);
    if (mins < 60) return `in ${mins}m`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `in ${hrs}h`;
    return `in ${Math.floor(hrs / 24)}d`;
  }
  const pastMs = Math.abs(diffMs);
  const mins = Math.floor(pastMs / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(timestampMs).toLocaleDateString();
}
