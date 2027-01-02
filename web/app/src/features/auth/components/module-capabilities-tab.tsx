import {
  Ban,
  BookOpen,
  Blocks,
  Clock,
  Code2,
  Database,
  FileCode2,
  Gauge,
  Hash,
  Layers,
  Loader2,
  Mail,
  Network,
  RotateCcw,
  Route,
  Save,
  Search,
  Send,
  Shield,
  Sparkles,
  TableProperties,
  Users,
  Wrench,
} from "lucide-react";
import { type ComponentType, useCallback, useEffect, useMemo, useState } from "react";
import { FormMessage, InlineCode, Notice } from "ui";
import { get, put } from "@/api/client";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import type {
  CapabilitiesResponse,
  CapabilityItem,
  CapabilityMode,
  CapabilityRiskTier,
  UpdateCapabilitiesRequest,
} from "../api";
import { apiErrorState } from "../form";

interface ModuleGroup {
  id: string;
  title: string;
  description: string;
  keys: string[];
}

const MODULE_GROUPS: ModuleGroup[] = [
  {
    id: "databases",
    title: "Databases & Data",
    description: "SQLite workbooks, external DB connections, tables, datasets, and notebooks.",
    keys: ["workbook", "connections", "tables", "datasets", "sequences", "notebooks"],
  },
  {
    id: "automation",
    title: "API, Load & Automation",
    description: "HTTP studio, k6 load tests, scheduled jobs, custom tools, plugins, IDE, and email.",
    keys: ["api_client", "loadtest", "scheduler", "tools", "plugins", "ide", "email_templates"],
  },
  {
    id: "network",
    title: "Network & AI",
    description: "SSH tunnels, Kubernetes feature flags, and the AI assistant dock.",
    keys: ["tunnels", "k8s_flags", "ai"],
  },
];

const MODULE_ICONS: Record<string, ComponentType<{ className?: string }>> = {
  workbook: BookOpen,
  connections: Database,
  tables: TableProperties,
  datasets: Layers,
  sequences: Hash,
  notebooks: FileCode2,
  api_client: Send,
  loadtest: Gauge,
  scheduler: Clock,
  tools: Wrench,
  plugins: Blocks,
  ide: Code2,
  email_templates: Mail,
  tunnels: Route,
  k8s_flags: Network,
  ai: Sparkles,
};

const RISK_META: Record<CapabilityRiskTier, { label: string; variant: BadgeProps["variant"] }> = {
  low: { label: "Low risk", variant: "sage" },
  medium: { label: "Medium risk", variant: "cyan" },
  high: { label: "High risk", variant: "amber" },
};

type FilterKey = "all" | "high" | "admin" | "disabled";

const MODE_OPTIONS: {
  value: CapabilityMode;
  label: string;
  icon: ComponentType<{ className?: string }>;
  activeClass: string;
}[] = [
  {
    value: "all",
    label: "All Users",
    icon: Users,
    activeClass: "border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
  },
  {
    value: "admin",
    label: "Admins Only",
    icon: Shield,
    activeClass: "border-amber-500/40 bg-amber-500/12 text-amber-700 dark:text-amber-300",
  },
  {
    value: "disabled",
    label: "Disabled",
    icon: Ban,
    activeClass: "border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300",
  },
];

export function ModuleCapabilitiesTab() {
  const [items, setItems] = useState<CapabilityItem[]>([]);
  const [savedModes, setSavedModes] = useState<Record<string, CapabilityMode>>({});
  const [draftModes, setDraftModes] = useState<Record<string, CapabilityMode>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FilterKey>("all");

  const applyResponse = useCallback((res: CapabilitiesResponse) => {
    const nextModes: Record<string, CapabilityMode> = {};
    for (const item of res.capabilities) {
      nextModes[item.key] = item.mode;
    }
    setItems(res.capabilities);
    setSavedModes(nextModes);
    setDraftModes(nextModes);
  }, []);

  const loadCapabilities = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await get<CapabilitiesResponse>("/api/admin/capabilities");
      applyResponse(res);
    } catch (err: unknown) {
      const state = apiErrorState(err);
      setError(state.formMessage ?? "Failed to load module access settings.");
    } finally {
      setLoading(false);
    }
  }, [applyResponse]);

  useEffect(() => {
    void loadCapabilities();
  }, [loadCapabilities]);

  const dirtyPatch = useMemo(() => {
    const patch: Record<string, CapabilityMode> = {};
    for (const item of items) {
      const draft = draftModes[item.key] ?? item.mode;
      const saved = savedModes[item.key] ?? item.mode;
      if (draft !== saved) {
        patch[item.key] = draft;
      }
    }
    return patch;
  }, [items, draftModes, savedModes]);

  const dirtyCount = Object.keys(dirtyPatch).length;

  const counts = useMemo(() => {
    let all = 0;
    let admin = 0;
    let disabled = 0;
    for (const item of items) {
      const mode = draftModes[item.key] ?? item.mode;
      if (mode === "admin") admin += 1;
      else if (mode === "disabled") disabled += 1;
      else all += 1;
    }
    return { all, admin, disabled };
  }, [items, draftModes]);

  const itemByKey = useMemo(() => {
    const map = new Map<string, CapabilityItem>();
    for (const item of items) map.set(item.key, item);
    return map;
  }, [items]);

  const matchesFilters = useCallback(
    (item: CapabilityItem) => {
      const mode = draftModes[item.key] ?? item.mode;
      if (filter === "high" && item.risk !== "high") return false;
      if (filter === "admin" && mode !== "admin") return false;
      if (filter === "disabled" && mode !== "disabled") return false;
      const q = query.trim().toLowerCase();
      if (!q) return true;
      return (
        item.label.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.key.toLowerCase().includes(q) ||
        item.prefixes.some((p) => p.toLowerCase().includes(q))
      );
    },
    [draftModes, filter, query],
  );

  const groupedSections = useMemo(() => {
    const knownKeys = new Set(MODULE_GROUPS.flatMap((g) => g.keys));
    const sections = MODULE_GROUPS.map((group) => ({
      ...group,
      modules: group.keys
        .map((k) => itemByKey.get(k))
        .filter((item): item is CapabilityItem => Boolean(item) && matchesFilters(item!)),
    })).filter((section) => section.modules.length > 0);

    const extras = items.filter((item) => !knownKeys.has(item.key) && matchesFilters(item));
    if (extras.length > 0) {
      sections.push({
        id: "other",
        title: "Other Modules",
        description: "Additional registered platform capabilities.",
        keys: extras.map((e) => e.key),
        modules: extras,
      });
    }
    return sections;
  }, [itemByKey, items, matchesFilters]);

  const setModuleMode = (key: string, nextValue: string) => {
    if (nextValue !== "all" && nextValue !== "admin" && nextValue !== "disabled") {
      return;
    }
    setDraftModes((prev) => ({ ...prev, [key]: nextValue }));
  };

  const applyBulk = (target: "all-open" | "high-admin") => {
    setDraftModes((prev) => {
      const next = { ...prev };
      for (const item of items) {
        if (target === "all-open") {
          next[item.key] = "all";
        } else if (item.risk === "high") {
          next[item.key] = "admin";
        }
      }
      return next;
    });
  };

  const handleDiscard = () => {
    setDraftModes(savedModes);
  };

  const handleSave = async () => {
    if (dirtyCount === 0 || saving) return;
    setSaving(true);
    setError(null);
    try {
      const payload: UpdateCapabilitiesRequest = { modes: dirtyPatch };
      const res = await put<CapabilitiesResponse>("/api/admin/capabilities", payload);
      applyResponse(res);
      window.dispatchEvent(new CustomEvent("tester:capabilities-updated"));
      toast.success(
        `Updated ${dirtyCount} module access ${dirtyCount === 1 ? "setting" : "settings"}.`,
      );
    } catch (err: unknown) {
      const state = apiErrorState(err);
      const message = state.formMessage ?? "Failed to save module access settings.";
      setError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-8 rounded-control border border-line bg-subtle/40 p-28 text-body text-secondary">
        <Loader2 className="size-16 animate-spin" />
        <span>Loading module permissions…</span>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-16">
      <Notice title="Module RBAC & Sidebar Visibility">
        Control which modules appear in the left sidebar and who can call their APIs. Changes apply
        immediately across all sessions after saving (no restart required).
      </Notice>

      {error && <FormMessage>{error}</FormMessage>}

      {/* Summary strip */}
      <div className="grid grid-cols-1 gap-10 sm:grid-cols-3">
        <Card className="rounded-control p-14 hover:shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-eyebrow uppercase text-secondary">All Users</span>
            <Badge variant="sage">{counts.all}</Badge>
          </div>
          <p className="mt-4 text-caption text-secondary">Visible in every user&apos;s sidebar</p>
        </Card>
        <Card className="rounded-control p-14 hover:shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-eyebrow uppercase text-secondary">Admins Only</span>
            <Badge variant="amber">{counts.admin}</Badge>
          </div>
          <p className="mt-4 text-caption text-secondary">
            Hidden from members; returns 403 on API
          </p>
        </Card>
        <Card className="rounded-control p-14 hover:shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-eyebrow uppercase text-secondary">Disabled</span>
            <Badge variant="blush">{counts.disabled}</Badge>
          </div>
          <p className="mt-4 text-caption text-secondary">Hidden and blocked for everyone</p>
        </Card>
      </div>

      {/* Filter & Bulk Action Toolbar */}
      <div className="flex flex-col gap-10 rounded-control border border-line bg-subtle/40 p-12 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-col gap-8 sm:flex-row sm:items-center sm:flex-wrap">
          <div className="relative w-full sm:w-240">
            <Search className="pointer-events-none absolute top-1/2 left-10 size-14 -translate-y-1/2 text-secondary" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search modules or /api path…"
              className="pl-30"
              aria-label="Search modules"
            />
          </div>

          <div className="flex items-center gap-4 flex-wrap">
            {(
              [
                { id: "all", label: `All (${items.length})` },
                { id: "high", label: "High Risk" },
                { id: "admin", label: `Admins Only (${counts.admin})` },
                { id: "disabled", label: `Disabled (${counts.disabled})` },
              ] as const
            ).map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => setFilter(chip.id)}
                className={cn(
                  "h-28 rounded-full border px-10 text-caption font-medium transition-colors cursor-pointer",
                  filter === chip.id
                    ? "border-action bg-action text-on-action"
                    : "border-line bg-canvas text-secondary hover:bg-subtle hover:text-primary",
                )}
              >
                {chip.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-6 flex-wrap">
          <Button
            variant="outline"
            size="sm"
            onClick={() => applyBulk("high-admin")}
            disabled={saving}
          >
            <Shield className="size-13" />
            <span>High Risk → Admin</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => applyBulk("all-open")}
            disabled={saving}
          >
            <RotateCcw className="size-13" />
            <span>Reset All Open</span>
          </Button>
        </div>
      </div>

      {/* Grouped module lists */}
      {groupedSections.length === 0 ? (
        <div className="rounded-control border border-line bg-canvas p-24 text-center text-body text-secondary">
          No modules matched your search or filter.
        </div>
      ) : (
        <div className="flex flex-col gap-16">
          {groupedSections.map((section) => (
            <div
              key={section.id}
              className="overflow-hidden rounded-control border border-line bg-canvas"
            >
              <div className="border-b border-line bg-subtle/60 px-16 py-10">
                <h3 className="text-label-strong text-primary">{section.title}</h3>
                <p className="mt-2 text-caption text-secondary">{section.description}</p>
              </div>

              <div className="divide-y divide-line">
                {section.modules.map((item) => {
                  const Icon = MODULE_ICONS[item.key] ?? Blocks;
                  const mode = draftModes[item.key] ?? item.mode;
                  const isDirty = mode !== (savedModes[item.key] ?? item.mode);
                  const risk = RISK_META[item.risk] ?? RISK_META.medium;

                  return (
                    <div
                      key={item.key}
                      className={cn(
                        "flex flex-col gap-12 px-16 py-14 transition-colors lg:flex-row lg:items-center lg:justify-between",
                        isDirty ? "bg-pastel-amber/15" : "hover:bg-subtle/35",
                      )}
                    >
                      <div className="flex items-start gap-12 min-w-0">
                        <div className="mt-2 flex size-32 shrink-0 items-center justify-center rounded-control border border-line bg-subtle text-primary">
                          <Icon className="size-16" />
                        </div>
                        <div className="flex flex-col gap-4 min-w-0">
                          <div className="flex items-center gap-8 flex-wrap">
                            <span className="text-label-strong text-primary">{item.label}</span>
                            <Badge variant={risk.variant}>{risk.label}</Badge>
                            {isDirty && <Badge variant="warn">Unsaved</Badge>}
                          </div>
                          <p className="text-caption text-secondary max-w-xl">
                            {item.description}
                          </p>
                          <div className="flex items-center gap-4 flex-wrap pt-2">
                            {item.prefixes.map((prefix) => (
                              <InlineCode key={prefix}>{prefix}</InlineCode>
                            ))}
                          </div>
                        </div>
                      </div>

                      <div className="shrink-0 self-start lg:self-center">
                        <ToggleGroup
                          type="single"
                          size="sm"
                          value={mode}
                          onValueChange={(nextVal) => setModuleMode(item.key, nextVal)}
                          disabled={saving}
                          aria-label={`${item.label} access mode`}
                          className="rounded-control border border-line bg-subtle/60 p-3 gap-2"
                        >
                          {MODE_OPTIONS.map((opt) => {
                            const OptIcon = opt.icon;
                            const selected = mode === opt.value;
                            return (
                              <ToggleGroupItem
                                key={opt.value}
                                value={opt.value}
                                className={cn(
                                  "gap-6 px-10 border border-transparent",
                                  selected && opt.activeClass,
                                )}
                              >
                                <OptIcon className="size-13" />
                                <span>{opt.label}</span>
                              </ToggleGroupItem>
                            );
                          })}
                        </ToggleGroup>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Sticky Save / Discard bar when changes are pending */}
      {dirtyCount > 0 && (
        <div className="sticky bottom-12 z-20 flex flex-col gap-10 rounded-control border border-line bg-canvas/95 px-16 py-12 shadow-lg backdrop-blur-sm sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-8 text-body">
            <span className="size-8 rounded-full bg-amber-500" />
            <span className="font-medium text-primary">
              {dirtyCount} unsaved {dirtyCount === 1 ? "change" : "changes"}
            </span>
            <span className="text-caption text-secondary">
              Save to update sidebar visibility and API access immediately.
            </span>
          </div>
          <div className="flex items-center gap-8 shrink-0">
            <Button variant="outline" size="sm" onClick={handleDiscard} disabled={saving}>
              Discard
            </Button>
            <Button variant="default" size="sm" onClick={() => void handleSave()} disabled={saving}>
              {saving ? (
                <Loader2 className="size-14 animate-spin" />
              ) : (
                <Save className="size-14" />
              )}
              <span>{saving ? "Saving…" : "Save Changes"}</span>
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
