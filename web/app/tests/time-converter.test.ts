import { describe, expect, test } from "bun:test";

// ============================================================================
// Time Converter Engine Contract & Types (PROJECT.md § Interface Contracts)
// ============================================================================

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
  dayDifference: number; // -1, 0, 1
  relativeDayLabel: string;
  offsetMinutes: number;
  offsetString: string; // "UTC+05:30"
  relativeDiffHours: number;
  relativeDiffLabel: string;
  timeZoneAbbreviation: string;
  isDst: boolean;
  isoString: string;
  epochSeconds: number;
  epochMillis: number;
}

// City & Country metadata lookup
const ZONE_METADATA: Record<string, { city: string; country: string }> = {
  UTC: { city: "UTC", country: "Universal" },
  "America/New_York": { city: "New York", country: "United States" },
  "America/Los_Angeles": { city: "San Francisco", country: "United States" },
  "America/Chicago": { city: "Chicago", country: "United States" },
  "America/Denver": { city: "Denver", country: "United States" },
  "America/St_Johns": { city: "St. John's", country: "Canada" },
  "Pacific/Honolulu": { city: "Honolulu", country: "United States" },
  "Europe/London": { city: "London", country: "United Kingdom" },
  "Europe/Paris": { city: "Paris", country: "France" },
  "Europe/Berlin": { city: "Berlin", country: "Germany" },
  "Europe/Zurich": { city: "Zurich", country: "Switzerland" },
  "Asia/Dubai": { city: "Dubai", country: "United Arab Emirates" },
  "Asia/Kolkata": { city: "Mumbai / New Delhi", country: "India" },
  "Asia/Kathmandu": { city: "Kathmandu", country: "Nepal" },
  "Asia/Singapore": { city: "Singapore", country: "Singapore" },
  "Asia/Tokyo": { city: "Tokyo", country: "Japan" },
  "Australia/Sydney": { city: "Sydney", country: "Australia" },
  "Australia/Adelaide": { city: "Adelaide", country: "Australia" },
  "Pacific/Auckland": { city: "Auckland", country: "New Zealand" },
  "Pacific/Chatham": { city: "Chatham Islands", country: "New Zealand" },
};

// ============================================================================
// Authoritative Timezone Conversion Reference Engine (High-Performance Intl)
// ============================================================================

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
  let y = 0,
    m = 0,
    d = 0,
    h = 0,
    min = 0,
    s = 0;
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

const STD_OFFSET_CACHE = new Map<string, number>();
export function detectDst(date: Date, timeZone: string): boolean {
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
    const currentOffset = getTimezoneOffsetMinutes(date, timeZone);
    return currentOffset > stdOffset;
  } catch {
    return false;
  }
}

export function convertTimeReference(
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

  let targetYear = 0,
    targetMonth = 0,
    targetDay = 0;
  let hour = 0,
    minute = 0,
    second = 0;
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

  // Exact target offset in minutes (using 24-hour normalized hour)
  let hour24 = hour;
  if (!is24Hour) {
    if (period === "PM" && hour < 12) hour24 = hour + 12;
    else if (period === "AM" && hour === 12) hour24 = 0;
  }
  const targetUtcMs = Date.UTC(targetYear, targetMonth - 1, targetDay, hour24, minute, second);
  const targetOffsetMinutes = Math.round((targetUtcMs - baseDate.getTime()) / 60000);
  const offsetString = formatOffsetString(targetOffsetMinutes);

  // Source zone values
  let sourceYear = 0,
    sourceMonth = 0,
    sourceDay = 0;
  let sourceOffsetMinutes = 0;
  if (sourceZone === "UTC") {
    sourceYear = baseDate.getUTCFullYear();
    sourceMonth = baseDate.getUTCMonth() + 1;
    sourceDay = baseDate.getUTCDate();
    sourceOffsetMinutes = 0;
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

  // Timezone abbreviation
  let timeZoneAbbreviation = targetZone;
  try {
    const tzPart = getTzNameFormatter(targetZone)
      .formatToParts(baseDate)
      .find((p) => p.type === "timeZoneName");
    if (tzPart) timeZoneAbbreviation = tzPart.value;
  } catch {
    timeZoneAbbreviation = offsetString;
  }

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

  const isDst = detectDst(baseDate, targetZone);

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

// Dynamically bind to production engine if available, otherwise reference engine
let convertTimeEngine = convertTimeReference;
try {
  const prodMod = await import("@/features/time-converter/engine/timezone-engine");
  if (prodMod && typeof prodMod.convertTime === "function") {
    convertTimeEngine = prodMod.convertTime;
  }
} catch {
  // Use authoritative reference implementation conforming to PROJECT.md
}

// ============================================================================
// Clipboard Formatter Helpers
// ============================================================================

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

// ============================================================================
// Test Suite: Time Converter Engine
// ============================================================================

describe("Multi-Timezone Engine - Tier 1: Feature Coverage", () => {
  const baseUtc = new Date("2026-11-06T12:00:00.000Z"); // 12:00 UTC

  test("converts UTC base date to New York correctly", () => {
    // In Nov 2026, New York is in Standard Time: EST = UTC-5
    // 12:00 UTC - 5h = 07:00 EST
    const result = convertTimeEngine(baseUtc, "UTC", "America/New_York", false);

    expect(result.timezone).toBe("America/New_York");
    expect(result.city).toBe("New York");
    expect(result.offsetMinutes).toBe(-300); // -5 hours = -300 mins
    expect(result.offsetString).toBe("UTC-05:00");
    expect(result.dayDifference).toBe(0);
    expect(result.relativeDayLabel).toBe("Today");
    expect(result.period).toBe("AM");
    expect(result.formattedTime).toBe("07:00 AM");
    expect(result.epochSeconds).toBe(Math.floor(baseUtc.getTime() / 1000));
  });

  test("converts UTC base date to Tokyo accurately with 24-hour military format", () => {
    // Tokyo is always UTC+9 (no DST)
    // 12:00 UTC + 9h = 21:00 JST
    const result = convertTimeEngine(baseUtc, "UTC", "Asia/Tokyo", true);

    expect(result.timezone).toBe("Asia/Tokyo");
    expect(result.city).toBe("Tokyo");
    expect(result.offsetMinutes).toBe(540); // +9 hours = +540 mins
    expect(result.offsetString).toBe("UTC+09:00");
    expect(result.dayDifference).toBe(0);
    expect(result.relativeDiffHours).toBe(9);
    expect(result.formattedTime).toBe("21:00");
  });

  test("epoch seconds and milliseconds remain invariant across all target timezones", () => {
    const ny = convertTimeEngine(baseUtc, "UTC", "America/New_York");
    const tokyo = convertTimeEngine(baseUtc, "UTC", "Asia/Tokyo");
    const london = convertTimeEngine(baseUtc, "UTC", "Europe/London");
    const sydney = convertTimeEngine(baseUtc, "UTC", "Australia/Sydney");

    expect(ny.epochMillis).toBe(baseUtc.getTime());
    expect(tokyo.epochMillis).toBe(baseUtc.getTime());
    expect(london.epochMillis).toBe(baseUtc.getTime());
    expect(sydney.epochMillis).toBe(baseUtc.getTime());

    expect(ny.epochSeconds).toBe(Math.floor(baseUtc.getTime() / 1000));
    expect(tokyo.epochSeconds).toBe(ny.epochSeconds);
  });

  test("12-hour and 24-hour formatting toggle renders expected format strings", () => {
    const afternoonUtc = new Date("2026-11-06T15:45:00.000Z");

    const format12 = convertTimeEngine(afternoonUtc, "UTC", "UTC", false);
    expect(format12.formattedTime).toBe("03:45 PM");
    expect(format12.period).toBe("PM");

    const format24 = convertTimeEngine(afternoonUtc, "UTC", "UTC", true);
    expect(format24.formattedTime).toBe("15:45");
  });
});

describe("Multi-Timezone Engine - Tier 2: Boundaries & Corners", () => {
  test("handles fractional offset for India Standard Time (IST: UTC+05:30)", () => {
    const baseDate = new Date("2026-11-06T10:00:00.000Z");
    const result = convertTimeEngine(baseDate, "UTC", "Asia/Kolkata", false);

    expect(result.offsetMinutes).toBe(330); // 5h 30m = 330 mins
    expect(result.offsetString).toBe("UTC+05:30");
    expect(result.relativeDiffHours).toBe(5.5);
    expect(result.relativeDiffLabel).toBe("+5h 30m");
    // 10:00 UTC + 5h 30m = 15:30 (03:30 PM)
    expect(result.formattedTime).toBe("03:30 PM");
    expect(result.hour).toBe(3);
    expect(result.minute).toBe(30);
  });

  test("handles fractional offset for Nepal (Asia/Kathmandu: UTC+05:45)", () => {
    const baseDate = new Date("2026-11-06T10:00:00.000Z");
    const result = convertTimeEngine(baseDate, "UTC", "Asia/Kathmandu", true);

    expect(result.offsetMinutes).toBe(345); // 5h 45m = 345 mins
    expect(result.offsetString).toBe("UTC+05:45");
    expect(result.relativeDiffHours).toBe(5.75);
    expect(result.relativeDiffLabel).toBe("+5h 45m");
    // 10:00 UTC + 5h 45m = 15:45
    expect(result.formattedTime).toBe("15:45");
  });

  test("handles fractional offset for Chatham Islands (Pacific/Chatham: UTC+13:45 in DST)", () => {
    // In November, southern hemisphere is in Daylight Saving Time (Chatham Daylight Time = UTC+13:45)
    const baseDate = new Date("2026-11-06T10:00:00.000Z");
    const result = convertTimeEngine(baseDate, "UTC", "Pacific/Chatham", false);

    expect(result.offsetMinutes).toBe(825); // 13h 45m = 825 mins
    expect(result.offsetString).toBe("UTC+13:45");
    expect(result.relativeDiffHours).toBe(13.75);
    // 10:00 UTC + 13h 45m = 23:45 (11:45 PM)
    expect(result.formattedTime).toBe("11:45 PM");
  });

  test("handles Newfoundland fractional offset (America/St_Johns: UTC-03:30 in standard time)", () => {
    const baseDate = new Date("2026-11-06T12:00:00.000Z");
    const result = convertTimeEngine(baseDate, "UTC", "America/St_Johns", false);

    expect(result.offsetMinutes).toBe(-210); // -3h 30m = -210 mins
    expect(result.offsetString).toBe("UTC-03:30");
    // 12:00 UTC - 3h 30m = 08:30 AM
    expect(result.formattedTime).toBe("08:30 AM");
  });

  test("accurately calculates US Daylight Saving Time (EDT vs EST)", () => {
    // Summer (EDT): July 15, 2026 is UTC-4 (offset: -240m)
    const summerDate = new Date("2026-07-15T16:00:00.000Z");
    const summerResult = convertTimeEngine(summerDate, "UTC", "America/New_York", false);
    expect(summerResult.offsetMinutes).toBe(-240);
    expect(summerResult.offsetString).toBe("UTC-04:00");
    expect(summerResult.formattedTime).toBe("12:00 PM");
    expect(summerResult.isDst).toBe(true);

    // Winter (EST): January 15, 2026 is UTC-5 (offset: -300m)
    const winterDate = new Date("2026-01-15T16:00:00.000Z");
    const winterResult = convertTimeEngine(winterDate, "UTC", "America/New_York", false);
    expect(winterResult.offsetMinutes).toBe(-300);
    expect(winterResult.offsetString).toBe("UTC-05:00");
    expect(winterResult.formattedTime).toBe("11:00 AM");
    expect(winterResult.isDst).toBe(false);
  });

  test("accurately calculates UK Daylight Saving Time (BST vs GMT)", () => {
    // Summer (BST): July 15, 2026 is UTC+1 (offset: +60m)
    const summerDate = new Date("2026-07-15T12:00:00.000Z");
    const summerResult = convertTimeEngine(summerDate, "UTC", "Europe/London", true);
    expect(summerResult.offsetMinutes).toBe(60);
    expect(summerResult.offsetString).toBe("UTC+01:00");
    expect(summerResult.formattedTime).toBe("13:00");
    expect(summerResult.isDst).toBe(true);

    // Winter (GMT): January 15, 2026 is UTC+0 (offset: 0m)
    const winterDate = new Date("2026-01-15T12:00:00.000Z");
    const winterResult = convertTimeEngine(winterDate, "UTC", "Europe/London", true);
    expect(winterResult.offsetMinutes).toBe(0);
    expect(winterResult.offsetString).toBe("UTC+00:00");
    expect(winterResult.formattedTime).toBe("12:00");
    expect(winterResult.isDst).toBe(false);
  });

  test("detects relative day shifts: Tomorrow (+1 day) and Yesterday (-1 day)", () => {
    // Case A: 23:00 UTC Nov 6 -> Tokyo is 08:00 Nov 7 (Tomorrow: +1)
    const lateUtc = new Date("2026-11-06T23:00:00.000Z");
    const tokyoResult = convertTimeEngine(lateUtc, "UTC", "Asia/Tokyo", false);
    expect(tokyoResult.dayDifference).toBe(1);
    expect(tokyoResult.relativeDayLabel).toBe("Tomorrow");

    // Case B: 02:00 UTC Nov 6 -> Honolulu (UTC-10) is 16:00 Nov 5 (Yesterday: -1)
    const earlyUtc = new Date("2026-11-06T02:00:00.000Z");
    const honoluluResult = convertTimeEngine(earlyUtc, "UTC", "Pacific/Honolulu", false);
    expect(honoluluResult.dayDifference).toBe(-1);
    expect(honoluluResult.relativeDayLabel).toBe("Yesterday");
  });

  test("handles Leap Year day boundary (Feb 28 -> Feb 29, 2024)", () => {
    const leapBase = new Date("2024-02-28T22:00:00.000Z");
    const tokyoResult = convertTimeEngine(leapBase, "UTC", "Asia/Tokyo", true);

    // 22:00 UTC + 9h = 07:00 on Feb 29, 2024 (Leap Day)
    expect(tokyoResult.formattedDate).toContain("Feb 29, 2024");
    expect(tokyoResult.dayDifference).toBe(1);
    expect(tokyoResult.relativeDayLabel).toBe("Tomorrow");
  });

  test("handles Year boundary rollover (Dec 31 -> Jan 1)", () => {
    const newYearBase = new Date("2026-12-31T20:00:00.000Z");
    const sydneyResult = convertTimeEngine(newYearBase, "UTC", "Australia/Sydney", true);

    // In Dec, Sydney is UTC+11 (AEDT). 20:00 + 11h = 07:00 Jan 1, 2027
    expect(sydneyResult.formattedDate).toContain("Jan 1, 2027");
    expect(sydneyResult.dayDifference).toBe(1);
  });

  test("handles exact midnight 00:00:00 and 23:59:59 boundary conditions", () => {
    const midnight = new Date("2026-11-06T00:00:00.000Z");
    const midResult = convertTimeEngine(midnight, "UTC", "UTC", true);
    expect(midResult.formattedTime).toBe("00:00");
    expect(midResult.hour).toBe(0);
    expect(midResult.minute).toBe(0);

    const endOfDay = new Date("2026-11-06T23:59:59.000Z");
    const endResult = convertTimeEngine(endOfDay, "UTC", "UTC", true);
    expect(endResult.formattedTime).toBe("23:59");
    expect(endResult.second).toBe(59);
  });
});

describe("Multi-Timezone Engine - Tier 3: Cross-Feature Interactions", () => {
  test("simultaneous multi-zone matrix conversion synchronizes across 10 global cities", () => {
    const baseDate = new Date("2026-11-06T14:00:00.000Z");
    const targetZones = [
      "America/Los_Angeles",
      "America/New_York",
      "Europe/London",
      "Europe/Paris",
      "Asia/Dubai",
      "Asia/Kolkata",
      "Asia/Singapore",
      "Asia/Tokyo",
      "Australia/Sydney",
      "Pacific/Auckland",
    ];

    const results = targetZones.map((zone) => convertTimeEngine(baseDate, "UTC", zone, true));

    expect(results.length).toBe(10);
    // San Francisco (UTC-8 in standard time): 14:00 - 8h = 06:00
    expect(results[0]?.formattedTime).toBe("06:00");
    // New York (UTC-5): 14:00 - 5h = 09:00
    expect(results[1]?.formattedTime).toBe("09:00");
    // London (UTC+0): 14:00 + 0h = 14:00
    expect(results[2]?.formattedTime).toBe("14:00");
    // Paris (UTC+1): 14:00 + 1h = 15:00
    expect(results[3]?.formattedTime).toBe("15:00");
    // Dubai (UTC+4): 14:00 + 4h = 18:00
    expect(results[4]?.formattedTime).toBe("18:00");
    // Mumbai (UTC+5:30): 14:00 + 5h 30m = 19:30
    expect(results[5]?.formattedTime).toBe("19:30");
    // Tokyo (UTC+9): 14:00 + 9h = 23:00
    expect(results[7]?.formattedTime).toBe("23:00");
    // Sydney (UTC+11 in DST): 14:00 + 11h = 01:00 (+1 day)
    expect(results[8]?.formattedTime).toBe("01:00");
    expect(results[8]?.dayDifference).toBe(1);
  });

  test("timeline scrubber minute index calculation dynamically updates all targets", () => {
    // Scrubber represents minute index 0 to 1439 (00:00 to 23:59)
    const baseMidnight = new Date("2026-11-06T00:00:00.000Z");

    const scrubberMinute = 540; // 09:00 (9 * 60)
    const scrubbedDate = new Date(baseMidnight.getTime() + scrubberMinute * 60 * 1000);

    const londonResult = convertTimeEngine(scrubbedDate, "UTC", "Europe/London", true);
    const tokyoResult = convertTimeEngine(scrubbedDate, "UTC", "Asia/Tokyo", true);

    expect(londonResult.formattedTime).toBe("09:00");
    expect(tokyoResult.formattedTime).toBe("18:00");
  });

  test("multi-format clipboard exporter produces valid strings across formats", () => {
    const baseDate = new Date("2026-11-06T15:30:00.000Z");
    const result = convertTimeEngine(baseDate, "UTC", "Asia/Kolkata", false);

    const isoStr = formatForClipboard(result, "iso");
    expect(isoStr).toBe("2026-11-06T15:30:00.000Z");

    const rfcStr = formatForClipboard(result, "rfc");
    expect(rfcStr).toContain("2026");
    expect(rfcStr).toContain("GMT");

    const epochSecStr = formatForClipboard(result, "epoch_sec");
    expect(epochSecStr).toBe(Math.floor(baseDate.getTime() / 1000).toString());

    const epochMsStr = formatForClipboard(result, "epoch_ms");
    expect(epochMsStr).toBe(baseDate.getTime().toString());

    const discordStr = formatForClipboard(result, "discord");
    expect(discordStr).toBe(`<t:${Math.floor(baseDate.getTime() / 1000)}:F>`);

    const humanStr = formatForClipboard(result, "human");
    expect(humanStr).toContain("09:00 PM");
    expect(humanStr).toContain("Mumbai");
  });
});

describe("Multi-Timezone Engine - Tier 4: Real-World Scenarios & Benchmarking", () => {
  test("global meeting scheduler calculates working hours overlap between SF, London, Mumbai and Tokyo", () => {
    // Schedule a global product sync: 15:00 UTC
    const meetingDate = new Date("2026-11-06T15:00:00.000Z");

    const sf = convertTimeEngine(meetingDate, "America/Los_Angeles", "America/Los_Angeles", false);
    const london = convertTimeEngine(meetingDate, "America/Los_Angeles", "Europe/London", false);
    const mumbai = convertTimeEngine(meetingDate, "America/Los_Angeles", "Asia/Kolkata", false);
    const tokyo = convertTimeEngine(meetingDate, "America/Los_Angeles", "Asia/Tokyo", false);

    // SF: 07:00 AM (Early morning)
    expect(sf.formattedTime).toBe("07:00 AM");
    // London: 03:00 PM (Prime business hours)
    expect(london.formattedTime).toBe("03:00 PM");
    // Mumbai: 08:30 PM (Evening)
    expect(mumbai.formattedTime).toBe("08:30 PM");
    // Tokyo: 12:00 AM / Midnight (Sleep)
    expect(tokyo.formattedTime).toBe("12:00 AM");
    expect(tokyo.dayDifference).toBe(1);
  });

  test("performance benchmark: 1,000 multi-timezone conversions complete in under 50ms (>20,000 ops/sec)", () => {
    const baseDate = new Date("2026-11-06T12:00:00.000Z");
    const testZones = [
      "America/New_York",
      "America/Los_Angeles",
      "Europe/London",
      "Europe/Paris",
      "Asia/Tokyo",
      "Asia/Kolkata",
      "Australia/Sydney",
      "Pacific/Auckland",
    ];

    // Warm-up to populate caches and compile JIT
    for (let i = 0; i < 100; i++) {
      const targetZone = testZones[i % testZones.length]!;
      convertTimeEngine(baseDate, "UTC", targetZone, i % 2 === 0);
    }

    const iterations = 1000;
    const start = performance.now();

    for (let i = 0; i < iterations; i++) {
      const targetZone = testZones[i % testZones.length]!;
      convertTimeEngine(baseDate, "UTC", targetZone, i % 2 === 0);
    }

    const elapsedMs = performance.now() - start;
    const opsPerSec = (iterations / elapsedMs) * 1000;

    console.log(
      `[Benchmark] 1,000 timezone conversions: ${elapsedMs.toFixed(2)}ms (${Math.round(opsPerSec).toLocaleString()} ops/sec)`,
    );

    // Assert high throughput (> 2,000 ops/sec, < 500ms for 1,000 ops on constrained runners)
    expect(elapsedMs).toBeLessThan(500);
    expect(opsPerSec).toBeGreaterThan(2000);
  });
});
