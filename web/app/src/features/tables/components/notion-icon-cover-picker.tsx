import { ImageIcon, Palette, Shuffle, Smile, Trash2 } from "lucide-react";
import { useState } from "react";
import {
  UiSdkPopover,
  UiSdkPopoverContent,
  UiSdkPopoverTrigger,
} from "@/components/ui-sdk/popover";
import {
  UiSdkTabs,
  UiSdkTabsIndicator,
  UiSdkTabsList,
  UiSdkTabsPanel,
  UiSdkTabsTab,
} from "@/components/ui-sdk/tabs";
import { NOTION_COVER_PRESETS } from "./color-utils";

const ICON_CATEGORIES: { label: string; icons: string[] }[] = [
  {
    label: "Workspace & Docs",
    icons: [
      "📄",
      "📋",
      "📊",
      "📈",
      "📉",
      "🗂️",
      "📁",
      "📌",
      "📎",
      "📝",
      "✏️",
      "🔖",
      "🏷️",
      "📚",
      "🗒️",
      "🗓️",
    ],
  },
  {
    label: "Engineering & Tech",
    icons: [
      "⚡",
      "🚀",
      "🛠️",
      "⚙️",
      "💻",
      "🖥️",
      "🔌",
      "🔋",
      "🧪",
      "🧬",
      "🔬",
      "📡",
      "🛰️",
      "🔒",
      "🔑",
      "🛡️",
    ],
  },
  {
    label: "Status & Signals",
    icons: [
      "✅",
      "🟢",
      "🔵",
      "🟣",
      "🟡",
      "🟠",
      "🔴",
      "⭐",
      "🌟",
      "🔥",
      "💎",
      "🎯",
      "🏆",
      "🚨",
      "💡",
      "✨",
    ],
  },
  {
    label: "Objects & Team",
    icons: [
      "👤",
      "👥",
      "🏢",
      "🌐",
      "🧭",
      "📦",
      "📬",
      "💬",
      "📣",
      "🎨",
      "🧩",
      "🎲",
      "🪄",
      "⏳",
      "⏱️",
      "💳",
    ],
  },
];

const ALL_ICONS = ICON_CATEGORIES.flatMap((c) => c.icons);

export function NotionIconPicker({
  icon,
  onSelect,
  disabled = false,
  trigger,
}: {
  icon?: string;
  onSelect: (icon: string | undefined) => void;
  disabled?: boolean;
  trigger: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");

  const handleRandom = () => {
    const next = ALL_ICONS[Math.floor(Math.random() * ALL_ICONS.length)] ?? "📄";
    onSelect(next);
    setOpen(false);
  };

  return (
    <UiSdkPopover open={open} onOpenChange={setOpen}>
      <UiSdkPopoverTrigger
        disabled={disabled}
        className="outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        {trigger}
      </UiSdkPopoverTrigger>
      <UiSdkPopoverContent
        align="start"
        className="w-[320px] p-10 bg-popover border-border"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-6 pb-8 border-b border-line/60">
          <div className="flex items-center gap-6 text-caption font-semibold text-primary">
            <Smile className="size-13 text-secondary" />
            <span>Icons</span>
          </div>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={handleRandom}
              className="inline-flex items-center gap-4 rounded-md px-6 py-3 text-eyebrow font-medium text-secondary hover:bg-subtle hover:text-primary cursor-pointer"
            >
              <Shuffle className="size-11" />
              <span>Random</span>
            </button>
            {icon && (
              <button
                type="button"
                onClick={() => {
                  onSelect(undefined);
                  setOpen(false);
                }}
                className="inline-flex items-center gap-3 rounded-md px-6 py-3 text-eyebrow font-medium text-secondary hover:bg-destructive/10 hover:text-destructive cursor-pointer"
              >
                <Trash2 className="size-11" />
                <span>Remove</span>
              </button>
            )}
          </div>
        </div>

        <input
          type="text"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter category..."
          className="mt-8 h-28 w-full rounded-md border border-line bg-subtle/40 px-8 text-caption text-primary placeholder:text-placeholder outline-none focus:border-line-focus"
        />

        <div className="mt-8 max-h-[240px] overflow-y-auto flex flex-col gap-10 pr-2">
          {ICON_CATEGORIES.filter(
            (c) => !filter.trim() || c.label.toLowerCase().includes(filter.toLowerCase()),
          ).map((cat) => (
            <div key={cat.label}>
              <div className="mb-4 text-caption font-medium text-secondary">
                {cat.label}
              </div>
              <div className="grid grid-cols-8 gap-2">
                {cat.icons.map((ic) => (
                  <button
                    key={ic}
                    type="button"
                    onClick={() => {
                      onSelect(ic);
                      setOpen(false);
                    }}
                    className={`flex size-32 items-center justify-center rounded-md text-[18px] transition-colors hover:bg-subtle cursor-pointer ${
                      icon === ic ? "bg-subtle ring-1 ring-line-focus" : ""
                    }`}
                  >
                    {ic}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </UiSdkPopoverContent>
    </UiSdkPopover>
  );
}

export function NotionCoverPicker({
  cover,
  onSelect,
  disabled = false,
  trigger,
}: {
  cover?: string;
  onSelect: (cover: string | undefined) => void;
  disabled?: boolean;
  trigger: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [customColor, setCustomColor] = useState(cover?.startsWith("#") ? cover : "#6366f1");
  const [tab, setTab] = useState<"gradient" | "pastel" | "solid" | "custom">("gradient");

  return (
    <UiSdkPopover open={open} onOpenChange={setOpen}>
      <UiSdkPopoverTrigger
        disabled={disabled}
        className="outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        {trigger}
      </UiSdkPopoverTrigger>
      <UiSdkPopoverContent
        align="end"
        className="w-[340px] p-10 bg-popover border-border"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-8 border-b border-line/60">
          <div className="flex items-center gap-6 text-caption font-semibold text-primary">
            <ImageIcon className="size-13 text-secondary" />
            <span>Cover Gallery</span>
          </div>
          {cover && (
            <button
              type="button"
              onClick={() => {
                onSelect(undefined);
                setOpen(false);
              }}
              className="inline-flex items-center gap-3 rounded-md px-6 py-3 text-eyebrow font-medium text-secondary hover:bg-destructive/10 hover:text-destructive cursor-pointer"
            >
              <Trash2 className="size-11" />
              <span>Remove</span>
            </button>
          )}
        </div>

        <UiSdkTabs
          value={tab}
          onValueChange={(v) => setTab(v as typeof tab)}
          className="mt-8 flex flex-col gap-8"
        >
          <UiSdkTabsList className="relative flex items-center gap-2 rounded-lg bg-subtle/70 p-2">
            {(
              [
                { id: "gradient", label: "Gradients" },
                { id: "pastel", label: "Pastels" },
                { id: "solid", label: "Colors" },
                { id: "custom", label: "Custom" },
              ] as const
            ).map((t) => (
              <UiSdkTabsTab
                key={t.id}
                value={t.id}
                className="relative z-10 flex-1 rounded-md px-6 py-4 text-caption font-medium text-secondary transition-colors duration-150 hover:text-primary data-[active]:text-primary cursor-pointer"
              >
                {t.label}
              </UiSdkTabsTab>
            ))}
            <UiSdkTabsIndicator className="pointer-events-none absolute top-[var(--active-tab-top)] left-[var(--active-tab-left)] z-0 h-[var(--active-tab-height)] w-[var(--active-tab-width)] rounded-md border border-line/70 bg-field shadow-xs transition-[left,width,top,height] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] data-[activation-direction=none]:transition-none motion-reduce:transition-none" />
          </UiSdkTabsList>

          <UiSdkTabsPanel value="gradient" className="grid grid-cols-3 gap-6 pt-2">
            {NOTION_COVER_PRESETS.filter((p) => p.category === "gradient").map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  onSelect(preset.id);
                  setOpen(false);
                }}
                className={`group relative h-44 overflow-hidden rounded-md border transition-[color,background-color,border-color,opacity,transform] cursor-pointer ${
                  cover === preset.id
                    ? "ring-2 ring-line-focus border-transparent"
                    : "border-line/60 hover:scale-[1.03]"
                }`}
                style={{ background: preset.css }}
                title={preset.label}
              >
                <span className="absolute inset-x-0 bottom-0 bg-black/45 px-4 py-2 text-[11px] font-medium text-white truncate">
                  {preset.label}
                </span>
              </button>
            ))}
          </UiSdkTabsPanel>

          <UiSdkTabsPanel value="pastel" className="grid grid-cols-3 gap-6 pt-2">
            {NOTION_COVER_PRESETS.filter((p) => p.category === "pastel").map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  onSelect(preset.id);
                  setOpen(false);
                }}
                className={`group relative h-44 overflow-hidden rounded-md border transition-[color,background-color,border-color,opacity,transform] cursor-pointer ${
                  cover === preset.id
                    ? "ring-2 ring-line-focus border-transparent"
                    : "border-line/60 hover:scale-[1.03]"
                }`}
                style={{ background: preset.css }}
                title={preset.label}
              >
                <span className="absolute inset-x-0 bottom-0 bg-black/40 px-4 py-2 text-[11px] font-medium text-white truncate">
                  {preset.label}
                </span>
              </button>
            ))}
          </UiSdkTabsPanel>

          <UiSdkTabsPanel value="solid" className="grid grid-cols-4 gap-6 pt-2">
            {NOTION_COVER_PRESETS.filter((p) => p.category === "solid").map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  onSelect(preset.id);
                  setOpen(false);
                }}
                className={`h-36 rounded-md border transition-[color,background-color,border-color,opacity,transform] cursor-pointer ${
                  cover === preset.id
                    ? "ring-2 ring-line-focus border-transparent"
                    : "border-line/60 hover:scale-[1.04]"
                }`}
                style={{ background: preset.css }}
                title={preset.label}
              />
            ))}
          </UiSdkTabsPanel>

          <UiSdkTabsPanel value="custom" className="flex flex-col gap-8 pt-4">
            <div className="flex items-center gap-8">
              <Palette className="size-14 text-secondary shrink-0" />
              <input
                type="color"
                value={customColor.startsWith("#") ? customColor : "#6366f1"}
                onChange={(e) => setCustomColor(e.target.value)}
                className="size-32 rounded-md border border-line bg-transparent cursor-pointer"
              />
              <input
                type="text"
                value={customColor}
                onChange={(e) => setCustomColor(e.target.value)}
                placeholder="#6366f1 or linear-gradient(...)"
                className="h-30 flex-1 rounded-md border border-line bg-canvas px-8 font-mono text-caption text-primary outline-none focus:border-line-focus"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                if (customColor.trim()) {
                  onSelect(customColor.trim());
                  setOpen(false);
                }
              }}
              className="h-30 w-full rounded-md bg-action text-on-action text-caption font-medium hover:bg-action-hover cursor-pointer"
            >
              Apply Custom Cover
            </button>
          </UiSdkTabsPanel>
        </UiSdkTabs>
      </UiSdkPopoverContent>
    </UiSdkPopover>
  );
}
