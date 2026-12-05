/**
 * High-Performance Timezone Conversion Reference Engine
 * Provides timezone offsets, day differences, DST detection, and multi-format output.
 */

export interface ConvertedTimeResult {
  timezone: string;
  city: string;
  country: string;
  formattedTime: string;
  formattedDate: string;
  hour: number;
  minute: number;
  second: number;
  period?: "AM" | "PM";
  dayDifference: number; // -1 (Yesterday), 0 (Today), 1 (Tomorrow)
  relativeDayLabel: string;
  offsetMinutes: number;
  offsetString: string; // e.g. "UTC+05:30"
  relativeDiffHours: number;
  relativeDiffLabel: string;
  timeZoneAbbreviation: string;
  isDst: boolean;
  isoString: string;
  epochSeconds: number;
  epochMillis: number;
}

export interface ZoneMeta {
  city: string;
  country: string;
  lat?: number;
  lon?: number;
}

export const ZONE_METADATA: Record<string, ZoneMeta> = {
  UTC: { city: "UTC", country: "Universal", lat: 51.5, lon: 0 },
  "America/New_York": { city: "New York", country: "United States", lat: 40.71, lon: -74.01 },
  "America/Los_Angeles": {
    city: "San Francisco",
    country: "United States",
    lat: 37.77,
    lon: -122.42,
  },
  "America/Chicago": { city: "Chicago", country: "United States", lat: 41.88, lon: -87.63 },
  "America/Denver": { city: "Denver", country: "United States", lat: 39.74, lon: -104.99 },
  "America/St_Johns": { city: "St. John's", country: "Canada", lat: 47.56, lon: -52.71 },
  "America/Sao_Paulo": { city: "São Paulo", country: "Brazil", lat: -23.55, lon: -46.63 },
  "Pacific/Honolulu": { city: "Honolulu", country: "United States", lat: 21.31, lon: -157.86 },
  "Europe/London": { city: "London", country: "United Kingdom", lat: 51.51, lon: -0.13 },
  "Europe/Paris": { city: "Paris", country: "France", lat: 48.86, lon: 2.35 },
  "Europe/Berlin": { city: "Berlin", country: "Germany", lat: 52.52, lon: 13.4 },
  "Europe/Zurich": { city: "Zurich", country: "Switzerland", lat: 47.38, lon: 8.54 },
  "Europe/Amsterdam": { city: "Amsterdam", country: "Netherlands", lat: 52.37, lon: 4.89 },
  "Asia/Dubai": { city: "Dubai", country: "United Arab Emirates", lat: 25.2, lon: 55.27 },
  "Asia/Kolkata": { city: "Mumbai / New Delhi", country: "India", lat: 19.08, lon: 72.88 },
  "Asia/Kathmandu": { city: "Kathmandu", country: "Nepal", lat: 27.72, lon: 85.32 },
  "Asia/Singapore": { city: "Singapore", country: "Singapore", lat: 1.35, lon: 103.82 },
  "Asia/Tokyo": { city: "Tokyo", country: "Japan", lat: 35.68, lon: 139.69 },
  "Asia/Hong_Kong": { city: "Hong Kong", country: "China", lat: 22.32, lon: 114.17 },
  "Asia/Shanghai": { city: "Shanghai", country: "China", lat: 31.23, lon: 121.47 },
  "Australia/Sydney": { city: "Sydney", country: "Australia", lat: -33.87, lon: 151.21 },
  "Australia/Melbourne": { city: "Melbourne", country: "Australia", lat: -37.81, lon: 144.96 },
  "Australia/Adelaide": { city: "Adelaide", country: "Australia", lat: -34.93, lon: 138.6 },
  "Australia/Perth": { city: "Perth", country: "Australia", lat: -31.95, lon: 115.86 },
  "Pacific/Auckland": { city: "Auckland", country: "New Zealand", lat: -36.85, lon: 174.76 },
  "Pacific/Chatham": { city: "Chatham Islands", country: "New Zealand", lat: -43.95, lon: -176.54 },
};

export const COMMON_TIMEZONES = [
  { value: "UTC", label: "UTC (Coordinated Universal Time)", city: "UTC" },
  { value: "America/Los_Angeles", label: "San Francisco / LA (PT)", city: "San Francisco" },
  { value: "America/Denver", label: "Denver (MT)", city: "Denver" },
  { value: "America/Chicago", label: "Chicago (CT)", city: "Chicago" },
  { value: "America/New_York", label: "New York (ET)", city: "New York" },
  { value: "America/Sao_Paulo", label: "São Paulo (BRT)", city: "São Paulo" },
  { value: "Europe/London", label: "London (GMT / BST)", city: "London" },
  { value: "Europe/Paris", label: "Paris (CET / CEST)", city: "Paris" },
  { value: "Europe/Berlin", label: "Berlin (CET / CEST)", city: "Berlin" },
  { value: "Europe/Zurich", label: "Zurich (CET / CEST)", city: "Zurich" },
  { value: "Asia/Dubai", label: "Dubai (GST)", city: "Dubai" },
  { value: "Asia/Kolkata", label: "Mumbai / New Delhi (IST)", city: "Mumbai" },
  { value: "Asia/Kathmandu", label: "Kathmandu (NPT)", city: "Kathmandu" },
  { value: "Asia/Singapore", label: "Singapore (SGT)", city: "Singapore" },
  { value: "Asia/Hong_Kong", label: "Hong Kong (HKT)", city: "Hong Kong" },
  { value: "Asia/Tokyo", label: "Tokyo (JST)", city: "Tokyo" },
  { value: "Australia/Sydney", label: "Sydney (AEST / AEDT)", city: "Sydney" },
  { value: "Australia/Adelaide", label: "Adelaide (ACST / ACDT)", city: "Adelaide" },
  { value: "Pacific/Auckland", label: "Auckland (NZST / NZDT)", city: "Auckland" },
  { value: "Pacific/Honolulu", label: "Honolulu (HST)", city: "Honolulu" },
];

const FORMATTER_CACHE = new Map<string, Intl.DateTimeFormat>();
function getFormatter(timeZone: string, is24Hour: boolean): Intl.DateTimeFormat {
  const key = `${timeZone}_${is24Hour ? "24" : "12"}`;
  let fmt = FORMATTER_CACHE.get(key);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
      hour12: !is24Hour,
      hourCycle: is24Hour ? "h23" : "h12",
    });
    FORMATTER_CACHE.set(key, fmt);
  }
  return fmt;
}

const DATE_FORMATTER_CACHE = new Map<string, Intl.DateTimeFormat>();
function getDateFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = DATE_FORMATTER_CACHE.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone,
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
    });
    DATE_FORMATTER_CACHE.set(timeZone, fmt);
  }
  return fmt;
}

const TZ_NAME_FORMATTER_CACHE = new Map<string, Intl.DateTimeFormat>();
function getTzNameFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = TZ_NAME_FORMATTER_CACHE.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone,
      timeZoneName: "short",
    });
    TZ_NAME_FORMATTER_CACHE.set(timeZone, fmt);
  }
  return fmt;
}

export function getTimezoneOffsetMinutes(date: Date, timeZone: string): number {
  if (timeZone === "UTC") return 0;
  const fmt = getFormatter(timeZone, true);
  const parts = fmt.formatToParts(date);
  let y = 0;
  let m = 0;
  let d = 0;
  let h = 0;
  let min = 0;
  let s = 0;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    if (part.type === "year") y = Number(part.value);
    else if (part.type === "month") m = Number(part.value);
    else if (part.type === "day") d = Number(part.value);
    else if (part.type === "hour") h = Number(part.value);
    else if (part.type === "minute") min = Number(part.value);
    else if (part.type === "second") s = Number(part.value);
  }
  const targetUtcMs = Date.UTC(y, m - 1, d, h, min, s);
  return Math.round((targetUtcMs - date.getTime()) / 60000);
}

export function formatOffsetString(offsetMinutes: number): string {
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const absMinutes = Math.abs(offsetMinutes);
  const hours = Math.floor(absMinutes / 60)
    .toString()
    .padStart(2, "0");
  const mins = (absMinutes % 60).toString().padStart(2, "0");
  return `UTC${sign}${hours}:${mins}`;
}

const TZ_ABBR_CACHE = new Map<string, string>();
function getTzAbbreviation(timeZone: string, isDst: boolean, date: Date): string {
  const key = `${timeZone}_${isDst ? "1" : "0"}`;
  let abbr = TZ_ABBR_CACHE.get(key);
  if (!abbr) {
    try {
      const tzPart = getTzNameFormatter(timeZone)
        .formatToParts(date)
        .find((p) => p.type === "timeZoneName");
      abbr = tzPart ? tzPart.value : timeZone;
    } catch {
      abbr = timeZone;
    }
    TZ_ABBR_CACHE.set(key, abbr);
  }
  return abbr;
}

const STD_OFFSET_CACHE = new Map<string, number>();
export function detectDst(date: Date, timeZone: string, knownOffset?: number): boolean {
  if (timeZone === "UTC") return false;
  try {
    const year = date.getFullYear();
    const cacheKey = `${timeZone}_${year}`;
    let stdOffset = STD_OFFSET_CACHE.get(cacheKey);
    if (stdOffset === undefined) {
      const janOffset = getTimezoneOffsetMinutes(new Date(Date.UTC(year, 0, 15)), timeZone);
      const julOffset = getTimezoneOffsetMinutes(new Date(Date.UTC(year, 6, 15)), timeZone);
      stdOffset = Math.min(janOffset, julOffset);
      STD_OFFSET_CACHE.set(cacheKey, stdOffset);
    }
    const currentOffset = knownOffset ?? getTimezoneOffsetMinutes(date, timeZone);
    return currentOffset > stdOffset;
  } catch {
    return false;
  }
}

export function convertTime(
  baseDate: Date,
  sourceZone: string,
  targetZone: string,
  is24Hour = false,
): ConvertedTimeResult {
  const meta = ZONE_METADATA[targetZone] || {
    city: targetZone.split("/").pop()?.replace(/_/g, " ") || targetZone,
    country: targetZone.split("/")[0] || "",
  };

  const formatter = getFormatter(targetZone, is24Hour);
  const parts = formatter.formatToParts(baseDate);

  let targetYear = 0;
  let targetMonth = 0;
  let targetDay = 0;
  let hour = 0;
  let minute = 0;
  let second = 0;
  let period: "AM" | "PM" | undefined;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    if (part.type === "year") targetYear = Number(part.value);
    else if (part.type === "month") targetMonth = Number(part.value);
    else if (part.type === "day") targetDay = Number(part.value);
    else if (part.type === "hour") hour = Number(part.value);
    else if (part.type === "minute") minute = Number(part.value);
    else if (part.type === "second") second = Number(part.value);
    else if (part.type === "dayPeriod") period = part.value as "AM" | "PM";
  }

  // Exact target offset in minutes
  let hour24 = hour;
  if (!is24Hour) {
    if (period === "PM" && hour < 12) hour24 = hour + 12;
    else if (period === "AM" && hour === 12) hour24 = 0;
  }
  const targetUtcMs = Date.UTC(targetYear, targetMonth - 1, targetDay, hour24, minute, second);
  const targetOffsetMinutes = Math.round((targetUtcMs - baseDate.getTime()) / 60000);
  const offsetString = formatOffsetString(targetOffsetMinutes);

  // Source zone values for day difference calculation
  let sourceYear = 0;
  let sourceMonth = 0;
  let sourceDay = 0;
  let sourceOffsetMinutes = 0;
  if (sourceZone === "UTC") {
    sourceYear = baseDate.getUTCFullYear();
    sourceMonth = baseDate.getUTCMonth() + 1;
    sourceDay = baseDate.getUTCDate();
    sourceOffsetMinutes = 0;
  } else if (sourceZone === targetZone) {
    sourceYear = targetYear;
    sourceMonth = targetMonth;
    sourceDay = targetDay;
    sourceOffsetMinutes = targetOffsetMinutes;
  } else {
    sourceOffsetMinutes = getTimezoneOffsetMinutes(baseDate, sourceZone);
    const srcFmt = getFormatter(sourceZone, true);
    const srcParts = srcFmt.formatToParts(baseDate);
    for (let i = 0; i < srcParts.length; i++) {
      const p = srcParts[i]!;
      if (p.type === "year") sourceYear = Number(p.value);
      else if (p.type === "month") sourceMonth = Number(p.value);
      else if (p.type === "day") sourceDay = Number(p.value);
    }
  }

  // Day difference calculation
  const sourceCalendarVal = sourceYear * 400 + sourceMonth * 32 + sourceDay;
  const targetCalendarVal = targetYear * 400 + targetMonth * 32 + targetDay;
  let dayDifference = 0;
  if (targetCalendarVal > sourceCalendarVal) dayDifference = 1;
  else if (targetCalendarVal < sourceCalendarVal) dayDifference = -1;

  const relativeDayLabel =
    dayDifference === 1 ? "Tomorrow" : dayDifference === -1 ? "Yesterday" : "Today";

  const relativeDiffMinutes = targetOffsetMinutes - sourceOffsetMinutes;
  const relativeDiffHours = relativeDiffMinutes / 60;
  const diffSign = relativeDiffHours >= 0 ? "+" : "-";
  const absDiffHours = Math.floor(Math.abs(relativeDiffHours));
  const absDiffMins = Math.abs(relativeDiffMinutes % 60);
  const relativeDiffLabel =
    absDiffMins > 0 ? `${diffSign}${absDiffHours}h ${absDiffMins}m` : `${diffSign}${absDiffHours}h`;

  const isDst = detectDst(baseDate, targetZone, targetOffsetMinutes);
  const timeZoneAbbreviation = getTzAbbreviation(targetZone, isDst, baseDate);

  const formattedDate = getDateFormatter(targetZone).format(baseDate);

  let formattedTime = "";
  if (is24Hour) {
    const h24 = hour.toString().padStart(2, "0");
    const m24 = minute.toString().padStart(2, "0");
    formattedTime = `${h24}:${m24}`;
  } else {
    const h12 = hour.toString().padStart(2, "0");
    const m12 = minute.toString().padStart(2, "0");
    formattedTime = `${h12}:${m12} ${period || ""}`.trim();
  }

  return {
    timezone: targetZone,
    city: meta.city,
    country: meta.country,
    formattedTime,
    formattedDate,
    hour,
    minute,
    second,
    period,
    dayDifference,
    relativeDayLabel,
    offsetMinutes: targetOffsetMinutes,
    offsetString,
    relativeDiffHours,
    relativeDiffLabel,
    timeZoneAbbreviation,
    isDst,
    isoString: baseDate.toISOString(),
    epochSeconds: Math.floor(baseDate.getTime() / 1000),
    epochMillis: baseDate.getTime(),
  };
}

export function formatForClipboard(
  result: ConvertedTimeResult,
  format: "iso" | "rfc" | "epoch_sec" | "epoch_ms" | "human" | "discord",
): string {
  const date = new Date(result.epochMillis);
  switch (format) {
    case "iso":
      return date.toISOString();
    case "rfc":
      return date.toUTCString();
    case "epoch_sec":
      return result.epochSeconds.toString();
    case "epoch_ms":
      return result.epochMillis.toString();
    case "human":
      return `${result.formattedTime} (${result.timeZoneAbbreviation}), ${result.formattedDate} - ${result.city}, ${result.country}`;
    case "discord":
      return `<t:${result.epochSeconds}:F>`;
  }
}
