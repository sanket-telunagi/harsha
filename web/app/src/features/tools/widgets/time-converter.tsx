import {
  ArrowLeftRight,
  Calendar as CalendarIcon,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  Copy,
  Globe,
  MapPin,
  Moon,
  Plus,
  RotateCcw,
  Sparkles,
  Sun,
  Trash2,
  X,
} from "lucide-react";
import type React from "react";
import { useEffect, useMemo, useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { toast } from "@/components/ui/sonner";
import {
  COMMON_TIMEZONES,
  type ConvertedTimeResult,
  convertTime,
  formatForClipboard,
  ZONE_METADATA,
} from "../../time-converter/engine/timezone-engine";
import type { WidgetInstanceNode } from "../ast";
import { useToolStateStoreOptional } from "../engine/state/tool-state-context";
import { InteractiveWorldMap } from "./interactive-world-map";
import { WidgetDensityToggle, type WidgetViewDensity } from "./widget-density-toggle";

export interface TimeConverterWidgetProps {
  node?: WidgetInstanceNode;
  id?: string;
  density?: WidgetViewDensity;
  onDensityChange?: (d: WidgetViewDensity) => void;
  config?: {
    defaultSourceZone?: string;
    defaultTargetZone?: string;
    defaultTargetZones?: string[];
    default24Hour?: boolean;
    showWorldMap?: boolean;
    [key: string]: unknown;
  };
  inputs?: {
    sourceZone?: string;
    targetZone?: string;
    targetZones?: string[];
    baseIsoTime?: string;
    is24Hour?: boolean;
    [key: string]: unknown;
  };
  emitOutput?: (portName: string, value: any) => void;
}

const PRESET_CLUSTERS = [
  {
    name: "Global Hubs",
    zones: ["America/New_York", "Europe/London", "Asia/Kolkata", "Asia/Tokyo"],
  },
  {
    name: "Americas",
    zones: [
      "America/Los_Angeles",
      "America/Denver",
      "America/Chicago",
      "America/New_York",
      "America/Sao_Paulo",
    ],
  },
  {
    name: "EMEA",
    zones: ["Europe/London", "Europe/Paris", "Europe/Berlin", "Europe/Zurich", "Asia/Dubai"],
  },
  {
    name: "APAC",
    zones: [
      "Asia/Singapore",
      "Asia/Hong_Kong",
      "Asia/Tokyo",
      "Australia/Sydney",
      "Pacific/Auckland",
    ],
  },
];

export function TimeConverterWidget(props: TimeConverterWidgetProps) {
  const store = useToolStateStoreOptional();

  const node = props.node;
  const widgetId = node?.id ?? props.id ?? "time_converter";
  const config = (node?.config ?? props.config ?? {}) as NonNullable<
    TimeConverterWidgetProps["config"]
  >;
  const inputs = (node?.config ?? props.inputs ?? {}) as NonNullable<
    TimeConverterWidgetProps["inputs"]
  >;
  const emitOutput = props.emitOutput;

  const [internalDensity, setInternalDensity] = useState<WidgetViewDensity>(
    props.density ?? "large",
  );
  const activeDensity = props.density ?? internalDensity;

  const handleDensityChange = (d: WidgetViewDensity) => {
    setInternalDensity(d);
    props.onDensityChange?.(d);
  };

  // Source timezone
  const [sourceZone, setSourceZone] = useState<string>(() => {
    return (
      inputs.sourceZone ||
      config.defaultSourceZone ||
      Intl.DateTimeFormat().resolvedOptions().timeZone ||
      "UTC"
    );
  });

  // Multiple target timezones
  const [targetZones, setTargetZones] = useState<string[]>(() => {
    if (inputs.targetZones && inputs.targetZones.length > 0) return inputs.targetZones;
    if (config.defaultTargetZones && config.defaultTargetZones.length > 0)
      return config.defaultTargetZones;
    const single = inputs.targetZone || config.defaultTargetZone || "Asia/Kolkata";
    return Array.from(new Set([single, "America/New_York", "Europe/London", "Asia/Tokyo"]));
  });

  // 12h vs 24h toggle
  const [is24Hour, setIs24Hour] = useState<boolean>(() => {
    return inputs.is24Hour ?? config.default24Hour ?? false;
  });

  // Base instant Date
  const [currentDate, setCurrentDate] = useState<Date>(() => {
    if (inputs.baseIsoTime) {
      const parsed = new Date(inputs.baseIsoTime);
      if (!isNaN(parsed.getTime())) return parsed;
    }
    return new Date();
  });

  // Focused city for map interaction
  const [focusedZone, setFocusedZone] = useState<string | null>(null);
  const [copiedFormat, setCopiedFormat] = useState<{ zone: string; format: string } | null>(null);

  // Sync inputs dynamically
  useEffect(() => {
    if (inputs.sourceZone) setSourceZone(inputs.sourceZone);
  }, [inputs.sourceZone]);

  useEffect(() => {
    if (inputs.targetZone) {
      setTargetZones((prev) =>
        prev.includes(inputs.targetZone!) ? prev : [inputs.targetZone!, ...prev],
      );
    }
  }, [inputs.targetZone]);

  useEffect(() => {
    if (inputs.targetZones && inputs.targetZones.length > 0) {
      setTargetZones(inputs.targetZones);
    }
  }, [inputs.targetZones]);

  useEffect(() => {
    if (inputs.is24Hour !== undefined) setIs24Hour(inputs.is24Hour);
  }, [inputs.is24Hour]);

  useEffect(() => {
    if (inputs.baseIsoTime) {
      const parsed = new Date(inputs.baseIsoTime);
      if (!isNaN(parsed.getTime())) setCurrentDate(parsed);
    }
  }, [inputs.baseIsoTime]);

  // Conversions for all selected target zones simultaneously
  const multiConversions: ConvertedTimeResult[] = useMemo(() => {
    return targetZones.map((zone) => convertTime(currentDate, sourceZone, zone, is24Hour));
  }, [targetZones, currentDate, sourceZone, is24Hour]);

  // Primary conversion for reactive store bindings & backward compatibility
  const primaryConversion: ConvertedTimeResult = useMemo(() => {
    return multiConversions[0] || convertTime(currentDate, sourceZone, sourceZone, is24Hour);
  }, [multiConversions, currentDate, sourceZone, is24Hour]);

  const sourceConversion: ConvertedTimeResult = useMemo(() => {
    return convertTime(currentDate, sourceZone, sourceZone, is24Hour);
  }, [currentDate, sourceZone, is24Hour]);

  // Emit reactive output ports
  useEffect(() => {
    if (emitOutput) {
      emitOutput("onConverted", primaryConversion);
      emitOutput("targetTime", primaryConversion.formattedTime);
      emitOutput("offsetString", primaryConversion.offsetString);
      emitOutput("epochSeconds", primaryConversion.epochSeconds);
      emitOutput("allConversions", multiConversions);
    }
    if (store) {
      store.setLocalOutput(widgetId, "targetTime", primaryConversion.formattedTime);
      store.setLocalOutput(widgetId, "epochSeconds", primaryConversion.epochSeconds);
    }
  }, [primaryConversion, multiConversions, emitOutput, store, widgetId]);

  // Actions
  const handleToggleTargetZone = (zone: string) => {
    setTargetZones((prev) => {
      if (prev.includes(zone)) {
        if (prev.length <= 1) return prev; // keep at least 1
        return prev.filter((z) => z !== zone);
      }
      return [...prev, zone];
    });
  };

  const handleRemoveZone = (zone: string) => {
    setTargetZones((prev) => (prev.length > 1 ? prev.filter((z) => z !== zone) : prev));
  };

  const handleApplyPreset = (zones: string[]) => {
    setTargetZones(zones);
  };

  const handleResetNow = () => {
    setCurrentDate(new Date());
  };

  const handleAdjustMinutes = (mins: number) => {
    setCurrentDate((prev) => new Date(prev.getTime() + mins * 60 * 1000));
  };

  const handleCopy = async (
    result: ConvertedTimeResult,
    format: "iso" | "epoch_sec" | "rfc" | "discord" | "human",
  ) => {
    const text = formatForClipboard(result, format);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedFormat({ zone: result.timezone, format });
      toast.success(`Copied ${format.toUpperCase()} (${result.city}): ${text}`);
      setTimeout(() => setCopiedFormat(null), 2000);
    } catch {
      toast.error("Failed to copy time to clipboard");
    }
  };

  // Date formatted string for display
  const dateDisplayStr = useMemo(() => {
    return new Intl.DateTimeFormat("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(currentDate);
  }, [currentDate]);

  // ----------------------------------------------------
  // DENSITY: SMALL (Glance Tile ~140-160px)
  // ----------------------------------------------------
  if (activeDensity === "small") {
    const diffH = primaryConversion.relativeDiffHours ?? 0;
    return (
      <div
        data-testid={`widget-${widgetId}-small`}
        className="flex flex-col justify-between p-14 rounded-xl border border-border/70 bg-card text-card-foreground shadow-xs min-h-[148px]"
      >
        <div className="flex items-center justify-between gap-8">
          <div className="flex items-center gap-6">
            <div className="size-24 rounded-lg bg-primary/10 text-primary flex items-center justify-center">
              <Clock className="size-13" />
            </div>
            <div>
              <h4 className="font-semibold text-xs text-foreground leading-none">Time Converter</h4>
              <p className="text-[10px] text-muted-foreground font-mono mt-2">
                {sourceConversion.city} → {primaryConversion.city}
              </p>
            </div>
          </div>
          <WidgetDensityToggle density={activeDensity} onChange={handleDensityChange} />
        </div>

        <div className="grid grid-cols-2 gap-8 py-8 my-4 border-y border-border/50 text-center font-mono">
          <div className="p-4 rounded bg-muted/20">
            <div className="text-[10px] text-muted-foreground truncate">
              {sourceConversion.city}
            </div>
            <div className="text-xs font-bold text-foreground mt-2">
              {sourceConversion.formattedTime}
            </div>
          </div>
          <div className="p-4 rounded bg-primary/5 border border-primary/20">
            <div className="text-[10px] text-primary truncate">{primaryConversion.city}</div>
            <div className="text-xs font-bold text-primary mt-2">
              {primaryConversion.formattedTime}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-8">
          <span className="text-[10px] font-mono text-muted-foreground">
            {diffH >= 0 ? `+${diffH}h` : `${diffH}h`} diff
          </span>
          <button
            type="button"
            onClick={() => void handleCopy(primaryConversion, "iso")}
            className="h-26 px-10 rounded-md bg-primary text-primary-foreground text-[11px] font-semibold flex items-center gap-4 hover:opacity-90 transition cursor-pointer"
          >
            <Copy className="size-11" />
            Copy Time
          </button>
        </div>
      </div>
    );
  }

  // ----------------------------------------------------
  // DENSITY: EXPANDED (Full Timezone Control Studio)
  // ----------------------------------------------------
  if (activeDensity === "expanded") {
    return (
      <div
        data-testid={`widget-${widgetId}-expanded`}
        className="flex flex-col border border-border/80 rounded-2xl bg-card text-card-foreground shadow-lg overflow-hidden w-full"
      >
        {/* Top Studio Bar */}
        <div className="flex flex-wrap items-center justify-between gap-12 px-20 py-14 border-b border-border/60 bg-muted/30">
          <div className="flex items-center gap-10">
            <div className="size-34 rounded-xl bg-primary/10 text-primary flex items-center justify-center border border-primary/20">
              <Globe className="size-18" />
            </div>
            <div>
              <div className="flex items-center gap-8">
                <h3 className="font-bold text-sm text-foreground">
                  Global Timezone Conversion Studio
                </h3>
                <span className="px-6 py-0.5 rounded-full text-[10px] font-mono bg-primary/10 text-primary border border-primary/20">
                  {targetZones.length} World Hubs Active
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                High-precision solar terminator simulation, multi-city conversion, and epoch sync
              </p>
            </div>
          </div>

          <div className="flex items-center gap-8">
            <WidgetDensityToggle density={activeDensity} onChange={handleDensityChange} />
            <div className="inline-flex rounded-lg border border-border bg-muted/40 p-1.5 text-xs">
              <button
                type="button"
                onClick={() => setIs24Hour(false)}
                className={`px-8 py-2 rounded font-medium transition cursor-pointer ${
                  !is24Hour ? "bg-background text-foreground shadow-2xs" : "text-muted-foreground"
                }`}
              >
                12H
              </button>
              <button
                type="button"
                onClick={() => setIs24Hour(true)}
                className={`px-8 py-2 rounded font-medium transition cursor-pointer ${
                  is24Hour ? "bg-background text-foreground shadow-2xs" : "text-muted-foreground"
                }`}
              >
                24H
              </button>
            </div>
            <button
              type="button"
              onClick={handleResetNow}
              className="h-32 px-12 rounded-lg border border-input text-xs font-semibold flex items-center gap-6 hover:bg-muted transition cursor-pointer"
            >
              <RotateCcw className="size-13" />
              Reset Now
            </button>
          </div>
        </div>

        {/* Studio Presets Rail */}
        <div className="flex flex-wrap items-center justify-between gap-10 px-20 py-10 border-b border-border/50 bg-muted/10 text-xs">
          <div className="flex items-center gap-8">
            <span className="text-muted-foreground font-semibold">Cluster Presets:</span>
            {PRESET_CLUSTERS.map((cluster) => (
              <button
                key={cluster.name}
                type="button"
                onClick={() => handleApplyPreset(cluster.zones)}
                className="px-10 py-4 rounded-md bg-muted/60 hover:bg-muted font-medium text-foreground transition cursor-pointer"
              >
                {cluster.name}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-8 font-mono text-[11px] text-muted-foreground">
            <CalendarIcon className="size-13" />
            <span>{dateDisplayStr}</span>
          </div>
        </div>

        {/* Interactive World Map */}
        <div className="p-16 border-b border-border/60 bg-muted/5">
          <InteractiveWorldMap
            currentDate={currentDate}
            sourceZone={sourceZone}
            targetZones={targetZones}
            focusedZone={focusedZone}
            onSelectZone={(z) => setFocusedZone(z)}
            onToggleTargetZone={handleToggleTargetZone}
            is24Hour={is24Hour}
          />
        </div>

        {/* 24-Hour Time Scrubber */}
        <div className="px-20 py-12 border-b border-border/50 bg-muted/15 flex flex-col gap-6">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-muted-foreground flex items-center gap-6">
              <Clock className="size-13 text-primary" />
              Interactive 24-Hour Scrubbing Timeline
            </span>
            <span className="font-mono text-primary font-bold">
              Base Time: {sourceConversion.formattedTime} ({sourceZone})
            </span>
          </div>
          <div className="flex items-center gap-12">
            <span className="font-mono text-[10px] text-muted-foreground">00:00</span>
            <input
              type="range"
              min="0"
              max="1439"
              value={currentDate.getHours() * 60 + currentDate.getMinutes()}
              onChange={(e) => {
                const totalMins = Number(e.target.value);
                const h = Math.floor(totalMins / 60);
                const m = totalMins % 60;
                const next = new Date(currentDate);
                next.setHours(h, m, 0, 0);
                setCurrentDate(next);
              }}
              className="flex-1 accent-primary cursor-pointer"
            />
            <span className="font-mono text-[10px] text-muted-foreground">23:59</span>
          </div>
        </div>

        {/* Multi-Zone Conversion Studio Grid */}
        <div className="p-20 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-14">
          {multiConversions.map((conv) => {
            const isDay = conv.hour >= 6 && conv.hour < 18;
            const isWork = conv.hour >= 9 && conv.hour < 18;
            return (
              <div
                key={conv.timezone}
                className={`p-14 rounded-xl border transition flex flex-col justify-between gap-12 ${
                  conv.timezone === sourceZone
                    ? "bg-primary/5 border-primary/40 shadow-xs"
                    : "bg-card border-border/70 hover:border-primary/30"
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-6 mb-8">
                    <div className="flex items-center gap-6">
                      <div className="size-20 rounded-md bg-muted flex items-center justify-center">
                        {isDay ? (
                          <Sun className="size-11 text-amber-500" />
                        ) : (
                          <Moon className="size-11 text-indigo-400" />
                        )}
                      </div>
                      <span className="font-bold text-xs text-foreground">{conv.city}</span>
                    </div>
                    <span className="font-mono text-[10px] text-muted-foreground px-4 py-0.5 rounded bg-muted">
                      {conv.offsetString}
                    </span>
                  </div>

                  <div className="font-mono text-lg font-bold text-foreground">
                    {conv.formattedTime}
                  </div>
                  <div className="text-[11px] text-muted-foreground mt-2">{conv.formattedDate}</div>
                </div>

                <div className="flex items-center justify-between gap-6 pt-8 border-t border-border/40 text-[10px]">
                  <span className="text-muted-foreground font-mono">
                    {isWork ? "💼 Working" : "🌙 Off-hours"}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopy(conv, "iso")}
                    className="px-6 py-2 rounded bg-muted hover:bg-muted/80 text-foreground transition font-medium flex items-center gap-4 cursor-pointer"
                  >
                    <Copy className="size-10" />
                    Copy ISO
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // ----------------------------------------------------
  // DENSITY: LARGE (Standard Working Card 480px)
  // ----------------------------------------------------
  return (
    <div
      data-testid="time-converter-widget"
      className="w-full max-w-[480px] mx-auto flex flex-col bg-card/90 backdrop-blur-md border border-border/80 rounded-2xl shadow-sm overflow-hidden select-none"
    >
      {/* ==================================================================== */}
      {/* SECTION 1 (ABOVE): INTERACTIVE WORLD MAP VIEW                        */}
      {/* ==================================================================== */}
      <div className="relative border-b border-border/80 bg-muted/10 p-12">
        <InteractiveWorldMap
          currentDate={currentDate}
          sourceZone={sourceZone}
          targetZones={targetZones}
          focusedZone={focusedZone}
          onSelectZone={(z) => setFocusedZone(z)}
          onToggleTargetZone={handleToggleTargetZone}
          is24Hour={is24Hour}
        />
      </div>

      {/* ==================================================================== */}
      {/* SECTION 2 (BELOW): MULTI-TIMEZONE CONVERTER WORKBENCH                */}
      {/* ==================================================================== */}
      <div className="flex flex-col p-16 gap-16">
        {/* Header Bar: Title, 12h/24h toggle, Now reset, Density Toggle */}
        <div className="flex items-center justify-between gap-8 pb-12 border-b border-border/50">
          <div className="flex items-center gap-8">
            <div className="size-28 rounded-lg bg-primary/10 text-primary flex items-center justify-center">
              <Clock className="size-15" />
            </div>
            <div>
              <h3 className="font-semibold text-sm leading-tight text-foreground flex items-center gap-6">
                Timezone Converter
                <span className="text-[10px] font-mono px-5 py-0.5 rounded bg-muted text-muted-foreground">
                  {targetZones.length} hubs
                </span>
              </h3>
            </div>
          </div>

          <div className="flex items-center gap-6">
            <WidgetDensityToggle density={activeDensity} onChange={handleDensityChange} />
            <div className="inline-flex rounded-lg border border-border bg-muted/40 p-1.5 text-xs">
              <button
                type="button"
                data-testid="toggle-12h"
                onClick={() => setIs24Hour(false)}
                className={`px-7 py-1.5 rounded font-medium transition cursor-pointer ${
                  !is24Hour ? "bg-background text-foreground shadow-2xs" : "text-muted-foreground"
                }`}
              >
                12H
              </button>
              <button
                type="button"
                data-testid="toggle-24h"
                onClick={() => setIs24Hour(true)}
                className={`px-7 py-1.5 rounded font-medium transition cursor-pointer ${
                  is24Hour ? "bg-background text-foreground shadow-2xs" : "text-muted-foreground"
                }`}
              >
                24H
              </button>
            </div>

            <button
              type="button"
              data-testid="btn-reset-now"
              onClick={handleResetNow}
              title="Reset to current time"
              className="flex items-center gap-4 px-8 py-4 text-xs font-medium rounded-lg border border-border bg-background hover:bg-accent text-foreground transition cursor-pointer"
            >
              <RotateCcw className="size-12" />
              Now
            </button>
          </div>
        </div>

        {/* Date Selector & Fine Granular Steppers */}
        <div className="flex flex-col gap-8 bg-muted/20 p-12 rounded-xl border border-border/60">
          <div className="flex items-center justify-between gap-8">
            <div className="flex items-center gap-6">
              <CalendarIcon className="size-14 text-muted-foreground" />
              <span className="font-medium text-xs text-foreground">{dateDisplayStr}</span>
            </div>

            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => handleAdjustMinutes(-1440)}
                title="Previous Day"
                className="px-6 py-3 text-[11px] font-mono rounded border border-border bg-background hover:bg-muted text-foreground transition cursor-pointer"
              >
                -1d
              </button>
              <button
                type="button"
                onClick={() => handleAdjustMinutes(-60)}
                title="-1 Hour"
                className="px-6 py-3 text-[11px] font-mono rounded border border-border bg-background hover:bg-muted text-foreground transition cursor-pointer"
              >
                -1h
              </button>
              <button
                type="button"
                onClick={() => handleAdjustMinutes(60)}
                title="+1 Hour"
                className="px-6 py-3 text-[11px] font-mono rounded border border-border bg-background hover:bg-muted text-foreground transition cursor-pointer"
              >
                +1h
              </button>
              <button
                type="button"
                onClick={() => handleAdjustMinutes(1440)}
                title="Next Day"
                className="px-6 py-3 text-[11px] font-mono rounded border border-border bg-background hover:bg-muted text-foreground transition cursor-pointer"
              >
                +1d
              </button>
            </div>
          </div>
        </div>

        {/* Source Timezone Selector */}
        <div className="flex flex-col gap-6">
          <label className="text-xs font-medium text-muted-foreground flex items-center justify-between">
            <span>From Timezone (Base)</span>
            <span className="font-mono text-[10px] text-primary">{sourceZone}</span>
          </label>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <button
                  type="button"
                  data-testid="source-zone-select"
                  className="w-full h-36 px-12 rounded-lg border border-input bg-background/70 font-mono text-xs flex items-center justify-between hover:bg-muted/40 transition cursor-pointer"
                >
                  <span className="font-semibold text-foreground">
                    {ZONE_METADATA[sourceZone]?.city || sourceZone} ({sourceZone})
                  </span>
                  <ChevronDown className="size-14 text-muted-foreground" />
                </button>
              }
            />
            <DropdownMenuContent
              align="start"
              className="w-80 max-h-72 overflow-y-auto bg-card border border-border shadow-xl"
            >
              <DropdownMenuGroup>
                <DropdownMenuLabel>Select Source Timezone</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuRadioGroup value={sourceZone} onValueChange={setSourceZone}>
                  {COMMON_TIMEZONES.map((tz) => (
                    <DropdownMenuRadioItem key={tz.value} value={tz.value} closeOnClick>
                      <div className="flex items-center justify-between w-full">
                        <span className="font-medium text-xs">{tz.city}</span>
                        <span className="font-mono text-[10px] text-muted-foreground ml-8">
                          {tz.value}
                        </span>
                      </div>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {/* Cluster Presets Quick Bar */}
        <div className="flex flex-col gap-6 pt-4 border-t border-border/40">
          <span className="text-[11px] font-medium text-muted-foreground">Quick Hub Presets:</span>
          <div className="flex flex-wrap items-center gap-6">
            {PRESET_CLUSTERS.map((cluster) => (
              <button
                key={cluster.name}
                type="button"
                data-testid={`preset-${cluster.name.toLowerCase().replace(/\s+/g, "-")}`}
                onClick={() => handleApplyPreset(cluster.zones)}
                className="px-8 py-3 rounded-md text-[11px] font-medium bg-muted/60 hover:bg-muted text-foreground transition border border-border/50 cursor-pointer"
              >
                {cluster.name}
              </button>
            ))}
          </div>
        </div>

        {/* Target Timezones Converted List */}
        <div className="flex flex-col gap-10 pt-8 border-t border-border/50">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-foreground">
              To Target Timezone (Converted Hubs)
            </span>
            <span className="text-[11px] font-mono text-muted-foreground">
              {targetZones.length} locations active
            </span>
          </div>

          {multiConversions.map((conv, idx) => {
            const isFirst = idx === 0;
            const isDay = conv.hour >= 6 && conv.hour < 18;
            const isWork = conv.hour >= 9 && conv.hour < 18;
            const diffH = conv.relativeDiffHours ?? 0;
            return (
              <div
                key={conv.timezone}
                data-testid={`target-card-${conv.timezone}`}
                className={`flex flex-col gap-8 p-12 rounded-xl border transition ${
                  isFirst
                    ? "bg-primary/5 border-primary/30 shadow-2xs"
                    : "bg-muted/20 border-border/60 hover:border-border"
                }`}
              >
                <div className="flex items-center justify-between gap-8">
                  <div className="flex items-center gap-8 min-w-0">
                    <div
                      className={`size-24 rounded-lg flex items-center justify-center shrink-0 ${
                        isDay
                          ? "bg-amber-500/10 text-amber-500"
                          : "bg-indigo-500/10 text-indigo-400"
                      }`}
                    >
                      {isDay ? <Sun className="size-13" /> : <Moon className="size-13" />}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-6">
                        <span className="font-semibold text-xs text-foreground truncate">
                          {conv.city}
                        </span>
                        <span className="font-mono text-[9px] px-4 py-0.5 rounded bg-muted text-muted-foreground shrink-0">
                          {conv.offsetString}
                        </span>
                      </div>
                      <div className="flex items-center gap-6 text-[10px] text-muted-foreground font-mono mt-2">
                        <span>{conv.formattedDate}</span>
                        <span
                          className={`px-4 py-0.5 rounded text-[9px] font-semibold ${
                            conv.dayDifference === 0
                              ? "bg-muted text-muted-foreground"
                              : conv.dayDifference > 0
                                ? "bg-emerald-500/10 text-emerald-600"
                                : "bg-amber-500/10 text-amber-600"
                          }`}
                        >
                          {conv.dayDifference === 0
                            ? "Today"
                            : conv.dayDifference > 0
                              ? "+1 day"
                              : "-1 day"}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-6 shrink-0">
                    <div className="text-right">
                      <div
                        data-testid={isFirst ? "target-time-value" : undefined}
                        className="font-mono font-bold text-sm text-foreground"
                      >
                        {conv.formattedTime}
                      </div>
                      <span className="text-[10px] font-mono text-muted-foreground">
                        {diffH >= 0 ? `+${diffH}h` : `${diffH}h`}
                      </span>
                    </div>

                    {targetZones.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveZone(conv.timezone)}
                        title="Remove Hub"
                        className="size-24 rounded-md hover:bg-muted text-muted-foreground hover:text-destructive flex items-center justify-center transition cursor-pointer"
                      >
                        <Trash2 className="size-12" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Formatted Copy Actions */}
                <div className="flex items-center justify-between gap-6 pt-6 border-t border-border/40 text-[10px]">
                  <span className="text-muted-foreground font-mono truncate">
                    {isWork ? "💼 Work hours" : "🌙 Sleep / Off-hours"}
                  </span>

                  <div className="flex items-center gap-4 shrink-0">
                    <button
                      type="button"
                      data-testid={isFirst ? "btn-copy-iso" : undefined}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleCopy(conv, "iso");
                      }}
                      className="px-6 py-2 rounded bg-background border border-border hover:bg-muted font-mono flex items-center gap-3 transition cursor-pointer"
                    >
                      {copiedFormat?.zone === conv.timezone && copiedFormat.format === "iso" ? (
                        <Check className="size-10 text-emerald-500" />
                      ) : (
                        <Copy className="size-10 text-muted-foreground" />
                      )}
                      ISO
                    </button>
                    <button
                      type="button"
                      data-testid={isFirst ? "btn-copy-epoch" : undefined}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleCopy(conv, "epoch_sec");
                      }}
                      className="px-6 py-2 rounded bg-background border border-border hover:bg-muted font-mono flex items-center gap-3 transition cursor-pointer"
                    >
                      {copiedFormat?.zone === conv.timezone &&
                      copiedFormat.format === "epoch_sec" ? (
                        <Check className="size-10 text-emerald-500" />
                      ) : null}
                      Epoch
                    </button>
                    <button
                      type="button"
                      data-testid={isFirst ? "btn-copy-human" : undefined}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleCopy(conv, "human");
                      }}
                      className="px-6 py-2 rounded bg-background border border-border hover:bg-muted flex items-center gap-3 transition cursor-pointer"
                    >
                      {copiedFormat?.zone === conv.timezone && copiedFormat.format === "human" ? (
                        <Check className="size-10 text-emerald-500" />
                      ) : null}
                      Full Text
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export default TimeConverterWidget;
