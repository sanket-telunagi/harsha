import { Check, Code2, RotateCcw, Sliders, Sparkles, Type } from "lucide-react";
import { useState } from "react";
import {
  DEFAULT_FONT_SETTINGS,
  FONT_SIZES,
  MONO_FONTS,
  SANS_FONTS,
  useFontSettings,
} from "../lib/font-settings";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { Switch } from "./ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";

export function FontSettingsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { settings, updateSettings, resetSettings, activeMonoFont, activeSansFont } =
    useFontSettings();
  const [activeTab, setActiveTab] = useState<"settings" | "preview">("settings");
  const [previewSnippet, setPreviewSnippet] = useState<"sql" | "json" | "typescript">("sql");

  const isDefault =
    settings.monoFontId === DEFAULT_FONT_SETTINGS.monoFontId &&
    settings.sansFontId === DEFAULT_FONT_SETTINGS.sansFontId &&
    settings.editorFontSize === DEFAULT_FONT_SETTINGS.editorFontSize &&
    settings.ligatures === DEFAULT_FONT_SETTINGS.ligatures;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        widthClass="max-w-640"
        className="bg-canvas border-line text-primary p-20 sm:p-24 shadow-2xl"
      >
        <DialogHeader>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-10">
              <div className="flex size-36 shrink-0 items-center justify-center rounded-control bg-subtle border border-line text-primary">
                <Type className="size-18" />
              </div>
              <div>
                <DialogTitle className="text-label-strong font-semibold text-primary">
                  Typography & Code Appearance
                </DialogTitle>
                <DialogDescription className="text-caption text-secondary mt-2">
                  Customize monospace fonts, UI typography, editor sizing, and programming
                  ligatures.
                </DialogDescription>
              </div>
            </div>
          </div>
        </DialogHeader>

        <div className="my-16 space-y-16">
          <Tabs
            value={activeTab}
            onValueChange={(val) => setActiveTab(val as "settings" | "preview")}
          >
            <TabsList className="w-full grid grid-cols-2 bg-subtle/80 p-3 rounded-control border border-line/60">
              <TabsTrigger
                value="settings"
                className="flex items-center justify-center gap-6 text-[12px] font-medium"
              >
                <Sliders className="size-13" />
                <span>Font & Sizing</span>
              </TabsTrigger>
              <TabsTrigger
                value="preview"
                className="flex items-center justify-center gap-6 text-[12px] font-medium"
              >
                <Code2 className="size-13" />
                <span>Live Code Preview</span>
              </TabsTrigger>
            </TabsList>

            {/* Tab 1: Settings */}
            <TabsContent value="settings" className="space-y-14 mt-14">
              {/* Monospace Font Selector */}
              <div className="space-y-6">
                <div className="flex items-center justify-between">
                  <label className="text-label font-medium text-primary">Monospace Font</label>
                  <span className="text-[11px] text-secondary">
                    Applied to SQL editors, code blocks, and data tables
                  </span>
                </div>
                <Select
                  value={settings.monoFontId}
                  onValueChange={(val) => updateSettings({ monoFontId: val })}
                >
                  <SelectTrigger className="w-full bg-field border-line text-primary h-40 px-12">
                    <SelectValue placeholder="Select monospace font" />
                  </SelectTrigger>
                  <SelectContent className="bg-field border-line text-primary max-h-280">
                    {MONO_FONTS.map((font) => (
                      <SelectItem key={font.id} value={font.id} className="cursor-pointer py-6">
                        <div className="flex w-full items-center justify-between gap-12">
                          <div className="flex flex-col py-0.5 text-left">
                            <span
                              className="font-medium text-[13px]"
                              style={{ fontFamily: font.family }}
                            >
                              {font.name}
                            </span>
                            <span className="text-[11px] text-secondary line-clamp-1">
                              {font.description}
                            </span>
                          </div>
                          <div className="flex items-center gap-6 shrink-0">
                            {font.badge && (
                              <Badge variant="outline" className="text-[11px] font-normal">
                                {font.badge}
                              </Badge>
                            )}
                            {font.id === DEFAULT_FONT_SETTINGS.monoFontId && (
                              <Badge variant="good" className="text-[11px] font-normal">
                                Default
                              </Badge>
                            )}
                          </div>
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* UI Font Selector */}
              <div className="space-y-6">
                <div className="flex items-center justify-between">
                  <label className="text-label font-medium text-primary">UI Interface Font</label>
                  <span className="text-[11px] text-secondary">
                    Applied to navigation, dialogs, headers, and inspector
                  </span>
                </div>
                <Select
                  value={settings.sansFontId}
                  onValueChange={(val) => updateSettings({ sansFontId: val })}
                >
                  <SelectTrigger className="w-full bg-field border-line text-primary h-40 px-12">
                    <SelectValue placeholder="Select UI font" />
                  </SelectTrigger>
                  <SelectContent className="bg-field border-line text-primary max-h-280">
                    {SANS_FONTS.map((font) => (
                      <SelectItem key={font.id} value={font.id} className="cursor-pointer py-6">
                        <div className="flex w-full items-center justify-between gap-12">
                          <div className="flex flex-col py-0.5 text-left">
                            <span
                              className="font-medium text-[13px]"
                              style={{ fontFamily: font.family }}
                            >
                              {font.name}
                            </span>
                            <span className="text-[11px] text-secondary line-clamp-1">
                              {font.description}
                            </span>
                          </div>
                          <div className="flex items-center gap-6 shrink-0">
                            {font.badge && (
                              <Badge variant="outline" className="text-[11px] font-normal">
                                {font.badge}
                              </Badge>
                            )}
                            {font.id === DEFAULT_FONT_SETTINGS.sansFontId && (
                              <Badge variant="good" className="text-[11px] font-normal">
                                Default
                              </Badge>
                            )}
                          </div>
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Editor Font Size & Ligatures (Grid) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-12 pt-2">
                {/* Editor Font Size */}
                <div className="rounded-control border border-line bg-subtle/30 p-12 space-y-8">
                  <div className="flex items-center justify-between">
                    <label className="text-label font-medium text-primary">Editor Font Size</label>
                    <span className="font-mono text-label font-semibold text-primary">
                      {settings.editorFontSize}px
                    </span>
                  </div>
                  <div className="grid grid-cols-6 gap-4 bg-field border border-line/70 rounded-control p-3">
                    {FONT_SIZES.map((size) => {
                      const isSelected = settings.editorFontSize === size;
                      return (
                        <button
                          key={size}
                          type="button"
                          onClick={() => updateSettings({ editorFontSize: size })}
                          className={`py-6 text-[12px] font-medium rounded-control transition-colors cursor-pointer ${
                            isSelected
                              ? "bg-action text-on-action font-semibold shadow-xs"
                              : "text-secondary hover:bg-subtle hover:text-primary"
                          }`}
                        >
                          {size}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Programming Ligatures Toggle */}
                <div className="rounded-control border border-line bg-subtle/30 p-12 flex flex-col justify-between space-y-8">
                  <div className="flex items-start justify-between gap-8">
                    <div>
                      <div className="text-label font-medium text-primary">
                        Programming Ligatures
                      </div>
                      <p className="text-[11px] text-secondary mt-2 leading-relaxed">
                        Combine multi-character symbols like{" "}
                        <code className="font-mono text-primary font-semibold">!=</code>,{" "}
                        <code className="font-mono text-primary font-semibold">&gt;=</code>,{" "}
                        <code className="font-mono text-primary font-semibold">=&gt;</code>
                      </p>
                    </div>
                    <Switch
                      checked={settings.ligatures}
                      onCheckedChange={(val) => updateSettings({ ligatures: val })}
                      aria-label="Toggle programming ligatures"
                      className="shrink-0 mt-2"
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-mono text-secondary pt-4 border-t border-line/40">
                    <span>Preview Ligature:</span>
                    <span
                      className="font-semibold text-primary"
                      style={{
                        fontFamily: activeMonoFont.family,
                        fontVariantLigatures: settings.ligatures ? "normal" : "none",
                      }}
                    >
                      != &lt;= &gt;= === =&gt;
                    </span>
                  </div>
                </div>
              </div>
            </TabsContent>

            {/* Tab 2: Live Code Preview */}
            <TabsContent value="preview" className="mt-14 space-y-12">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-6">
                  {(["sql", "json", "typescript"] as const).map((lang) => (
                    <button
                      key={lang}
                      type="button"
                      onClick={() => setPreviewSnippet(lang)}
                      className={`px-10 py-4 text-[11px] font-medium rounded-control transition-colors cursor-pointer uppercase ${
                        previewSnippet === lang
                          ? "bg-subtle text-primary border border-line font-semibold"
                          : "text-secondary hover:text-primary"
                      }`}
                    >
                      {lang}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-6">
                  <Badge variant="outline" className="font-mono text-[11px]">
                    {activeMonoFont.name}
                  </Badge>
                  <Badge variant="outline" className="font-mono text-[11px]">
                    {settings.editorFontSize}px
                  </Badge>
                  {settings.ligatures && (
                    <Badge variant="purple" className="text-[11px]">
                      Ligatures
                    </Badge>
                  )}
                </div>
              </div>

              <div
                className="rounded-control border border-line bg-subtle/50 p-16 leading-relaxed transition-[color,background-color,border-color,opacity,transform] overflow-x-auto"
                style={{
                  fontFamily: activeMonoFont.family,
                  fontSize: `${settings.editorFontSize}px`,
                  fontVariantLigatures: settings.ligatures ? "normal" : "none",
                }}
              >
                {previewSnippet === "sql" && (
                  <div className="space-y-2">
                    <div className="text-secondary/70">// SQL Query Execution Preview</div>
                    <div>
                      <span className="text-blue-500 font-semibold">SELECT</span> users.id,
                      users.email,
                    </div>
                    <div className="pl-16">
                      <span className="text-purple-500 font-semibold">COUNT</span>(orders.id){" "}
                      <span className="text-blue-500 font-semibold">AS</span> total_orders,
                    </div>
                    <div className="pl-16">
                      <span className="text-purple-500 font-semibold">SUM</span>(orders.amount){" "}
                      <span className="text-blue-500 font-semibold">AS</span> gross_revenue
                    </div>
                    <div>
                      <span className="text-blue-500 font-semibold">FROM</span> production.users
                    </div>
                    <div>
                      <span className="text-blue-500 font-semibold">LEFT JOIN</span>{" "}
                      production.orders <span className="text-blue-500 font-semibold">ON</span>{" "}
                      orders.user_id = users.id
                    </div>
                    <div>
                      <span className="text-blue-500 font-semibold">WHERE</span> users.status !={" "}
                      <span className="text-emerald-500">&apos;archived&apos;</span>{" "}
                      <span className="text-blue-500 font-semibold">AND</span> orders.amount &gt;={" "}
                      <span className="text-amber-500">50.00</span>
                    </div>
                    <div>
                      <span className="text-blue-500 font-semibold">ORDER BY</span> gross_revenue{" "}
                      <span className="text-blue-500 font-semibold">DESC</span>{" "}
                      <span className="text-blue-500 font-semibold">LIMIT</span>{" "}
                      <span className="text-amber-500">25</span>;
                    </div>
                  </div>
                )}

                {previewSnippet === "json" && (
                  <div className="space-y-2">
                    <div className="text-secondary/70">// Structured Payload Preview</div>
                    <div>&#123;</div>
                    <div className="pl-16">
                      <span className="text-indigo-400">&quot;status&quot;</span>:{" "}
                      <span className="text-amber-500">200</span>,
                    </div>
                    <div className="pl-16">
                      <span className="text-indigo-400">&quot;engine&quot;</span>:{" "}
                      <span className="text-emerald-500">&quot;DuckDB WASM Client&quot;</span>,
                    </div>
                    <div className="pl-16">
                      <span className="text-indigo-400">&quot;cached&quot;</span>:{" "}
                      <span className="text-amber-500">true</span>,
                    </div>
                    <div className="pl-16">
                      <span className="text-indigo-400">&quot;operators&quot;</span>:{" "}
                      <span className="text-emerald-500">&quot;!= &lt;= &gt;= ===&quot;</span>,
                    </div>
                    <div className="pl-16">
                      <span className="text-indigo-400">&quot;executionTimeMs&quot;</span>:{" "}
                      <span className="text-amber-500">1.42</span>
                    </div>
                    <div>&#125;</div>
                  </div>
                )}

                {previewSnippet === "typescript" && (
                  <div className="space-y-2">
                    <div className="text-secondary/70">// TypeScript Interface & Functions</div>
                    <div>
                      <span className="text-blue-500 font-semibold">interface</span>{" "}
                      <span className="text-amber-500 font-semibold">DatabaseRecord</span>&#60;
                      <span className="text-purple-400">T</span>&#62; &#123;
                    </div>
                    <div className="pl-16">
                      id: <span className="text-blue-400">string</span>;
                    </div>
                    <div className="pl-16">
                      values: <span className="text-blue-400">Record</span>&#60;
                      <span className="text-blue-400">string</span>,{" "}
                      <span className="text-purple-400">T</span>&#62;;
                    </div>
                    <div className="pl-16">
                      filterFn: (row: <span className="text-purple-400">T</span>) =&gt;{" "}
                      <span className="text-blue-400">boolean</span>;
                    </div>
                    <div>&#125;</div>
                  </div>
                )}
              </div>
            </TabsContent>
          </Tabs>
        </div>

        {/* Footer actions */}
        <DialogFooter className="flex flex-row items-center justify-between gap-10">
          <Button
            variant="ghost"
            size="sm"
            onClick={resetSettings}
            disabled={isDefault}
            className="flex items-center gap-6 text-secondary hover:text-primary transition-colors disabled:opacity-40"
          >
            <RotateCcw className="size-13" />
            <span>Reset to Defaults</span>
          </Button>

          <div className="flex items-center gap-10">
            <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              variant="default"
              size="sm"
              onClick={() => onOpenChange(false)}
              className="px-18 font-semibold"
            >
              Done
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function FontSettingsButton({
  className = "",
  variant = "default",
}: {
  className?: string;
  variant?: "default" | "flush";
}) {
  const [open, setOpen] = useState(false);
  const { activeMonoFont, settings } = useFontSettings();

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={
          variant === "flush"
            ? `inline-flex h-full shrink-0 items-center gap-5 whitespace-nowrap px-10 text-caption font-medium text-secondary transition-colors hover:bg-canvas/70 hover:text-primary cursor-pointer ${className}`
            : `inline-flex items-center gap-6 whitespace-nowrap px-10 py-4 text-label font-medium rounded-control border border-line/70 bg-field text-secondary hover:text-primary hover:bg-subtle hover:border-line transition-[color,background-color,border-color,opacity,transform] active:scale-98 cursor-pointer ${className}`
        }
        title={`Font Settings (Current: ${activeMonoFont?.name ?? "JetBrains Mono"} • ${settings.editorFontSize}px)`}
        aria-label="Font Settings"
      >
        <Type
          className={
            variant === "flush"
              ? "size-12 shrink-0 text-secondary"
              : "size-13 shrink-0 text-primary"
          }
        />
        <span className="hidden sm:inline whitespace-nowrap font-mono text-[11px] font-medium text-primary">
          {activeMonoFont?.name ?? "JetBrains Mono"}
        </span>
        <span className="hidden md:inline whitespace-nowrap font-mono text-[11px] text-secondary">
          {settings.editorFontSize}px
        </span>
      </button>
      <FontSettingsDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
