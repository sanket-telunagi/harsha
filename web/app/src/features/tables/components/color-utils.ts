import type React from "react";
import type { BadgeProps } from "@/components/ui/badge";
import type { BadgeColor } from "../types";

export interface ColorDefinition {
  id: BadgeColor;
  label: string;
  dotColor: string;
  pillClasses: string;
  borderClasses: string;
  classNames: string;
  solidBg: string;
  softBg: string;
  softText: string;
  darkSoftBg: string;
  darkSoftText: string;
}

const TAG_BORDER_LIGHT = "rgba(9, 9, 11, 0.10)";
const TAG_BORDER_DARK = "rgba(255, 255, 255, 0.12)";
const TAG_BORDER_CLASSES = "border-black/10 dark:border-white/[0.12]";

export const NOTION_TAG_PILL_CLASSES =
  "inline-flex min-h-[22px] items-center gap-[5px] rounded-md border px-[8px] py-[2px] text-[12px] leading-[16px] font-medium whitespace-nowrap";

export const COLOR_PALETTE: ColorDefinition[] = [
  {
    id: "coral",
    label: "Coral",
    dotColor: "bg-[#E65747]",
    pillClasses: `bg-[#E65747]/15 text-[#9E2A1E] dark:text-[#F48F84] ${TAG_BORDER_CLASSES}`,
    borderClasses: TAG_BORDER_CLASSES,
    classNames: `bg-[#E65747]/15 text-[#9E2A1E] dark:text-[#F48F84] ${TAG_BORDER_CLASSES}`,
    solidBg: "#E65747",
    softBg: "#FDECEB",
    softText: "#9E2A1E",
    darkSoftBg: "#2E1A18",
    darkSoftText: "#F48F84",
  },
  {
    id: "marigold",
    label: "Marigold",
    dotColor: "bg-[#F5C46B]",
    pillClasses: `bg-[#F5C46B]/20 text-[#7A4F07] dark:text-[#F5C46B] ${TAG_BORDER_CLASSES}`,
    borderClasses: TAG_BORDER_CLASSES,
    classNames: `bg-[#F5C46B]/20 text-[#7A4F07] dark:text-[#F5C46B] ${TAG_BORDER_CLASSES}`,
    solidBg: "#F5C46B",
    softBg: "#FEF6E6",
    softText: "#7A4F07",
    darkSoftBg: "#2B2214",
    darkSoftText: "#F5C46B",
  },
  {
    id: "butter",
    label: "Butter",
    dotColor: "bg-[#FAEB95]",
    pillClasses: `bg-[#FAEB95]/28 text-[#6E5B08] dark:text-[#FAEB95] ${TAG_BORDER_CLASSES}`,
    borderClasses: TAG_BORDER_CLASSES,
    classNames: `bg-[#FAEB95]/28 text-[#6E5B08] dark:text-[#FAEB95] ${TAG_BORDER_CLASSES}`,
    solidBg: "#FAEB95",
    softBg: "#FEFBE8",
    softText: "#6E5B08",
    darkSoftBg: "#2A2616",
    darkSoftText: "#FAEB95",
  },
  {
    id: "mint",
    label: "Mint",
    dotColor: "bg-[#90DCCA]",
    pillClasses: `bg-[#90DCCA]/20 text-[#0F5C4D] dark:text-[#90DCCA] ${TAG_BORDER_CLASSES}`,
    borderClasses: TAG_BORDER_CLASSES,
    classNames: `bg-[#90DCCA]/20 text-[#0F5C4D] dark:text-[#90DCCA] ${TAG_BORDER_CLASSES}`,
    solidBg: "#90DCCA",
    softBg: "#EAF9F5",
    softText: "#0F5C4D",
    darkSoftBg: "#152B27",
    darkSoftText: "#90DCCA",
  },
  {
    id: "blue",
    label: "Blue",
    dotColor: "bg-blue-500",
    pillClasses: `bg-blue-500/12 text-blue-700 dark:text-blue-300 ${TAG_BORDER_CLASSES}`,
    borderClasses: TAG_BORDER_CLASSES,
    classNames: `bg-blue-500/12 text-blue-700 dark:text-blue-300 ${TAG_BORDER_CLASSES}`,
    solidBg: "#2563eb",
    softBg: "#EFF6FF",
    softText: "#1E40AF",
    darkSoftBg: "#152233",
    darkSoftText: "#93C5FD",
  },
  {
    id: "emerald",
    label: "Emerald",
    dotColor: "bg-emerald-500",
    pillClasses: `bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 ${TAG_BORDER_CLASSES}`,
    borderClasses: TAG_BORDER_CLASSES,
    classNames: `bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 ${TAG_BORDER_CLASSES}`,
    solidBg: "#10b981",
    softBg: "#ECFDF5",
    softText: "#065F46",
    darkSoftBg: "#132620",
    darkSoftText: "#6EE7B7",
  },
  {
    id: "purple",
    label: "Purple",
    dotColor: "bg-purple-500",
    pillClasses: `bg-purple-500/12 text-purple-700 dark:text-purple-300 ${TAG_BORDER_CLASSES}`,
    borderClasses: TAG_BORDER_CLASSES,
    classNames: `bg-purple-500/12 text-purple-700 dark:text-purple-300 ${TAG_BORDER_CLASSES}`,
    solidBg: "#9333ea",
    softBg: "#F5F3FF",
    softText: "#5B21B6",
    darkSoftBg: "#221B33",
    darkSoftText: "#C4B5FD",
  },
  {
    id: "amber",
    label: "Amber",
    dotColor: "bg-amber-500",
    pillClasses: `bg-amber-500/12 text-amber-700 dark:text-amber-300 ${TAG_BORDER_CLASSES}`,
    borderClasses: TAG_BORDER_CLASSES,
    classNames: `bg-amber-500/12 text-amber-700 dark:text-amber-300 ${TAG_BORDER_CLASSES}`,
    solidBg: "#f59e0b",
    softBg: "#FFFBEB",
    softText: "#92400E",
    darkSoftBg: "#2B2113",
    darkSoftText: "#FCD34D",
  },
  {
    id: "rose",
    label: "Rose",
    dotColor: "bg-rose-500",
    pillClasses: `bg-rose-500/12 text-rose-700 dark:text-rose-300 ${TAG_BORDER_CLASSES}`,
    borderClasses: TAG_BORDER_CLASSES,
    classNames: `bg-rose-500/12 text-rose-700 dark:text-rose-300 ${TAG_BORDER_CLASSES}`,
    solidBg: "#f43f5e",
    softBg: "#FFF1F2",
    softText: "#BE123C",
    darkSoftBg: "#2E181E",
    darkSoftText: "#FDA4AF",
  },
  {
    id: "teal",
    label: "Teal",
    dotColor: "bg-teal-500",
    pillClasses: `bg-teal-500/12 text-teal-700 dark:text-teal-300 ${TAG_BORDER_CLASSES}`,
    borderClasses: TAG_BORDER_CLASSES,
    classNames: `bg-teal-500/12 text-teal-700 dark:text-teal-300 ${TAG_BORDER_CLASSES}`,
    solidBg: "#14b8a6",
    softBg: "#F0FDFA",
    softText: "#0F766E",
    darkSoftBg: "#132929",
    darkSoftText: "#5EEAD4",
  },
  {
    id: "orange",
    label: "Orange",
    dotColor: "bg-orange-500",
    pillClasses: `bg-orange-500/12 text-orange-700 dark:text-orange-300 ${TAG_BORDER_CLASSES}`,
    borderClasses: TAG_BORDER_CLASSES,
    classNames: `bg-orange-500/12 text-orange-700 dark:text-orange-300 ${TAG_BORDER_CLASSES}`,
    solidBg: "#f97316",
    softBg: "#FFF7ED",
    softText: "#9A3412",
    darkSoftBg: "#2B1E14",
    darkSoftText: "#FDBA74",
  },
  {
    id: "sky",
    label: "Sky",
    dotColor: "bg-sky-500",
    pillClasses: `bg-sky-500/12 text-sky-700 dark:text-sky-300 ${TAG_BORDER_CLASSES}`,
    borderClasses: TAG_BORDER_CLASSES,
    classNames: `bg-sky-500/12 text-sky-700 dark:text-sky-300 ${TAG_BORDER_CLASSES}`,
    solidBg: "#0ea5e9",
    softBg: "#F0F9FF",
    softText: "#0369A1",
    darkSoftBg: "#142633",
    darkSoftText: "#7DD3FC",
  },
  {
    id: "indigo",
    label: "Indigo",
    dotColor: "bg-indigo-500",
    pillClasses: `bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 ${TAG_BORDER_CLASSES}`,
    borderClasses: TAG_BORDER_CLASSES,
    classNames: `bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 ${TAG_BORDER_CLASSES}`,
    solidBg: "#6366f1",
    softBg: "#EEF2FF",
    softText: "#4338CA",
    darkSoftBg: "#1C1E38",
    darkSoftText: "#A5B4FC",
  },
  {
    id: "violet",
    label: "Violet",
    dotColor: "bg-violet-500",
    pillClasses: `bg-violet-500/12 text-violet-700 dark:text-violet-300 ${TAG_BORDER_CLASSES}`,
    borderClasses: TAG_BORDER_CLASSES,
    classNames: `bg-violet-500/12 text-violet-700 dark:text-violet-300 ${TAG_BORDER_CLASSES}`,
    solidBg: "#8b5cf6",
    softBg: "#F5F3FF",
    softText: "#6D28D9",
    darkSoftBg: "#211B36",
    darkSoftText: "#C4B5FD",
  },
  {
    id: "fuchsia",
    label: "Fuchsia",
    dotColor: "bg-fuchsia-500",
    pillClasses: `bg-fuchsia-500/12 text-fuchsia-700 dark:text-fuchsia-300 ${TAG_BORDER_CLASSES}`,
    borderClasses: TAG_BORDER_CLASSES,
    classNames: `bg-fuchsia-500/12 text-fuchsia-700 dark:text-fuchsia-300 ${TAG_BORDER_CLASSES}`,
    solidBg: "#d946ef",
    softBg: "#FDF4FF",
    softText: "#A21CAF",
    darkSoftBg: "#2B1932",
    darkSoftText: "#F0ABFC",
  },
  {
    id: "pink",
    label: "Pink",
    dotColor: "bg-pink-500",
    pillClasses: `bg-pink-500/12 text-pink-700 dark:text-pink-300 ${TAG_BORDER_CLASSES}`,
    borderClasses: TAG_BORDER_CLASSES,
    classNames: `bg-pink-500/12 text-pink-700 dark:text-pink-300 ${TAG_BORDER_CLASSES}`,
    solidBg: "#ec4899",
    softBg: "#FDF2F8",
    softText: "#9D174D",
    darkSoftBg: "#2C1925",
    darkSoftText: "#F9A8D4",
  },
  {
    id: "red",
    label: "Red",
    dotColor: "bg-red-500",
    pillClasses: `bg-red-500/12 text-red-700 dark:text-red-300 ${TAG_BORDER_CLASSES}`,
    borderClasses: TAG_BORDER_CLASSES,
    classNames: `bg-red-500/12 text-red-700 dark:text-red-300 ${TAG_BORDER_CLASSES}`,
    solidBg: "#ef4444",
    softBg: "#FEF2F2",
    softText: "#991B1B",
    darkSoftBg: "#2D1819",
    darkSoftText: "#FCA5A5",
  },
  {
    id: "green",
    label: "Green",
    dotColor: "bg-emerald-500",
    pillClasses: `bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 ${TAG_BORDER_CLASSES}`,
    borderClasses: TAG_BORDER_CLASSES,
    classNames: `bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 ${TAG_BORDER_CLASSES}`,
    solidBg: "#22c55e",
    softBg: "#ECFDF5",
    softText: "#065F46",
    darkSoftBg: "#132620",
    darkSoftText: "#86EFAC",
  },
  {
    id: "cyan",
    label: "Cyan",
    dotColor: "bg-cyan-500",
    pillClasses: `bg-cyan-500/12 text-cyan-700 dark:text-cyan-300 ${TAG_BORDER_CLASSES}`,
    borderClasses: TAG_BORDER_CLASSES,
    classNames: `bg-cyan-500/12 text-cyan-700 dark:text-cyan-300 ${TAG_BORDER_CLASSES}`,
    solidBg: "#06b6d4",
    softBg: "#ECFEFF",
    softText: "#0E7490",
    darkSoftBg: "#13282F",
    darkSoftText: "#67E8F9",
  },
  {
    id: "lime",
    label: "Lime",
    dotColor: "bg-lime-500",
    pillClasses: `bg-lime-500/12 text-lime-700 dark:text-lime-300 ${TAG_BORDER_CLASSES}`,
    borderClasses: TAG_BORDER_CLASSES,
    classNames: `bg-lime-500/12 text-lime-700 dark:text-lime-300 ${TAG_BORDER_CLASSES}`,
    solidBg: "#84cc16",
    softBg: "#F7FEE7",
    softText: "#4D7C0F",
    darkSoftBg: "#1E2816",
    darkSoftText: "#BEF264",
  },
  {
    id: "yellow",
    label: "Yellow",
    dotColor: "bg-yellow-500",
    pillClasses: `bg-yellow-500/12 text-yellow-700 dark:text-yellow-300 ${TAG_BORDER_CLASSES}`,
    borderClasses: TAG_BORDER_CLASSES,
    classNames: `bg-yellow-500/12 text-yellow-700 dark:text-yellow-300 ${TAG_BORDER_CLASSES}`,
    solidBg: "#eab308",
    softBg: "#FEFCE8",
    softText: "#854D0E",
    darkSoftBg: "#282213",
    darkSoftText: "#FDE68A",
  },
  {
    id: "brown",
    label: "Brown",
    dotColor: "bg-amber-800",
    pillClasses: `bg-amber-900/12 text-amber-900 dark:text-amber-300 ${TAG_BORDER_CLASSES}`,
    borderClasses: TAG_BORDER_CLASSES,
    classNames: `bg-amber-900/12 text-amber-900 dark:text-amber-300 ${TAG_BORDER_CLASSES}`,
    solidBg: "#92400e",
    softBg: "#F7F3EF",
    softText: "#5C3D2E",
    darkSoftBg: "#261F1B",
    darkSoftText: "#E6C7B3",
  },
  {
    id: "slate",
    label: "Slate",
    dotColor: "bg-slate-400",
    pillClasses: `bg-slate-500/12 text-slate-700 dark:text-slate-300 ${TAG_BORDER_CLASSES}`,
    borderClasses: TAG_BORDER_CLASSES,
    classNames: `bg-slate-500/12 text-slate-700 dark:text-slate-300 ${TAG_BORDER_CLASSES}`,
    solidBg: "#64748b",
    softBg: "#F4F4F5",
    softText: "#3F3F46",
    darkSoftBg: "#1F2227",
    darkSoftText: "#D4D4D8",
  },
  {
    id: "gray",
    label: "Gray",
    dotColor: "bg-zinc-400",
    pillClasses: `bg-zinc-500/10 text-zinc-700 dark:text-zinc-200 ${TAG_BORDER_CLASSES}`,
    borderClasses: TAG_BORDER_CLASSES,
    classNames: `bg-zinc-500/10 text-zinc-700 dark:text-zinc-200 ${TAG_BORDER_CLASSES}`,
    solidBg: "#71717a",
    softBg: "#F4F4F5",
    softText: "#27272A",
    darkSoftBg: "#1E1E22",
    darkSoftText: "#E4E4E7",
  },
];

export function getDeterministicColor(str: string): BadgeColor {
  if (!str) return "blue";
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  const usable = COLOR_PALETTE.filter((c) => c.id !== "gray" && c.id !== "slate");
  const index = Math.abs(hash) % usable.length;
  return usable[index]!.id;
}

export function getColorDef(color?: string, fallbackLabel?: string): ColorDefinition {
  if (!color) {
    if (fallbackLabel) {
      const autoColor = getDeterministicColor(fallbackLabel);
      return COLOR_PALETTE.find((c) => c.id === autoColor) || COLOR_PALETTE[0]!;
    }
    return COLOR_PALETTE[0]!;
  }
  const normalized = color.toLowerCase();
  const match = COLOR_PALETTE.find(
    (c) => c.id === normalized || c.label.toLowerCase() === normalized,
  );
  if (match) return match;

  if (fallbackLabel) {
    const autoColor = getDeterministicColor(fallbackLabel);
    return COLOR_PALETTE.find((c) => c.id === autoColor) || COLOR_PALETTE[0]!;
  }

  return COLOR_PALETTE[0]!;
}

export function getTagColorClass(color?: string, fallbackLabel?: string): string {
  return getColorDef(color, fallbackLabel).pillClasses;
}

export function getNextPaletteColor(existingCount: number): BadgeColor {
  const usable = COLOR_PALETTE.filter((c) => c.id !== "gray" && c.id !== "slate");
  return usable[existingCount % usable.length]?.id ?? "blue";
}

export interface NotionColorDef {
  name: string;
  label: string;
  lightBg: string;
  lightFg: string;
  lightBorder: string;
  darkBg: string;
  darkFg: string;
  darkBorder: string;
}

export const NOTION_COLORS: NotionColorDef[] = [
  {
    name: "gray",
    label: "Gray",
    lightBg: "#F4F4F5",
    lightFg: "#27272A",
    lightBorder: TAG_BORDER_LIGHT,
    darkBg: "#1E1E22",
    darkFg: "#E4E4E7",
    darkBorder: TAG_BORDER_DARK,
  },
  {
    name: "brown",
    label: "Brown",
    lightBg: "#F7F3EF",
    lightFg: "#5C3D2E",
    lightBorder: TAG_BORDER_LIGHT,
    darkBg: "#261F1B",
    darkFg: "#E6C7B3",
    darkBorder: TAG_BORDER_DARK,
  },
  {
    name: "orange",
    label: "Orange",
    lightBg: "#FFF7ED",
    lightFg: "#9A3412",
    lightBorder: TAG_BORDER_LIGHT,
    darkBg: "#2B1E14",
    darkFg: "#FDBA74",
    darkBorder: TAG_BORDER_DARK,
  },
  {
    name: "yellow",
    label: "Yellow",
    lightBg: "#FEFCE8",
    lightFg: "#854D0E",
    lightBorder: TAG_BORDER_LIGHT,
    darkBg: "#282213",
    darkFg: "#FDE68A",
    darkBorder: TAG_BORDER_DARK,
  },
  {
    name: "green",
    label: "Green",
    lightBg: "#ECFDF5",
    lightFg: "#065F46",
    lightBorder: TAG_BORDER_LIGHT,
    darkBg: "#132620",
    darkFg: "#86EFAC",
    darkBorder: TAG_BORDER_DARK,
  },
  {
    name: "blue",
    label: "Blue",
    lightBg: "#EFF6FF",
    lightFg: "#1E40AF",
    lightBorder: TAG_BORDER_LIGHT,
    darkBg: "#152233",
    darkFg: "#93C5FD",
    darkBorder: TAG_BORDER_DARK,
  },
  {
    name: "purple",
    label: "Purple",
    lightBg: "#F5F3FF",
    lightFg: "#5B21B6",
    lightBorder: TAG_BORDER_LIGHT,
    darkBg: "#221B33",
    darkFg: "#C4B5FD",
    darkBorder: TAG_BORDER_DARK,
  },
  {
    name: "pink",
    label: "Pink",
    lightBg: "#FDF2F8",
    lightFg: "#9D174D",
    lightBorder: TAG_BORDER_LIGHT,
    darkBg: "#2C1925",
    darkFg: "#F9A8D4",
    darkBorder: TAG_BORDER_DARK,
  },
  {
    name: "red",
    label: "Red",
    lightBg: "#FEF2F2",
    lightFg: "#991B1B",
    lightBorder: TAG_BORDER_LIGHT,
    darkBg: "#2D1819",
    darkFg: "#FCA5A5",
    darkBorder: TAG_BORDER_DARK,
  },
];

export interface RGB {
  r: number;
  g: number;
  b: number;
}

export function parseHexColor(hex: string): RGB | null {
  const m = hex.trim().replace(/^#/, "");
  if (!/^([0-9a-f]{3}|[0-9a-f]{6})$/i.test(m)) return null;
  const full =
    m.length === 3
      ? m
          .split("")
          .map((c) => c + c)
          .join("")
      : m;
  return {
    r: parseInt(full.slice(0, 2), 16),
    g: parseInt(full.slice(2, 4), 16),
    b: parseInt(full.slice(4, 6), 16),
  };
}

export function getContrastTextColor(hex: string): string {
  const rgb = parseHexColor(hex);
  if (!rgb) return "#37352f";
  const l = 0.2126 * (rgb.r / 255) + 0.7152 * (rgb.g / 255) + 0.0722 * (rgb.b / 255);
  return l > 0.55 ? "#111827" : "#FFFFFF";
}

const BADGE_VARIANT_MAP: Record<string, NonNullable<BadgeProps["variant"]>> = {
  gray: "gray",
  slate: "gray",
  brown: "brown",
  orange: "orange",
  coral: "red",
  red: "red",
  rose: "red",
  marigold: "amber",
  amber: "amber",
  yellow: "yellow",
  butter: "yellow",
  lime: "lime",
  green: "green",
  emerald: "sage",
  mint: "teal",
  teal: "teal",
  cyan: "cyan",
  sky: "cyan",
  blue: "blue",
  indigo: "indigo",
  violet: "purple",
  purple: "purple",
  fuchsia: "pink",
  pink: "pink",
};

export function getTagBadgeVariant(
  color?: string,
  fallbackLabel?: string,
): NonNullable<BadgeProps["variant"]> {
  if (color) {
    const key = color.trim().toLowerCase();
    const mapped = BADGE_VARIANT_MAP[key];
    if (mapped) return mapped;
    if (parseHexColor(color)) return "secondary";
  }
  if (fallbackLabel) {
    const auto = getDeterministicColor(fallbackLabel);
    return BADGE_VARIANT_MAP[auto] ?? "blue";
  }
  return "gray";
}

export function getNotionPillStyles(
  colorSpec?: string,
  _isDark = false,
): React.CSSProperties | undefined {
  if (!colorSpec) return undefined;

  // Named colors render via the shared CSS-variable Admin Badge tokens (pastel-pill-*).
  // Inline styles are reserved strictly for custom user hex colors.
  const key = colorSpec.trim().toLowerCase();
  if (
    BADGE_VARIANT_MAP[key] ||
    NOTION_COLORS.some((c) => c.name.toLowerCase() === key) ||
    COLOR_PALETTE.some((c) => c.id.toLowerCase() === key)
  ) {
    return undefined;
  }

  const rgb = parseHexColor(colorSpec);
  if (rgb) {
    const hex = colorSpec.startsWith("#") ? colorSpec : `#${colorSpec}`;
    const fg = getContrastTextColor(hex);
    return {
      backgroundColor: hex,
      color: fg,
      borderColor: "rgb(255 255 255 / 0.14)",
    };
  }

  return undefined;
}

export interface CoverPreset {
  id: string;
  label: string;
  category: "gradient" | "solid" | "pastel";
  css: string;
}

export const NOTION_COVER_PRESETS: CoverPreset[] = [
  {
    id: "aurora",
    label: "Aurora",
    category: "gradient",
    css: "linear-gradient(120deg, #6366f1 0%, #8b5cf6 35%, #ec4899 70%, #f59e0b 100%)",
  },
  {
    id: "ocean",
    label: "Ocean Mist",
    category: "gradient",
    css: "linear-gradient(125deg, #0ea5e9 0%, #2563eb 50%, #4f46e5 100%)",
  },
  {
    id: "sunset",
    label: "Warm Sunset",
    category: "gradient",
    css: "linear-gradient(120deg, #f97316 0%, #fb7185 55%, #c084fc 100%)",
  },
  {
    id: "forest",
    label: "Emerald Forest",
    category: "gradient",
    css: "linear-gradient(120deg, #059669 0%, #14b8a6 50%, #0ea5e9 100%)",
  },
  {
    id: "lavender-dream",
    label: "Lavender Haze",
    category: "gradient",
    css: "linear-gradient(120deg, #a855f7 0%, #6366f1 50%, #38bdf8 100%)",
  },
  {
    id: "peach-bloom",
    label: "Peach Bloom",
    category: "pastel",
    css: "linear-gradient(120deg, #fde68a 0%, #fca5a5 55%, #f9a8d4 100%)",
  },
  {
    id: "mint-breeze",
    label: "Mint Breeze",
    category: "pastel",
    css: "linear-gradient(120deg, #a7f3d0 0%, #bae6fd 55%, #ddd6fe 100%)",
  },
  {
    id: "rose-quartz",
    label: "Rose Quartz",
    category: "pastel",
    css: "linear-gradient(120deg, #fecdd3 0%, #f5d0fe 55%, #c7d2fe 100%)",
  },
  {
    id: "midnight",
    label: "Midnight Slate",
    category: "gradient",
    css: "linear-gradient(135deg, #0f172a 0%, #1e1b4b 50%, #312e81 100%)",
  },
  {
    id: "solid-red",
    label: "Coral Red",
    category: "solid",
    css: "#E03E3E",
  },
  {
    id: "solid-orange",
    label: "Tangerine",
    category: "solid",
    css: "#D9730D",
  },
  {
    id: "solid-yellow",
    label: "Marigold",
    category: "solid",
    css: "#DFAB01",
  },
  {
    id: "solid-green",
    label: "Sage Green",
    category: "solid",
    css: "#0F7B6C",
  },
  {
    id: "solid-blue",
    label: "Notion Blue",
    category: "solid",
    css: "#2383E2",
  },
  {
    id: "solid-purple",
    label: "Royal Plum",
    category: "solid",
    css: "#6940A5",
  },
  {
    id: "solid-pink",
    label: "Berry Pink",
    category: "solid",
    css: "#AD1A72",
  },
];

export function resolveCoverBackground(cover?: string): string | undefined {
  if (!cover) return undefined;
  const preset = NOTION_COVER_PRESETS.find((p) => p.id === cover);
  if (preset) return preset.css;
  return cover;
}
