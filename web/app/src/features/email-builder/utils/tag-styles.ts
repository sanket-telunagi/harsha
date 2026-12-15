export type TagTone = "auto" | "indigo" | "green" | "amber" | "red" | "neutral";
export type TagVariant = "soft" | "outlined" | "solid";
export type TagSurface = "light" | "dark";
export type TagIcon = "auto" | "check" | "block" | "minus" | "spinner" | "none";

export interface TagChipItem {
  text: string;
  tone: TagTone;
  variant: TagVariant;
  icon: TagIcon;
}

const TONE_PALETTE = {
  light: {
    indigo: {
      soft: { bg: "#eef2ff", fg: "#4338ca", border: "transparent" },
      outlined: { bg: "#eef2ff", fg: "#4338ca", border: "#a5b4fc" },
      solid: { bg: "#4f46e5", fg: "#ffffff", border: "transparent" },
    },
    red: {
      soft: { bg: "#fef2f2", fg: "#dc2626", border: "transparent" },
      outlined: { bg: "#fef2f2", fg: "#dc2626", border: "#fca5a5" },
      solid: { bg: "#dc2626", fg: "#ffffff", border: "transparent" },
    },
    neutral: {
      soft: { bg: "#f1f5f9", fg: "#334155", border: "transparent" },
      outlined: { bg: "#f8fafc", fg: "#334155", border: "#cbd5e1" },
      solid: { bg: "#27272a", fg: "#ffffff", border: "transparent" },
    },
    green: {
      soft: { bg: "#dcfce7", fg: "#15803d", border: "transparent" },
      outlined: { bg: "#ecfdf5", fg: "#15803d", border: "#86efac" },
      solid: { bg: "#16a34a", fg: "#ffffff", border: "transparent" },
    },
    amber: {
      soft: { bg: "#fff7ed", fg: "#c2410c", border: "transparent" },
      outlined: { bg: "#fff7ed", fg: "#c2410c", border: "#fdba74" },
      solid: { bg: "#ea580c", fg: "#ffffff", border: "transparent" },
    },
  },
  dark: {
    indigo: {
      soft: { bg: "#1e1b4b", fg: "#a5b4fc", border: "transparent" },
      outlined: { bg: "#1e1b4b", fg: "#a5b4fc", border: "#4f46e5" },
      solid: { bg: "#4f46e5", fg: "#ffffff", border: "transparent" },
    },
    red: {
      soft: { bg: "#450a0a", fg: "#fca5a5", border: "transparent" },
      outlined: { bg: "#450a0a", fg: "#fca5a5", border: "#dc2626" },
      solid: { bg: "#dc2626", fg: "#ffffff", border: "transparent" },
    },
    neutral: {
      soft: { bg: "#18181b", fg: "#d4d4d8", border: "transparent" },
      outlined: { bg: "#18181b", fg: "#d4d4d8", border: "#3f3f46" },
      solid: { bg: "#27272a", fg: "#ffffff", border: "transparent" },
    },
    green: {
      soft: { bg: "#052e16", fg: "#86efac", border: "transparent" },
      outlined: { bg: "#052e16", fg: "#86efac", border: "#16a34a" },
      solid: { bg: "#16a34a", fg: "#ffffff", border: "transparent" },
    },
    amber: {
      soft: { bg: "#431407", fg: "#fdba74", border: "transparent" },
      outlined: { bg: "#431407", fg: "#fdba74", border: "#ea580c" },
      solid: { bg: "#ea580c", fg: "#ffffff", border: "transparent" },
    },
  },
} as const;

export type ResolvedTone = keyof typeof TONE_PALETTE.light;

export function inferToneFromValue(value: string): ResolvedTone {
  const low = value.trim().toLowerCase();
  if (["verified", "true", "yes", "approved", "trusted"].includes(low)) return "indigo";
  if (
    ["blocked", "fail", "failed", "error", "declined", "rejected", "banned", "500"].includes(low)
  ) {
    return "red";
  }
  if (["inactive", "disabled", "paused", "archived", "offline", "none"].includes(low)) {
    return "neutral";
  }
  if (
    [
      "active",
      "ok",
      "pass",
      "passed",
      "success",
      "succeeded",
      "confirmed",
      "paid",
      "done",
      "200",
    ].includes(low)
  ) {
    return "green";
  }
  if (
    ["unverified", "warn", "warning", "pending", "queued", "running", "in_progress"].includes(low)
  ) {
    return "amber";
  }
  return "neutral";
}

export function resolveTagVisual(
  text: string,
  tone: TagTone = "auto",
  variant: TagVariant = "soft",
  surface: TagSurface = "light",
  icon: TagIcon = "auto",
): { bg: string; fg: string; border: string; symbol: string; resolvedTone: ResolvedTone } {
  const resolvedTone: ResolvedTone = tone === "auto" ? inferToneFromValue(text) : tone;
  const colors = TONE_PALETTE[surface][resolvedTone][variant];

  const iconMap: Record<Exclude<TagIcon, "auto">, string> = {
    check: "✓",
    block: "⊘",
    minus: "⊖",
    spinner: "✺",
    none: "",
  };
  let symbol = "";
  if (icon === "auto") {
    if (resolvedTone === "indigo" || resolvedTone === "green") symbol = "✓";
    else if (resolvedTone === "red") symbol = "⊘";
    else if (resolvedTone === "amber") symbol = "✺";
    else symbol = "⊖";
  } else {
    symbol = iconMap[icon];
  }
  return { ...colors, symbol, resolvedTone };
}
