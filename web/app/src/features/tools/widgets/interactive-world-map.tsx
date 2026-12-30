import { Compass, Globe, Info, MapPin, Moon, Sun } from "lucide-react";
import React, { useMemo, useState } from "react";
import {
  COMMON_TIMEZONES,
  type ConvertedTimeResult,
  convertTime,
  ZONE_METADATA,
} from "../../time-converter/engine/timezone-engine";

export interface InteractiveWorldMapProps {
  currentDate: Date;
  sourceZone: string;
  targetZones: string[];
  focusedZone?: string | null;
  onSelectZone?: (zone: string) => void;
  onToggleTargetZone?: (zone: string) => void;
  is24Hour?: boolean;
  className?: string;
}

// Convert geographic [lat, lon] to SVG canvas coordinates in viewBox "0 0 800 400"
export function geoToSvgCoords(lat: number, lon: number): { x: number; y: number } {
  // Equirectangular projection
  // lon in [-180, 180] -> x in [0, 800]
  // lat in [-90, 90]   -> y in [400, 0]
  const x = ((lon + 180) / 360) * 800;
  const y = ((90 - lat) / 180) * 400;
  return { x: Math.max(0, Math.min(800, x)), y: Math.max(0, Math.min(400, y)) };
}

// Simplified continent vector paths for SVG canvas (800x400 equirectangular projection)
const CONTINENT_PATHS = [
  // North America & Greenland
  "M 110,60 L 155,50 L 220,55 L 240,90 L 205,110 L 215,140 L 190,175 L 180,210 L 165,225 L 155,200 L 130,170 L 80,140 L 85,95 Z",
  // Greenland
  "M 260,35 L 310,30 L 330,60 L 290,85 L 265,65 Z",
  // South America
  "M 195,230 L 245,240 L 285,270 L 275,320 L 240,370 L 220,380 L 205,330 L 195,270 Z",
  // Europe
  "M 370,80 L 415,70 L 450,85 L 440,130 L 410,140 L 380,150 L 360,130 L 375,100 Z",
  // British Isles
  "M 355,90 L 368,90 L 365,115 L 350,110 Z",
  // Africa
  "M 370,160 L 435,160 L 470,210 L 445,290 L 420,330 L 380,310 L 350,230 L 355,180 Z",
  // Madagascar
  "M 475,280 L 488,290 L 480,320 L 470,305 Z",
  // Asia
  "M 455,75 L 540,65 L 640,70 L 730,90 L 710,140 L 660,175 L 610,195 L 550,190 L 490,165 L 460,120 Z",
  // Indian Subcontinent
  "M 530,170 L 575,185 L 560,240 L 530,225 L 515,190 Z",
  // Japan
  "M 710,115 L 725,125 L 715,150 L 700,135 Z",
  // Southeast Asia & Indonesia
  "M 590,210 L 640,215 L 675,250 L 630,270 L 595,245 Z",
  // Australia
  "M 670,280 L 750,270 L 760,330 L 720,360 L 675,340 L 655,300 Z",
  // New Zealand
  "M 770,340 L 785,350 L 775,380 L 760,365 Z",
];

export function InteractiveWorldMap({
  currentDate,
  sourceZone,
  targetZones,
  focusedZone,
  onSelectZone,
  onToggleTargetZone,
  is24Hour = false,
  className = "",
}: InteractiveWorldMapProps) {
  const [hoveredZone, setHoveredZone] = useState<string | null>(null);

  // Compute Sun's approximate subsolar longitude for Day/Night visualization
  const utcHours = currentDate.getUTCHours() + currentDate.getUTCMinutes() / 60;
  // Subsolar point moves 15° per hour; at 12:00 UTC Sun is at lon 0
  const sunLon = (12 - utcHours) * 15;
  const sunX = ((sunLon + 180) / 360) * 800;

  // Active markers to display
  const allActiveZones = useMemo(() => {
    const set = new Set([sourceZone, ...targetZones]);
    if (focusedZone) set.add(focusedZone);
    return Array.from(set);
  }, [sourceZone, targetZones, focusedZone]);

  // Marker items with computed coordinates and live time conversions
  const markerItems = useMemo(() => {
    return allActiveZones.map((zone) => {
      const meta = ZONE_METADATA[zone];
      const lat = meta?.lat ?? 0;
      const lon = meta?.lon ?? 0;
      const coords = geoToSvgCoords(lat, lon);
      const conversion = convertTime(currentDate, sourceZone, zone, is24Hour);
      const isSource = zone === sourceZone;
      const isTarget = targetZones.includes(zone);
      const isFocused = zone === focusedZone || zone === hoveredZone;

      return {
        zone,
        meta,
        coords,
        conversion,
        isSource,
        isTarget,
        isFocused,
      };
    });
  }, [allActiveZones, currentDate, sourceZone, targetZones, focusedZone, hoveredZone, is24Hour]);

  const activeFocusItem = useMemo(() => {
    const target = hoveredZone || focusedZone;
    if (!target) return markerItems.find((m) => m.isSource) || markerItems[0];
    return markerItems.find((m) => m.zone === target) || markerItems[0];
  }, [hoveredZone, focusedZone, markerItems]);

  return (
    <div
      data-testid="interactive-world-map"
      className={`relative flex flex-col rounded-xl overflow-hidden border border-border/80 bg-linear-to-b from-card/90 via-card/70 to-background shadow-xs select-none ${className}`}
    >
      {/* Top Map Status Bar */}
      <div className="flex items-center justify-between px-14 py-8 border-b border-border/50 bg-muted/20 text-xs">
        <div className="flex items-center gap-6">
          <Globe className="size-13 text-primary" />
          <span className="font-semibold text-[11px] text-foreground tracking-wide">
            GLOBAL TIME MAP
          </span>
          <span className="text-[11px] font-mono px-6 py-0.5 rounded-full bg-primary/10 text-primary border border-primary/20">
            {markerItems.length} active {markerItems.length === 1 ? "zone" : "zones"}
          </span>
        </div>

        {activeFocusItem && (
          <div className="flex items-center gap-6 text-[11px] font-mono">
            <span className="text-muted-foreground truncate max-w-120 sm:max-w-180">
              {activeFocusItem.conversion.city}:
            </span>
            <span className="font-bold text-foreground">
              {activeFocusItem.conversion.formattedTime}
            </span>
            <span
              className={`text-[11px] px-4 py-0.5 rounded font-semibold ${
                activeFocusItem.isSource
                  ? "bg-amber-500/10 text-amber-500"
                  : "bg-primary/10 text-primary"
              }`}
            >
              {activeFocusItem.conversion.offsetString}
            </span>
          </div>
        )}
      </div>

      {/* Main SVG Interactive Map Canvas */}
      <div className="relative w-full aspect-2/1 bg-[#0b0f17] overflow-hidden group">
        <svg
          viewBox="0 0 800 400"
          className="w-full h-full cursor-crosshair"
          preserveAspectRatio="xMidYMid meet"
        >
          {/* Subtle Background Graticule Grid */}
          <defs>
            <pattern id="gridPattern" width="66.66" height="66.66" patternUnits="userSpaceOnUse">
              <path
                d="M 66.66 0 L 0 0 0 66.66"
                fill="none"
                stroke="rgba(255,255,255,0.035)"
                strokeWidth="0.75"
              />
            </pattern>

            {/* Sun Day/Night Terminator Radial Shadow */}
            <radialGradient id="sunGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="rgba(255, 215, 0, 0.12)" />
              <stop offset="70%" stopColor="rgba(255, 215, 0, 0.02)" />
              <stop offset="100%" stopColor="transparent" />
            </radialGradient>
          </defs>

          {/* Grid overlay */}
          <rect width="800" height="400" fill="url(#gridPattern)" />

          {/* Equator & Prime Meridian reference lines */}
          <line
            x1="0"
            y1="200"
            x2="800"
            y2="200"
            stroke="rgba(255,255,255,0.08)"
            strokeWidth="0.75"
            strokeDasharray="4 4"
          />
          <line
            x1="400"
            y1="0"
            x2="400"
            y2="400"
            stroke="rgba(255,255,255,0.08)"
            strokeWidth="0.75"
            strokeDasharray="4 4"
          />

          {/* Daylight Region Illumination Halo around Subsolar X */}
          <circle cx={sunX} cy="200" r="210" fill="url(#sunGlow)" />
          {sunX < 210 && <circle cx={sunX + 800} cy="200" r="210" fill="url(#sunGlow)" />}
          {sunX > 590 && <circle cx={sunX - 800} cy="200" r="210" fill="url(#sunGlow)" />}

          {/* Continent Landmass Shapes */}
          <g className="fill-slate-700/40 stroke-slate-500/30" strokeWidth="1">
            {CONTINENT_PATHS.map((pathD, idx) => (
              <path
                key={`continent_${idx}`}
                d={pathD}
                className="transition-colors duration-300 hover:fill-slate-700/60"
              />
            ))}
          </g>

          {/* Connecting Arc Lines from Source to Target Zones */}
          {markerItems
            .filter((m) => !m.isSource)
            .map((targetItem) => {
              const srcItem = markerItems.find((m) => m.isSource);
              if (!srcItem) return null;
              const midX = (srcItem.coords.x + targetItem.coords.x) / 2;
              const midY = Math.min(srcItem.coords.y, targetItem.coords.y) - 30;

              return (
                <path
                  key={`arc_${targetItem.zone}`}
                  d={`M ${srcItem.coords.x} ${srcItem.coords.y} Q ${midX} ${midY} ${targetItem.coords.x} ${targetItem.coords.y}`}
                  fill="none"
                  stroke={
                    targetItem.isFocused ? "rgba(59, 130, 246, 0.7)" : "rgba(59, 130, 246, 0.25)"
                  }
                  strokeWidth={targetItem.isFocused ? "2" : "1.25"}
                  strokeDasharray="3 3"
                  className="transition-[color,background-color,border-color,opacity,transform] duration-300"
                />
              );
            })}

          {/* Interactive City Marker Pins */}
          {markerItems.map((item) => {
            const { x, y } = item.coords;
            const isSrc = item.isSource;
            const isFoc = item.isFocused;

            return (
              <g
                key={`pin_${item.zone}`}
                transform={`translate(${x}, ${y})`}
                onClick={() => {
                  onSelectZone?.(item.zone);
                  if (!isSrc && onToggleTargetZone) {
                    onToggleTargetZone(item.zone);
                  }
                }}
                onMouseEnter={() => setHoveredZone(item.zone)}
                onMouseLeave={() => setHoveredZone(null)}
                className="cursor-pointer transition-transform duration-200"
                style={{ transformOrigin: `${x}px ${y}px` }}
              >
                {/* Radiating Beacon Ring */}
                <circle
                  r={isFoc ? "14" : isSrc ? "10" : "8"}
                  className={`animate-ping opacity-75 ${
                    isSrc ? "fill-amber-400" : isFoc ? "fill-cyan-400" : "fill-blue-400"
                  }`}
                />

                {/* Outer Glow Circle */}
                <circle
                  r={isFoc ? "8" : isSrc ? "6" : "5"}
                  className={`${
                    isSrc
                      ? "fill-amber-500 stroke-amber-200"
                      : isFoc
                        ? "fill-cyan-400 stroke-white"
                        : "fill-blue-500 stroke-blue-200"
                  }`}
                  strokeWidth="1.5"
                />

                {/* Center Core Dot */}
                <circle r="2" fill="white" />

                {/* Pin Tooltip Tag on Map */}
                <g
                  transform={`translate(0, ${y < 60 ? 16 : -14})`}
                  className={`pointer-events-none transition-opacity duration-200 ${
                    isFoc || isSrc ? "opacity-100" : "opacity-80 group-hover:opacity-100"
                  }`}
                >
                  <rect
                    x="-38"
                    y="-10"
                    width="76"
                    height="18"
                    rx="4"
                    className={`${
                      isSrc
                        ? "fill-amber-950/90 stroke-amber-500/60"
                        : isFoc
                          ? "fill-slate-900/95 stroke-cyan-400/80"
                          : "fill-slate-900/80 stroke-border/60"
                    }`}
                    strokeWidth="1"
                  />
                  <text
                    x="0"
                    y="3"
                    textAnchor="middle"
                    className="font-mono text-[11px] font-semibold fill-white"
                  >
                    {item.conversion.city.split(" ")[0]} {item.conversion.formattedTime}
                  </text>
                </g>
              </g>
            );
          })}
        </svg>

        {/* Legend Overlay at Map Bottom */}
        <div className="absolute bottom-6 left-10 flex items-center gap-12 bg-black/70 backdrop-blur-md px-10 py-4 rounded-md border border-white/10 text-[11px] text-white/80">
          <div className="flex items-center gap-4">
            <span className="size-6 rounded-full bg-amber-400" />
            <span>Source</span>
          </div>
          <div className="flex items-center gap-4">
            <span className="size-6 rounded-full bg-blue-400" />
            <span>Target Zone</span>
          </div>
          <div className="flex items-center gap-4 text-white/50">
            <span>Click pin to toggle</span>
          </div>
        </div>
      </div>
    </div>
  );
}
