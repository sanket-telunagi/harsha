import { useNavigate, useSearch } from "@tanstack/react-router";
import {
  ArrowLeft,
  Check,
  Code2,
  Keyboard,
  Menu,
  Palette,
  RotateCcw,
  Route,
  Settings,
  Sparkles,
  Upload,
  User,
  X,
} from "lucide-react";
import { type ChangeEvent, useEffect, useRef, useState } from "react";
import { get } from "@/api/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { toast } from "@/components/ui/sonner";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AiMcpSettingsSection } from "@/features/ai/ai-mcp-settings-section";
import type { TeamInfo, UserInfo } from "@/features/auth";
import { UserAvatar, useUserProfile } from "@/features/auth";
import { useEditorPreferences } from "@/lib/editor-settings";
import { FONT_SIZES, MONO_FONTS, SANS_FONTS, useFontSettings } from "@/lib/font-settings";
import { cn } from "@/lib/utils";
import { AppLayout } from "@/shell/app-layout";
import { executeThemeToggle } from "@/shell/theme";
import { CodePreview } from "./code-preview";

type SettingsTab = "appearance" | "profile" | "editor" | "tunnels" | "shortcuts" | "ai";

interface NavItem {
  id: SettingsTab;
  label: string;
  description: string;
  icon: typeof Palette;
}

interface NavGroup {
  id: string;
  label: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    id: "personal",
    label: "Personal",
    items: [
      {
        id: "appearance",
        label: "Appearance & Fonts",
        description: "Typography, fonts, editor sizing, and theme.",
        icon: Palette,
      },
      {
        id: "profile",
        label: "General & Profile",
        description: "Personal identity, avatar, and role.",
        icon: User,
      },
    ],
  },
  {
    id: "workspace",
    label: "Workspace",
    items: [
      {
        id: "editor",
        label: "Code Editor",
        description: "Line numbers, word wrapping, and formatting.",
        icon: Code2,
      },
      {
        id: "tunnels",
        label: "SSH & Bastions",
        description: "Connection pooling and warm pool defaults.",
        icon: Route,
      },
      {
        id: "shortcuts",
        label: "Shortcuts",
        description: "Keyboard navigation and command palette keys.",
        icon: Keyboard,
      },
    ],
  },
  {
    id: "integrations",
    label: "Integrations",
    items: [
      {
        id: "ai",
        label: "AI & MCP",
        description: "In-app assistant, MCP endpoint, and access tokens.",
        icon: Sparkles,
      },
    ],
  },
];

const NAV_ITEMS = NAV_GROUPS.flatMap((g) => g.items);

function SettingsSectionCard({
  title,
  description,
  actions,
  footer,
  children,
  className,
}: {
  title?: string;
  description?: string;
  actions?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "flex flex-col overflow-hidden rounded-lg border border-line bg-field",
        className,
      )}
    >
      {(title || description || actions) && (
        <div className="flex flex-wrap items-start justify-between gap-12 border-b border-line px-16 py-12">
          <div className="flex min-w-0 flex-col gap-2">
            {title && (
              <h2 className="text-label-strong font-semibold tracking-[-0.01em] text-primary">
                {title}
              </h2>
            )}
            {description && <p className="text-caption text-secondary">{description}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-8">{actions}</div>}
        </div>
      )}
      <div className="p-16">{children}</div>
      {footer && (
        <div className="flex flex-wrap items-center justify-between gap-10 border-t border-line bg-subtle/40 px-16 py-10">
          {footer}
        </div>
      )}
    </section>
  );
}

function SettingsSidebarNav({
  activeTab,
  onSelect,
  onNavigate,
}: {
  activeTab: SettingsTab;
  onSelect: (tab: SettingsTab) => void;
  onNavigate?: () => void;
}) {
  const navigate = useNavigate();

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-56 shrink-0 items-center gap-10 border-b border-line px-16">
        <div className="flex size-28 shrink-0 items-center justify-center rounded-md border border-line bg-subtle text-primary">
          <Settings className="size-14" strokeWidth={1.75} />
        </div>
        <div className="flex min-w-0 flex-col gap-1 leading-none">
          <span className="truncate text-label-strong text-primary">Settings</span>
          <span className="truncate text-[11px] text-secondary">Workspace preferences</span>
        </div>
      </div>

      <nav
        aria-label="Settings navigation"
        className="flex flex-1 flex-col gap-16 overflow-y-auto px-10 py-12"
      >
        {NAV_GROUPS.map((group) => (
          <div key={group.id} className="flex flex-col gap-4">
            <span className="px-8 text-caption font-medium text-placeholder">{group.label}</span>
            <div className="flex flex-col gap-2">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelect(item.id);
                      onNavigate?.();
                    }}
                    className={cn(
                      "flex h-30 w-full cursor-pointer items-center gap-8 rounded-md px-8 text-left text-label transition-[color,background-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]",
                      "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus",
                      active
                        ? "bg-subtle text-primary font-medium"
                        : "text-secondary hover:bg-subtle/60 hover:text-primary",
                    )}
                  >
                    <Icon className="size-15 shrink-0" strokeWidth={1.75} />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="border-t border-line px-10 py-10">
        <Button
          variant="ghost"
          size="sm"
          className="w-full justify-start"
          onClick={() => {
            onNavigate?.();
            void navigate({ to: "/workspace" });
          }}
        >
          <ArrowLeft className="size-14" />
          Back to workspace
        </Button>
      </div>
    </div>
  );
}

export function SettingsScreen() {
  const search = useSearch({ strict: false }) as { tab?: string };
  const navigate = useNavigate();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const activeTab: SettingsTab =
    search.tab && NAV_ITEMS.some((n) => n.id === search.tab)
      ? (search.tab as SettingsTab)
      : "appearance";

  const current = NAV_ITEMS.find((n) => n.id === activeTab) ?? NAV_ITEMS[0]!;

  const setTab = (tab: SettingsTab) => {
    void navigate({
      to: "/settings",
      search: { tab },
    });
  };

  const topBarCenter = (
    <div className="flex min-w-0 items-center gap-8">
      <Button
        variant="ghost"
        size="icon"
        className="md:hidden"
        aria-label="Open settings menu"
        onClick={() => setMobileNavOpen((v) => !v)}
      >
        {mobileNavOpen ? <X className="size-16" /> : <Menu className="size-16" />}
      </Button>
      <div className="flex min-w-0 items-baseline gap-8">
        <h1 className="truncate text-label-strong font-semibold tracking-[-0.01em] text-primary">
          {current.label}
        </h1>
        <p className="hidden truncate text-caption text-secondary lg:block">{current.description}</p>
      </div>
    </div>
  );

  const topBarRight = (
    <Badge variant="secondary" size="sm" className="hidden sm:inline-flex">
      Preferences
    </Badge>
  );

  return (
    <AppLayout flush topBarCenter={topBarCenter} topBarRight={topBarRight}>
      <div className="flex h-full min-h-0 w-full bg-canvas">
        {/* Desktop secondary sidebar */}
        <aside className="hidden w-[200px] shrink-0 border-r border-line bg-field md:flex md:flex-col lg:w-[228px]">
          <SettingsSidebarNav activeTab={activeTab} onSelect={setTab} />
        </aside>

        {/* Mobile navigation sheet */}
        <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
          <SheetContent side="left" className="w-[240px] max-w-[85vw] bg-field p-0">
            <SheetHeader className="sr-only">
              <SheetTitle>Settings Navigation</SheetTitle>
            </SheetHeader>
            <SettingsSidebarNav
              activeTab={activeTab}
              onSelect={setTab}
              onNavigate={() => setMobileNavOpen(false)}
            />
          </SheetContent>
        </Sheet>

        {/* Main settings content */}
        <main className="flex-1 overflow-y-auto px-12 py-16 sm:px-16 md:px-24 md:py-20">
          <div key={activeTab} className="tab-panel-in flex w-full min-w-0 flex-col gap-16">
            {activeTab === "appearance" && <AppearanceSection />}
            {activeTab === "profile" && <ProfileSection />}
            {activeTab === "editor" && <EditorSection />}
            {activeTab === "tunnels" && <TunnelsSection />}
            {activeTab === "shortcuts" && <ShortcutsSection />}
            {activeTab === "ai" && <AiMcpSettingsSection />}
          </div>
        </main>
      </div>
    </AppLayout>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
 * 1. Appearance & Fonts Section
 * ───────────────────────────────────────────────────────────────────────────── */
function AppearanceSection() {
  const { settings, updateSettings, resetSettings, activeMonoFont, activeSansFont } =
    useFontSettings();
  const [isDark, setIsDark] = useState(() => {
    if (typeof document === "undefined") return false;
    return document.documentElement.classList.contains("dark");
  });
  const [previewSnippet, setPreviewSnippet] = useState<"sql" | "json" | "ts">("sql");

  const toggleThemeMode = (dark: boolean) => {
    executeThemeToggle(dark, (next) => setIsDark(next));
  };

  const handleSave = () => {
    toast.success("Appearance updated", {
      description: "Typography and visual preferences have been applied.",
    });
  };

  const handleReset = () => {
    resetSettings();
    toast.info("Defaults restored", {
      description: "Font selections and editor sizing reset to default.",
    });
  };

  return (
    <div className="flex flex-col gap-16">
      <SettingsSectionCard
        title="Color theme"
        description="Select light or dark interface theme for the entire workspace."
      >
        <div className="grid max-w-[460px] grid-cols-2 gap-12">
          <button
            type="button"
            onClick={() => toggleThemeMode(false)}
            className={cn(
              "flex cursor-pointer flex-col items-center gap-8 rounded-lg border p-10 text-left outline-none transition-[border-color,background-color,box-shadow] duration-150",
              "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus",
              !isDark
                ? "border-primary bg-field ring-1 ring-primary/20"
                : "border-line bg-subtle/40 opacity-80 hover:border-line-strong hover:opacity-100",
            )}
          >
            <div className="w-full space-y-6 rounded-md border border-[#e4e4e7] bg-[#ffffff] p-8">
              <div className="flex items-center gap-4">
                <div className="size-8 rounded-full bg-[#e4e4e7]" />
                <div className="size-8 rounded-full bg-[#e4e4e7]" />
                <div className="h-6 w-40 rounded bg-[#e4e4e7]" />
              </div>
              <div className="space-y-4">
                <div className="h-10 w-full rounded bg-[#f4f4f5]" />
                <div className="h-10 w-3/4 rounded bg-[#f4f4f5]" />
              </div>
            </div>
            <div className="flex w-full items-center justify-between px-4">
              <span className="text-label font-medium text-primary">Light</span>
              {!isDark && <Check className="size-14 text-primary" />}
            </div>
          </button>

          <button
            type="button"
            onClick={() => toggleThemeMode(true)}
            className={cn(
              "flex cursor-pointer flex-col items-center gap-8 rounded-lg border p-10 text-left outline-none transition-[border-color,background-color,box-shadow] duration-150",
              "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus",
              isDark
                ? "border-primary bg-field ring-1 ring-primary/20"
                : "border-line bg-subtle/40 opacity-80 hover:border-line-strong hover:opacity-100",
            )}
          >
            <div className="w-full space-y-6 rounded-md border border-[#27272a] bg-[#09090b] p-8">
              <div className="flex items-center gap-4">
                <div className="size-8 rounded-full bg-[#27272a]" />
                <div className="size-8 rounded-full bg-[#27272a]" />
                <div className="h-6 w-40 rounded bg-[#27272a]" />
              </div>
              <div className="space-y-4">
                <div className="h-10 w-full rounded bg-[#18181b]" />
                <div className="h-10 w-3/4 rounded bg-[#18181b]" />
              </div>
            </div>
            <div className="flex w-full items-center justify-between px-4">
              <span className="text-label font-medium text-primary">Dark</span>
              {isDark && <Check className="size-14 text-primary" />}
            </div>
          </button>
        </div>
      </SettingsSectionCard>

      <SettingsSectionCard
        title="Typography & sizing"
        description="Customize UI typeface, monospaced code font, editor sizing, and ligatures."
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={handleReset}>
              <RotateCcw className="size-14" /> Reset to defaults
            </Button>
            <Button variant="default" size="sm" onClick={handleSave}>
              <Check className="size-14" /> Save changes
            </Button>
          </>
        }
      >
        <FieldGroup className="gap-16">
          <Field orientation="responsive">
            <FieldContent>
              <FieldLabel htmlFor="settings-mono-font">Code & monospace font</FieldLabel>
              <FieldDescription>
                Applied to SQL queries, Monaco editors, data tables, and terminals.
              </FieldDescription>
            </FieldContent>
            <div className="w-full sm:w-[260px]">
              <Select
                value={settings.monoFontId}
                onValueChange={(val) => updateSettings({ monoFontId: val })}
              >
                <SelectTrigger id="settings-mono-font">
                  <SelectValue placeholder="Select monospace font" />
                </SelectTrigger>
                <SelectContent className="max-h-280">
                  {MONO_FONTS.map((font) => (
                    <SelectItem key={font.id} value={font.id}>
                      <div className="flex w-full items-center justify-between gap-6">
                        <span className="font-mono text-label" style={{ fontFamily: font.family }}>
                          {font.name}
                        </span>
                        {font.badge && (
                          <Badge variant="secondary" size="sm">
                            {font.badge}
                          </Badge>
                        )}
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="mt-4 truncate text-caption text-secondary">
                {activeMonoFont.description}
              </p>
            </div>
          </Field>

          <Field orientation="responsive">
            <FieldContent>
              <FieldLabel htmlFor="settings-sans-font">Interface font (UI)</FieldLabel>
              <FieldDescription>
                Applied to headings, labels, dialogs, buttons, and navigation menus.
              </FieldDescription>
            </FieldContent>
            <div className="w-full sm:w-[260px]">
              <Select
                value={settings.sansFontId}
                onValueChange={(val) => updateSettings({ sansFontId: val })}
              >
                <SelectTrigger id="settings-sans-font">
                  <SelectValue placeholder="Select UI font" />
                </SelectTrigger>
                <SelectContent className="max-h-280">
                  {SANS_FONTS.map((font) => (
                    <SelectItem key={font.id} value={font.id}>
                      <div className="flex w-full items-center justify-between gap-6">
                        <span className="text-label font-medium" style={{ fontFamily: font.family }}>
                          {font.name}
                        </span>
                        {font.badge && (
                          <Badge variant="secondary" size="sm">
                            {font.badge}
                          </Badge>
                        )}
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="mt-4 truncate text-caption text-secondary">
                {activeSansFont.description}
              </p>
            </div>
          </Field>

          <Field orientation="responsive">
            <FieldContent>
              <FieldLabel htmlFor="settings-font-size">Editor font size</FieldLabel>
              <FieldDescription>
                Adjust font sizing across query workbenches and Monaco code blocks.
              </FieldDescription>
            </FieldContent>
            <div className="w-full sm:w-[260px]">
              <Select
                value={String(settings.editorFontSize)}
                onValueChange={(val) => updateSettings({ editorFontSize: Number(val) })}
              >
                <SelectTrigger id="settings-font-size">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FONT_SIZES.map((size) => (
                    <SelectItem key={size} value={String(size)}>
                      {size} px {size === 13 && "(Default)"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </Field>

          <Field orientation="responsive">
            <FieldContent>
              <FieldLabel htmlFor="settings-ligatures" className="cursor-pointer">
                Programming ligatures
              </FieldLabel>
              <FieldDescription>
                Render combined glyphs for multi-character operators like !=, ===, =&gt;, &lt;=.
              </FieldDescription>
            </FieldContent>
            <div className="flex w-full items-center justify-end sm:w-auto">
              <Switch
                id="settings-ligatures"
                checked={settings.ligatures}
                onCheckedChange={(checked) => updateSettings({ ligatures: checked })}
                aria-label="Programming ligatures"
              />
            </div>
          </Field>
        </FieldGroup>
      </SettingsSectionCard>

      <SettingsSectionCard
        title="Live typography preview"
        description={`Instant preview of ${activeMonoFont.name} at ${settings.editorFontSize}px with ligatures ${settings.ligatures ? "enabled" : "disabled"}.`}
        actions={
          <Tabs
            value={previewSnippet}
            onValueChange={(v) => setPreviewSnippet(v as "sql" | "json" | "ts")}
          >
            <TabsList variant="default" className="h-28">
              <TabsTrigger value="sql" className="px-8 text-caption font-mono">
                SQL
              </TabsTrigger>
              <TabsTrigger value="json" className="px-8 text-caption font-mono">
                JSON
              </TabsTrigger>
              <TabsTrigger value="ts" className="px-8 text-caption font-mono">
                TS
              </TabsTrigger>
            </TabsList>
          </Tabs>
        }
      >
        <CodePreview
          snippet={previewSnippet}
          fontFamily={activeMonoFont.family}
          fontSize={settings.editorFontSize}
          ligatures={settings.ligatures}
          fontName={activeMonoFont.name}
        />
      </SettingsSectionCard>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
 * 2. General & Profile Section
 * ───────────────────────────────────────────────────────────────────────────── */
function ProfileSection() {
  const [user, setUser] = useState<UserInfo | null>(null);
  const [team, setTeam] = useState<TeamInfo | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const email = user?.email ?? "";
  const [profile, updateProfile] = useUserProfile(email);

  useEffect(() => {
    void get<{ user: UserInfo; team: TeamInfo | null }>("/api/auth/me")
      .then((res) => {
        setUser(res.user);
        setTeam(res.team);
      })
      .catch(() => {});
  }, []);

  const handleImageUpload = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        updateProfile({
          avatarType: "upload",
          avatarImageData: reader.result,
        });
        toast.success("Avatar updated", {
          description: "Custom image uploaded and saved.",
        });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleRandomize = () => {
    const seed = Math.random().toString(36).substring(2, 10);
    updateProfile({
      avatarType: "identicon",
      avatarSeed: seed,
    });
    toast.info("Identicon generated", {
      description: `New seed: ${seed}`,
    });
  };

  return (
    <div className="flex flex-col gap-16">
      <SettingsSectionCard
        title="Profile avatar"
        description="Your avatar is displayed in the top bar and audit activity logs."
      >
        <div className="flex flex-col items-center gap-16 sm:flex-row">
          <div className="size-64 shrink-0 overflow-hidden rounded-xl border border-line bg-subtle p-2">
            <UserAvatar
              profile={profile}
              size={64}
              className="h-full w-full rounded-lg object-cover"
            />
          </div>

          <div className="flex w-full flex-col gap-8 sm:w-auto">
            <div className="flex flex-wrap items-center gap-8">
              <Button variant="outline" size="sm" onClick={() => fileInputRef.current?.click()}>
                <Upload className="size-14" /> Upload custom image
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                onChange={handleImageUpload}
                className="hidden"
              />
              <Button variant="ghost" size="sm" onClick={handleRandomize}>
                <Sparkles className="size-14" /> Randomize identicon
              </Button>
            </div>
            <p className="text-caption text-secondary">
              Supported formats: PNG, JPG, WebP, SVG. Max file size: 2 MB.
            </p>
          </div>
        </div>
      </SettingsSectionCard>

      <SettingsSectionCard
        title="Account information"
        description="Details associated with your local authentication credentials."
      >
        <FieldGroup className="gap-16">
          <Field orientation="responsive">
            <FieldContent>
              <FieldLabel>Full name</FieldLabel>
              <FieldDescription>Display name presented across team activities.</FieldDescription>
            </FieldContent>
            <div className="w-full sm:w-[260px]">
              <Input value={user?.fullName || "Tester Operator"} readOnly className="bg-subtle/50" />
            </div>
          </Field>

          <Field orientation="responsive">
            <FieldContent>
              <FieldLabel>Email address</FieldLabel>
              <FieldDescription>Primary identifier used for session sign-in.</FieldDescription>
            </FieldContent>
            <div className="w-full sm:w-[260px]">
              <Input value={email || "user@local"} readOnly className="bg-subtle/50" />
            </div>
          </Field>

          <Field orientation="responsive">
            <FieldContent>
              <FieldLabel>Platform role</FieldLabel>
              <FieldDescription>
                System privileges for administering users and tunnels.
              </FieldDescription>
            </FieldContent>
            <div className="w-full sm:w-[260px]">
              <Badge variant={user?.platformRole === "admin" ? "default" : "secondary"}>
                {user?.platformRole === "admin" ? "Platform Administrator" : "Standard Member"}
              </Badge>
            </div>
          </Field>

          {team && (
            <Field orientation="responsive">
              <FieldContent>
                <FieldLabel>Active team</FieldLabel>
                <FieldDescription>
                  The organization team currently loaded in context.
                </FieldDescription>
              </FieldContent>
              <div className="flex w-full items-center justify-between gap-8 sm:w-[260px]">
                <span className="truncate text-label font-medium text-primary">{team.name}</span>
                <Badge variant="outline">{team.role}</Badge>
              </div>
            </Field>
          )}
        </FieldGroup>
      </SettingsSectionCard>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
 * 3. Code Editor Preferences Section
 * ───────────────────────────────────────────────────────────────────────────── */
function EditorSection() {
  const { preferences, updatePreferences, resetPreferences } = useEditorPreferences();

  const handleSave = () => {
    toast.success("Editor preferences saved", {
      description: "Monaco and workbench configurations updated.",
    });
  };

  return (
    <SettingsSectionCard
      title="Code editor preferences"
      description="Configure code editing behavior, word wrap, formatting, and layout assistance."
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={resetPreferences}>
            <RotateCcw className="size-14" /> Reset editor defaults
          </Button>
          <Button variant="default" size="sm" onClick={handleSave}>
            <Check className="size-14" /> Save editor settings
          </Button>
        </>
      }
    >
      <FieldGroup className="gap-16">
        <Field orientation="responsive">
          <FieldContent>
            <FieldLabel htmlFor="pref-word-wrap" className="cursor-pointer">
              Word wrapping
            </FieldLabel>
            <FieldDescription>
              Wrap long lines automatically to prevent horizontal scrolling.
            </FieldDescription>
          </FieldContent>
          <div className="flex w-full justify-end sm:w-auto">
            <Switch
              id="pref-word-wrap"
              checked={preferences.wordWrap}
              onCheckedChange={(checked) => updatePreferences({ wordWrap: checked })}
            />
          </div>
        </Field>

        <Field orientation="responsive">
          <FieldContent>
            <FieldLabel htmlFor="pref-line-numbers" className="cursor-pointer">
              Line numbers
            </FieldLabel>
            <FieldDescription>
              Display gutter line numbering inside SQL and code editors.
            </FieldDescription>
          </FieldContent>
          <div className="flex w-full justify-end sm:w-auto">
            <Switch
              id="pref-line-numbers"
              checked={preferences.lineNumbers}
              onCheckedChange={(checked) => updatePreferences({ lineNumbers: checked })}
            />
          </div>
        </Field>

        <Field orientation="responsive">
          <FieldContent>
            <FieldLabel htmlFor="pref-minimap" className="cursor-pointer">
              Editor minimap
            </FieldLabel>
            <FieldDescription>
              Show an overview code thumbnail on the right side of editors.
            </FieldDescription>
          </FieldContent>
          <div className="flex w-full justify-end sm:w-auto">
            <Switch
              id="pref-minimap"
              checked={preferences.minimap}
              onCheckedChange={(checked) => updatePreferences({ minimap: checked })}
            />
          </div>
        </Field>

        <Field orientation="responsive">
          <FieldContent>
            <FieldLabel htmlFor="pref-format-paste" className="cursor-pointer">
              Format on paste
            </FieldLabel>
            <FieldDescription>
              Automatically format JSON or SQL queries when pasted into editor.
            </FieldDescription>
          </FieldContent>
          <div className="flex w-full justify-end sm:w-auto">
            <Switch
              id="pref-format-paste"
              checked={preferences.formatOnPaste}
              onCheckedChange={(checked) => updatePreferences({ formatOnPaste: checked })}
            />
          </div>
        </Field>

        <Field orientation="responsive">
          <FieldContent>
            <FieldLabel htmlFor="pref-tab-size">Tab indentation</FieldLabel>
            <FieldDescription>Number of spaces inserted per indentation level.</FieldDescription>
          </FieldContent>
          <div className="w-full sm:w-[260px]">
            <Select
              value={String(preferences.tabSize)}
              onValueChange={(val) => updatePreferences({ tabSize: Number(val) as 2 | 4 })}
            >
              <SelectTrigger id="pref-tab-size">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="2">2 spaces (default)</SelectItem>
                <SelectItem value="4">4 spaces</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </Field>
      </FieldGroup>
    </SettingsSectionCard>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
 * 4. SSH & Bastions Section
 * ───────────────────────────────────────────────────────────────────────────── */
function TunnelsSection() {
  const navigate = useNavigate();
  const [defaultKeepWarm, setDefaultKeepWarm] = useState(() => {
    if (typeof window === "undefined") return true;
    return localStorage.getItem("tester_default_keep_warm") !== "false";
  });

  const handleToggleKeepWarm = (val: boolean) => {
    setDefaultKeepWarm(val);
    localStorage.setItem("tester_default_keep_warm", String(val));
    toast.success("Tunnel defaults saved", {
      description: `Keep warm pool default is now ${val ? "enabled" : "disabled"}.`,
    });
  };

  return (
    <SettingsSectionCard
      title="Default tunnel creation behavior"
      description="Pre-populated defaults when opening the SSH tunnel creation wizard."
      footer={
        <>
          <span className="text-caption text-secondary">
            Manage active endpoints and routing:
          </span>
          <Button variant="outline" size="sm" onClick={() => void navigate({ to: "/tunnels" })}>
            <Route className="size-14" /> Open SSH Tunnels Manager
          </Button>
        </>
      }
    >
      <FieldGroup>
        <Field orientation="responsive">
          <FieldContent>
            <FieldLabel htmlFor="tunnels-default-warm" className="cursor-pointer">
              Keep warm pool by default
            </FieldLabel>
            <FieldDescription>
              Maintains persistent background SSH multiplexed sessions for immediate query
              execution.
            </FieldDescription>
          </FieldContent>
          <div className="flex w-full justify-end sm:w-auto">
            <Switch
              id="tunnels-default-warm"
              checked={defaultKeepWarm}
              onCheckedChange={handleToggleKeepWarm}
            />
          </div>
        </Field>
      </FieldGroup>
    </SettingsSectionCard>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
 * 5. Keyboard Shortcuts Section
 * ───────────────────────────────────────────────────────────────────────────── */
function ShortcutsSection() {
  const isMac =
    typeof window !== "undefined" && navigator.platform.toUpperCase().indexOf("MAC") >= 0;
  const modKey = isMac ? "⌘" : "Ctrl";

  const SHORTCUTS = [
    { category: "Navigation", label: "Open command palette / search", keys: [modKey, "K"] },
    { category: "Navigation", label: "Toggle left dock / sidebar", keys: [modKey, "B"] },
    { category: "Navigation", label: "Toggle AI assistant panel", keys: [modKey, "J"] },
    { category: "Navigation", label: "Close active dialog or popover", keys: ["Esc"] },
    { category: "SQL & Query", label: "Execute active SQL query", keys: [modKey, "Enter"] },
    { category: "SQL & Query", label: "Format SQL query", keys: [modKey, "Shift", "F"] },
    { category: "Workbench", label: "Toggle schema / explorer panel", keys: [modKey, "E"] },
  ];

  return (
    <SettingsSectionCard
      title="Keyboard shortcuts"
      description="Global hotkeys for faster navigation, query execution, and workbench control."
      className="[&>div:last-child]:p-0"
    >
      <div className="divide-y divide-line">
        {SHORTCUTS.map((sc) => (
          <div key={sc.label} className="flex items-center justify-between gap-12 px-16 py-10">
            <div className="flex min-w-0 flex-col gap-1">
              <span className="truncate text-label font-medium text-primary">{sc.label}</span>
              <span className="text-caption text-secondary">{sc.category}</span>
            </div>
            <div className="flex shrink-0 items-center gap-4">
              {sc.keys.map((k) => (
                <Kbd key={k} className="h-22 min-w-[22px] px-6 text-primary">
                  {k}
                </Kbd>
              ))}
            </div>
          </div>
        ))}
      </div>
    </SettingsSectionCard>
  );
}
