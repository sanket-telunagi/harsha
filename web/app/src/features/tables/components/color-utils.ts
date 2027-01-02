import type React from "react";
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

export const COLOR_PALETTE: ColorDefinition[] = [
  {
    id: "coral",
    label: "Coral",
    dotColor: "bg-[#E65747]",
    pillClasses: "bg-[#E65747]/15 text-[#9E2A1E] dark:text-[#F48F84] border-[#E65747]/35",
    borderClasses: "border-[#E65747]/35",
    classNames: "bg-[#E65747]/15 text-[#9E2A1E] dark:text-[#F48F84] border-[#E65747]/35",
    solidBg: "#E65747",
    softBg: "#FDECEB",
    softText: "#9E2A1E",
    darkSoftBg: "#3F1D1A",
    darkSoftText: "#F48F84",
  },
  {
    id: "marigold",
    label: "Marigold",
    dotColor: "bg-[#F5C46B]",
    pillClasses: "bg-[#F5C46B]/25 text-[#7A4F07] dark:text-[#F5C46B] border-[#F5C46B]/45",
    borderClasses: "border-[#F5C46B]/45",
    classNames: "bg-[#F5C46B]/25 text-[#7A4F07] dark:text-[#F5C46B] border-[#F5C46B]/45",
    solidBg: "#F5C46B",
    softBg: "#FEF6E6",
    softText: "#7A4F07",
    darkSoftBg: "#3A2D14",
    darkSoftText: "#F5C46B",
  },
  {
    id: "butter",
    label: "Butter",
    dotColor: "bg-[#FAEB95]",
    pillClasses: "bg-[#FAEB95]/35 text-[#6E5B08] dark:text-[#FAEB95] border-[#E5D26B]/50",
    borderClasses: "border-[#E5D26B]/50",
    classNames: "bg-[#FAEB95]/35 text-[#6E5B08] dark:text-[#FAEB95] border-[#E5D26B]/50",
    solidBg: "#FAEB95",
    softBg: "#FEFBE8",
    softText: "#6E5B08",
    darkSoftBg: "#383316",
    darkSoftText: "#FAEB95",
  },
  {
    id: "mint",
    label: "Mint",
    dotColor: "bg-[#90DCCA]",
    pillClasses: "bg-[#90DCCA]/25 text-[#0F5C4D] dark:text-[#90DCCA] border-[#90DCCA]/45",
    borderClasses: "border-[#90DCCA]/45",
    classNames: "bg-[#90DCCA]/25 text-[#0F5C4D] dark:text-[#90DCCA] border-[#90DCCA]/45",
    solidBg: "#90DCCA",
    softBg: "#EAF9F5",
    softText: "#0F5C4D",
    darkSoftBg: "#163831",
    darkSoftText: "#90DCCA",
  },
  {
    id: "blue",
    label: "Blue",
    dotColor: "bg-blue-500",
    pillClasses: "bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30",
    borderClasses: "border-blue-500/30",
    classNames: "bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30",
    solidBg: "#2563eb",
    softBg: "#DDEBF1",
    softText: "#0B6E99",
    darkSoftBg: "#1F3544",
    darkSoftText: "#68B5E8",
  },
  {
    id: "emerald",
    label: "Emerald",
    dotColor: "bg-emerald-500",
    pillClasses: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
    borderClasses: "border-emerald-500/30",
    classNames: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
    solidBg: "#10b981",
    softBg: "#DCF5EC",
    softText: "#0E6F52",
    darkSoftBg: "#17372E",
    darkSoftText: "#5CD3AD",
  },
  {
    id: "purple",
    label: "Purple",
    dotColor: "bg-purple-500",
    pillClasses: "bg-purple-500/15 text-purple-700 dark:text-purple-300 border-purple-500/30",
    borderClasses: "border-purple-500/30",
    classNames: "bg-purple-500/15 text-purple-700 dark:text-purple-300 border-purple-500/30",
    solidBg: "#9333ea",
    softBg: "#EAE4F2",
    softText: "#6940A5",
    darkSoftBg: "#2E2542",
    darkSoftText: "#B794F4",
  },
  {
    id: "amber",
    label: "Amber",
    dotColor: "bg-amber-500",
    pillClasses: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30",
    borderClasses: "border-amber-500/30",
    classNames: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30",
    solidBg: "#f59e0b",
    softBg: "#FEF3C7",
    softText: "#92400E",
    darkSoftBg: "#3D2B14",
    darkSoftText: "#FBBF24",
  },
  {
    id: "rose",
    label: "Rose",
    dotColor: "bg-rose-500",
    pillClasses: "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30",
    borderClasses: "border-rose-500/30",
    classNames: "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30",
    solidBg: "#f43f5e",
    softBg: "#FFE4E6",
    softText: "#BE123C",
    darkSoftBg: "#421B24",
    darkSoftText: "#FDA4AF",
  },
  {
    id: "teal",
    label: "Teal",
    dotColor: "bg-teal-500",
    pillClasses: "bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/30",
    borderClasses: "border-teal-500/30",
    classNames: "bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/30",
    solidBg: "#14b8a6",
    softBg: "#CCFBF1",
    softText: "#0F766E",
    darkSoftBg: "#153636",
    darkSoftText: "#5EEAD4",
  },
  {
    id: "orange",
    label: "Orange",
    dotColor: "bg-orange-500",
    pillClasses: "bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30",
    borderClasses: "border-orange-500/30",
    classNames: "bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30",
    solidBg: "#f97316",
    softBg: "#FAEBDD",
    softText: "#D9730D",
    darkSoftBg: "#432D1B",
    darkSoftText: "#FFA344",
  },
  {
    id: "sky",
    label: "Sky",
    dotColor: "bg-sky-500",
    pillClasses: "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30",
    borderClasses: "border-sky-500/30",
    classNames: "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30",
    solidBg: "#0ea5e9",
    softBg: "#E0F2FE",
    softText: "#0369A1",
    darkSoftBg: "#153345",
    darkSoftText: "#7DD3FC",
  },
  {
    id: "indigo",
    label: "Indigo",
    dotColor: "bg-indigo-500",
    pillClasses: "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30",
    borderClasses: "border-indigo-500/30",
    classNames: "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30",
    solidBg: "#6366f1",
    softBg: "#E0E7FF",
    softText: "#4338CA",
    darkSoftBg: "#21244A",
    darkSoftText: "#A5B4FC",
  },
  {
    id: "violet",
    label: "Violet",
    dotColor: "bg-violet-500",
    pillClasses: "bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/30",
    borderClasses: "border-violet-500/30",
    classNames: "bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/30",
    solidBg: "#8b5cf6",
    softBg: "#EDE9FE",
    softText: "#6D28D9",
    darkSoftBg: "#2B224B",
    darkSoftText: "#C4B5FD",
  },
  {
    id: "fuchsia",
    label: "Fuchsia",
    dotColor: "bg-fuchsia-500",
    pillClasses: "bg-fuchsia-500/15 text-fuchsia-700 dark:text-fuchsia-300 border-fuchsia-500/30",
    borderClasses: "border-fuchsia-500/30",
    classNames: "bg-fuchsia-500/15 text-fuchsia-700 dark:text-fuchsia-300 border-fuchsia-500/30",
    solidBg: "#d946ef",
    softBg: "#FAE8FF",
    softText: "#A21CAF",
    darkSoftBg: "#3D1E47",
    darkSoftText: "#F0ABFC",
  },
  {
    id: "pink",
    label: "Pink",
    dotColor: "bg-pink-500",
    pillClasses: "bg-pink-500/15 text-pink-700 dark:text-pink-300 border-pink-500/30",
    borderClasses: "border-pink-500/30",
    classNames: "bg-pink-500/15 text-pink-700 dark:text-pink-300 border-pink-500/30",
    solidBg: "#ec4899",
    softBg: "#F4DFEB",
    softText: "#AD1A72",
    darkSoftBg: "#422236",
    darkSoftText: "#F472B6",
  },
  {
    id: "red",
    label: "Red",
    dotColor: "bg-red-500",
    pillClasses: "bg-red-500/15 text-red-700 dark:text-red-300 border-red-500/30",
    borderClasses: "border-red-500/30",
    classNames: "bg-red-500/15 text-red-700 dark:text-red-300 border-red-500/30",
    solidBg: "#ef4444",
    softBg: "#FBE4E4",
    softText: "#E03E3E",
    darkSoftBg: "#452222",
    darkSoftText: "#FF7369",
  },
  {
    id: "green",
    label: "Green",
    dotColor: "bg-emerald-500",
    pillClasses: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
    borderClasses: "border-emerald-500/30",
    classNames: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
    solidBg: "#22c55e",
    softBg: "#DDEDEA",
    softText: "#0F7B6C",
    darkSoftBg: "#1F3932",
    darkSoftText: "#4DAB9A",
  },
  {
    id: "cyan",
    label: "Cyan",
    dotColor: "bg-cyan-500",
    pillClasses: "bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/30",
    borderClasses: "border-cyan-500/30",
    classNames: "bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/30",
    solidBg: "#06b6d4",
    softBg: "#CFFAFE",
    softText: "#0E7490",
    darkSoftBg: "#14343D",
    darkSoftText: "#67E8F9",
  },
  {
    id: "lime",
    label: "Lime",
    dotColor: "bg-lime-500",
    pillClasses: "bg-lime-500/15 text-lime-700 dark:text-lime-300 border-lime-500/30",
    borderClasses: "border-lime-500/30",
    classNames: "bg-lime-500/15 text-lime-700 dark:text-lime-300 border-lime-500/30",
    solidBg: "#84cc16",
    softBg: "#ECFCCB",
    softText: "#4D7C0F",
    darkSoftBg: "#253615",
    darkSoftText: "#BEF264",
  },
  {
    id: "yellow",
    label: "Yellow",
    dotColor: "bg-yellow-500",
    pillClasses: "bg-yellow-500/15 text-yellow-700 dark:text-yellow-300 border-yellow-500/30",
    borderClasses: "border-yellow-500/30",
    classNames: "bg-yellow-500/15 text-yellow-700 dark:text-yellow-300 border-yellow-500/30",
    solidBg: "#eab308",
    softBg: "#FBF3DB",
    softText: "#B47D00",
    darkSoftBg: "#3D351A",
    darkSoftText: "#FFDC49",
  },
  {
    id: "brown",
    label: "Brown",
    dotColor: "bg-amber-800",
    pillClasses: "bg-amber-900/15 text-amber-900 dark:text-amber-300 border-amber-800/30",
    borderClasses: "border-amber-800/30",
    classNames: "bg-amber-900/15 text-amber-900 dark:text-amber-300 border-amber-800/30",
    solidBg: "#92400e",
    softBg: "#E9E5E3",
    softText: "#64473A",
    darkSoftBg: "#362C28",
    darkSoftText: "#C4A495",
  },
  {
    id: "slate",
    label: "Slate",
    dotColor: "bg-slate-400",
    pillClasses:
      "bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700",
    borderClasses: "border-slate-300 dark:border-slate-700",
    classNames:
      "bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700",
    solidBg: "#64748b",
    softBg: "#F1F5F9",
    softText: "#475569",
    darkSoftBg: "#252D3B",
    darkSoftText: "#CBD5E1",
  },
  {
    id: "gray",
    label: "Gray",
    dotColor: "bg-slate-400",
    pillClasses:
      "bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700",
    borderClasses: "border-slate-300 dark:border-slate-700",
    classNames:
      "bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700",
    solidBg: "#71717a",
    softBg: "#EBECED",
    softText: "#6B6A67",
    darkSoftBg: "#2F3437",
    darkSoftText: "#A6A8A9",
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
    lightBorder: "#D4D4D8",
    darkBg: "#1E1E22",
    darkFg: "#E4E4E7",
    darkBorder: "rgba(255,255,255,0.16)",
  },
  {
    name: "brown",
    label: "Brown",
    lightBg: "#F5F0EB",
    lightFg: "#5C3D2E",
    lightBorder: "#DDD0C4",
    darkBg: "#2A211C",
    darkFg: "#E6C7B3",
    darkBorder: "rgba(230,199,179,0.28)",
  },
  {
    name: "orange",
    label: "Orange",
    lightBg: "#FFF7ED",
    lightFg: "#9A3412",
    lightBorder: "#FED7AA",
    darkBg: "#2F1D10",
    darkFg: "#FDBA74",
    darkBorder: "rgba(253,186,116,0.32)",
  },
  {
    name: "yellow",
    label: "Yellow",
    lightBg: "#FEFCE8",
    lightFg: "#854D0E",
    lightBorder: "#FDE047",
    darkBg: "#2B250E",
    darkFg: "#FDE68A",
    darkBorder: "rgba(253,230,138,0.32)",
  },
  {
    name: "green",
    label: "Green",
    lightBg: "#ECFDF5",
    lightFg: "#065F46",
    lightBorder: "#A7F3D0",
    darkBg: "#0D2920",
    darkFg: "#86EFAC",
    darkBorder: "rgba(134,239,172,0.30)",
  },
  {
    name: "blue",
    label: "Blue",
    lightBg: "#EFF6FF",
    lightFg: "#1E40AF",
    lightBorder: "#BFDBFE",
    darkBg: "#12243A",
    darkFg: "#93C5FD",
    darkBorder: "rgba(147,197,253,0.32)",
  },
  {
    name: "purple",
    label: "Purple",
    lightBg: "#F5F3FF",
    lightFg: "#5B21B6",
    lightBorder: "#DDD6FE",
    darkBg: "#241B3B",
    darkFg: "#C4B5FD",
    darkBorder: "rgba(196,181,253,0.32)",
  },
  {
    name: "pink",
    label: "Pink",
    lightBg: "#FDF2F8",
    lightFg: "#9D174D",
    lightBorder: "#FBCFE8",
    darkBg: "#33182A",
    darkFg: "#F9A8D4",
    darkBorder: "rgba(249,168,212,0.32)",
  },
  {
    name: "red",
    label: "Red",
    lightBg: "#FEF2F2",
    lightFg: "#991B1B",
    lightBorder: "#FECACA",
    darkBg: "#331618",
    darkFg: "#FCA5A5",
    darkBorder: "rgba(252,165,165,0.32)",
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

export function getNotionPillStyles(
  colorSpec?: string,
  isDark = false,
): React.CSSProperties | undefined {
  if (!colorSpec) return undefined;

  const notionMatch = NOTION_COLORS.find((c) => c.name.toLowerCase() === colorSpec.toLowerCase());
  if (notionMatch) {
    return {
      backgroundColor: isDark ? notionMatch.darkBg : notionMatch.lightBg,
      color: isDark ? notionMatch.darkFg : notionMatch.lightFg,
      border: `1px solid ${isDark ? notionMatch.darkBorder : notionMatch.lightBorder}`,
    };
  }

  const paletteMatch = COLOR_PALETTE.find((c) => c.id.toLowerCase() === colorSpec.toLowerCase());
  if (paletteMatch) {
    return {
      backgroundColor: isDark ? paletteMatch.darkSoftBg : paletteMatch.softBg,
      color: isDark ? paletteMatch.darkSoftText : paletteMatch.softText,
      border: `1px solid ${
        isDark
          ? "rgba(255,255,255,0.16)"
          : `color-mix(in srgb, ${paletteMatch.solidBg} 30%, transparent)`
      }`,
    };
  }

  const rgb = parseHexColor(colorSpec);
  if (rgb) {
    const hex = colorSpec.startsWith("#") ? colorSpec : `#${colorSpec}`;
    const fg = getContrastTextColor(hex);
    return {
      backgroundColor: hex,
      color: fg,
      border: "1px solid rgba(0,0,0,0.08)",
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
