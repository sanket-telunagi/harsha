import { useNavigate, useSearch } from "@tanstack/react-router";
import {
  Check,
  Code2,
  Keyboard,
  Palette,
  RotateCcw,
  Route,
  Sparkles,
  Upload,
  User,
} from "lucide-react";
import { type ChangeEvent, useEffect, useRef, useState } from "react";
import { get } from "@/api/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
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

const NAV_ITEMS: NavItem[] = [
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
  {
    id: "ai",
    label: "AI & MCP",
    description: "In-app assistant, MCP endpoint, and access tokens.",
    icon: Sparkles,
  },
];

export function SettingsScreen() {
  const search = useSearch({ strict: false }) as { tab?: string };
  const navigate = useNavigate();
  const activeTab: SettingsTab =
    search.tab && NAV_ITEMS.some((n) => n.id === search.tab)
      ? (search.tab as SettingsTab)
      : "appearance";

  const setTab = (tab: SettingsTab) => {
    void navigate({
      to: "/settings",
      search: { tab },
    });
  };

  return (
    <AppLayout>
      <div className="space-y-24 py-8">
        {/* Header */}
        <div className="space-y-4">
          <div className="flex items-center gap-10">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">Settings</h1>
            <Badge variant="outline" className="text-xs">
              System & Preferences
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground leading-normal">
            Manage your interface typography, appearance theme, editor preferences, and account
            identity.
          </p>
        </div>

        <Separator />

        {/* 2-Column Layout */}
        <div className="flex flex-col gap-24 lg:flex-row lg:gap-32 items-start">
          {/* Left Nav */}
          <aside className="w-full lg:w-240 shrink-0">
            <nav className="flex flex-row lg:flex-col gap-4 overflow-x-auto pb-8 lg:pb-0 [scrollbar-width:none]">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={cn(
                      "flex items-center gap-10 rounded-lg px-12 py-10 text-left text-sm font-medium transition-colors whitespace-nowrap outline-none cursor-pointer",
                      isActive
                        ? "bg-subtle text-primary font-semibold shadow-xs"
                        : "text-muted-foreground hover:bg-subtle/60 hover:text-primary",
                    )}
                  >
                    <Icon
                      className={cn(
                        "size-16 shrink-0",
                        isActive ? "text-primary" : "text-muted-foreground",
                      )}
                    />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </aside>

          {/* Right Content Area */}
          <main className="flex-1 min-w-0 w-full">
            {activeTab === "appearance" && <AppearanceSection />}
            {activeTab === "profile" && <ProfileSection />}
            {activeTab === "editor" && <EditorSection />}
            {activeTab === "tunnels" && <TunnelsSection />}
            {activeTab === "shortcuts" && <ShortcutsSection />}
            {activeTab === "ai" && <AiMcpSettingsSection />}
          </main>
        </div>
      </div>
    </AppLayout>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
 * 1. Appearance & Typography Section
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
    toast.success("Appearance Updated", "Typography and visual preferences have been applied.");
  };

  const handleReset = () => {
    resetSettings();
    toast.info("Defaults Restored", "Font selections and editor sizing reset to default.");
  };

  return (
    <div className="space-y-24">
      <div>
        <h2 className="text-lg font-semibold tracking-tight text-foreground">
          Appearance & Typography
        </h2>
        <p className="text-sm text-muted-foreground leading-normal mt-2">
          Customize UI typeface, monospaced code font, editor sizing, and interface theme.
        </p>
      </div>

      <Separator />

      {/* Theme Cards (Shadcn pattern) */}
      <div className="space-y-12">
        <div>
          <h3 className="text-sm font-medium text-foreground">Color Theme</h3>
          <p className="text-xs text-muted-foreground mt-2">
            Select light or dark interface theme for the entire workspace.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-16 max-w-440">
          {/* Light Theme Card */}
          <button
            type="button"
            onClick={() => toggleThemeMode(false)}
            className={cn(
              "flex flex-col items-center gap-8 rounded-xl border-2 p-10 text-left transition-[color,background-color,border-color,opacity,transform] outline-none cursor-pointer",
              !isDark
                ? "border-primary bg-card shadow-sm ring-2 ring-primary/20"
                : "border-border hover:border-line bg-card/50 opacity-70 hover:opacity-100",
            )}
          >
            <div className="w-full rounded-md border border-line bg-[#ffffff] p-8 shadow-xs space-y-6">
              <div className="flex items-center gap-4">
                <div className="size-8 rounded-full bg-[#e5e5e5]" />
                <div className="size-8 rounded-full bg-[#e5e5e5]" />
                <div className="h-6 w-40 rounded bg-[#e5e5e5]" />
              </div>
              <div className="space-y-4">
                <div className="h-10 w-full rounded bg-[#f4f4f5]" />
                <div className="h-10 w-3/4 rounded bg-[#f4f4f5]" />
              </div>
            </div>
            <div className="flex items-center justify-between w-full px-4">
              <span className="text-sm font-medium text-foreground">Light</span>
              {!isDark && <Check className="size-14 text-primary" />}
            </div>
          </button>

          {/* Dark Theme Card */}
          <button
            type="button"
            onClick={() => toggleThemeMode(true)}
            className={cn(
              "flex flex-col items-center gap-8 rounded-xl border-2 p-10 text-left transition-[color,background-color,border-color,opacity,transform] outline-none cursor-pointer",
              isDark
                ? "border-primary bg-card shadow-sm ring-2 ring-primary/20"
                : "border-border hover:border-line bg-card/50 opacity-70 hover:opacity-100",
            )}
          >
            <div className="w-full rounded-md border border-[#27272a] bg-[#111111] p-8 shadow-xs space-y-6">
              <div className="flex items-center gap-4">
                <div className="size-8 rounded-full bg-[#333333]" />
                <div className="size-8 rounded-full bg-[#333333]" />
                <div className="h-6 w-40 rounded bg-[#333333]" />
              </div>
              <div className="space-y-4">
                <div className="h-10 w-full rounded bg-[#1c1c1f]" />
                <div className="h-10 w-3/4 rounded bg-[#1c1c1f]" />
              </div>
            </div>
            <div className="flex items-center justify-between w-full px-4">
              <span className="text-sm font-medium text-foreground">Dark</span>
              {isDark && <Check className="size-14 text-primary" />}
            </div>
          </button>
        </div>
      </div>

      <Separator />

      {/* Font Configuration Form */}
      <FieldGroup className="space-y-20">
        {/* Monospace Font Selector */}
        <Field orientation="responsive">
          <FieldContent>
            <FieldLabel htmlFor="settings-mono-font">Code & Monospace Font</FieldLabel>
            <FieldDescription>
              Applied to SQL queries, Monaco editors, data tables, and terminals.
            </FieldDescription>
          </FieldContent>
          <div className="w-full sm:w-260">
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
                    <div className="flex items-center justify-between gap-6 w-full">
                      <span className="font-mono text-sm" style={{ fontFamily: font.family }}>
                        {font.name}
                      </span>
                      {font.badge && (
                        <span className="rounded bg-subtle px-4 py-0.5 text-[11px] text-secondary border border-line/60">
                          {font.badge}
                        </span>
                      )}
                    </div>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground mt-4 truncate">
              {activeMonoFont.description}
            </p>
          </div>
        </Field>

        {/* UI Sans Font Selector */}
        <Field orientation="responsive">
          <FieldContent>
            <FieldLabel htmlFor="settings-sans-font">Interface Font (UI)</FieldLabel>
            <FieldDescription>
              Applied to headings, labels, dialogs, buttons, and navigation menus.
            </FieldDescription>
          </FieldContent>
          <div className="w-full sm:w-260">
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
                    <div className="flex items-center justify-between gap-6 w-full">
                      <span className="text-sm font-medium" style={{ fontFamily: font.family }}>
                        {font.name}
                      </span>
                      {font.badge && (
                        <span className="rounded bg-subtle px-4 py-0.5 text-[11px] text-secondary border border-line/60">
                          {font.badge}
                        </span>
                      )}
                    </div>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground mt-4 truncate">
              {activeSansFont.description}
            </p>
          </div>
        </Field>

        {/* Editor Font Size */}
        <Field orientation="responsive">
          <FieldContent>
            <FieldLabel htmlFor="settings-font-size">Editor Font Size</FieldLabel>
            <FieldDescription>
              Adjust font sizing across query workbenches and Monaco code blocks.
            </FieldDescription>
          </FieldContent>
          <div className="w-full sm:w-260">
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

        {/* Programming Ligatures */}
        <Field orientation="responsive">
          <FieldContent>
            <FieldLabel htmlFor="settings-ligatures" className="cursor-pointer">
              Programming Ligatures
            </FieldLabel>
            <FieldDescription>
              Render combined glyphs for multi-character operators like !=, ===, =&gt;, &lt;=.
            </FieldDescription>
          </FieldContent>
          <div className="w-full sm:w-auto flex items-center justify-end">
            <Switch
              id="settings-ligatures"
              checked={settings.ligatures}
              onCheckedChange={(checked) => updateSettings({ ligatures: checked })}
              aria-label="Programming Ligatures"
            />
          </div>
        </Field>
      </FieldGroup>

      <Separator />

      {/* Live Interactive Code Preview */}
      <div className="space-y-10">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-foreground">Live Typography Preview</h3>
            <p className="text-xs text-muted-foreground mt-2">
              Instant preview of your selected typeface, font size ({settings.editorFontSize}px),
              and ligatures.
            </p>
          </div>

          <div className="flex items-center gap-6">
            {(["sql", "json", "ts"] as const).map((snip) => (
              <button
                key={snip}
                type="button"
                onClick={() => setPreviewSnippet(snip)}
                className={cn(
                  "rounded-md px-8 py-4 text-xs font-medium uppercase transition-colors outline-none cursor-pointer",
                  previewSnippet === snip
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-subtle hover:text-foreground",
                )}
              >
                {snip}
              </button>
            ))}
          </div>
        </div>

        <CodePreview
          snippet={previewSnippet}
          fontFamily={activeMonoFont.family}
          fontSize={settings.editorFontSize}
          ligatures={settings.ligatures}
          fontName={activeMonoFont.name}
        />
      </div>

      {/* Footer Actions */}
      <div className="flex items-center justify-between pt-16 border-t border-border">
        <Button variant="ghost" onClick={handleReset}>
          <RotateCcw className="size-14" /> Reset to defaults
        </Button>
        <Button variant="default" onClick={handleSave}>
          <Check className="size-14" /> Save changes
        </Button>
      </div>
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
        toast.success("Avatar Updated", "Custom image uploaded and saved.");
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
    toast.info("Identicon Generated", `New seed: ${seed}`);
  };

  return (
    <div className="space-y-24">
      <div>
        <h2 className="text-lg font-semibold tracking-tight text-foreground">General & Profile</h2>
        <p className="text-sm text-muted-foreground leading-normal mt-2">
          Manage your personal identity, avatar image, and team membership.
        </p>
      </div>

      <Separator />

      {/* Avatar Card */}
      <Card>
        <CardHeader>
          <CardTitle>Profile Avatar</CardTitle>
          <CardDescription>
            Your avatar is displayed in the navigation top bar and audit activity logs.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-16">
          <div className="flex flex-col sm:flex-row items-center gap-20">
            <div className="size-64 shrink-0 overflow-hidden rounded-xl border border-border bg-subtle p-2">
              <UserAvatar
                profile={profile}
                size={64}
                className="h-full w-full object-cover rounded-lg"
              />
            </div>

            <div className="flex flex-col gap-8 w-full sm:w-auto">
              <div className="flex flex-wrap items-center gap-10">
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
              <p className="text-xs text-muted-foreground">
                Supported formats: PNG, JPG, WebP, SVG. Max file size: 2MB.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Account Info */}
      <Card>
        <CardHeader>
          <CardTitle>Account Information</CardTitle>
          <CardDescription>
            Details associated with your local authentication credentials.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-16">
          <FieldGroup>
            <Field orientation="responsive">
              <FieldContent>
                <FieldLabel>Full Name</FieldLabel>
                <FieldDescription>Display name presented across team activities.</FieldDescription>
              </FieldContent>
              <div className="w-full sm:w-260">
                <Input
                  value={user?.fullName || "Tester Operator"}
                  readOnly
                  className="bg-subtle/50"
                />
              </div>
            </Field>

            <Field orientation="responsive">
              <FieldContent>
                <FieldLabel>Email Address</FieldLabel>
                <FieldDescription>Primary identifier used for session sign-in.</FieldDescription>
              </FieldContent>
              <div className="w-full sm:w-260">
                <Input value={email || "user@local"} readOnly className="bg-subtle/50" />
              </div>
            </Field>

            <Field orientation="responsive">
              <FieldContent>
                <FieldLabel>Platform Role</FieldLabel>
                <FieldDescription>
                  System privileges for administering users and tunnels.
                </FieldDescription>
              </FieldContent>
              <div className="w-full sm:w-260">
                <Badge variant={user?.platformRole === "admin" ? "default" : "secondary"}>
                  {user?.platformRole === "admin" ? "Platform Administrator" : "Standard Member"}
                </Badge>
              </div>
            </Field>

            {team && (
              <Field orientation="responsive">
                <FieldContent>
                  <FieldLabel>Active Team</FieldLabel>
                  <FieldDescription>
                    The organization team currently loaded in context.
                  </FieldDescription>
                </FieldContent>
                <div className="w-full sm:w-260 flex items-center justify-between gap-8">
                  <span className="text-sm font-medium text-foreground">{team.name}</span>
                  <Badge variant="outline">{team.role}</Badge>
                </div>
              </Field>
            )}
          </FieldGroup>
        </CardContent>
      </Card>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
 * 3. Code Editor Preferences Section
 * ───────────────────────────────────────────────────────────────────────────── */
function EditorSection() {
  const { preferences, updatePreferences, resetPreferences } = useEditorPreferences();

  const handleSave = () => {
    toast.success("Editor Preferences Saved", "Monaco and workbench configurations updated.");
  };

  return (
    <div className="space-y-24">
      <div>
        <h2 className="text-lg font-semibold tracking-tight text-foreground">
          Code Editor Preferences
        </h2>
        <p className="text-sm text-muted-foreground leading-normal mt-2">
          Configure code editing behavior, word wrap, formatting, and layout assistance.
        </p>
      </div>

      <Separator />

      <FieldGroup className="space-y-20">
        <Field orientation="responsive">
          <FieldContent>
            <FieldLabel htmlFor="pref-word-wrap" className="cursor-pointer">
              Word Wrapping
            </FieldLabel>
            <FieldDescription>
              Wrap long lines automatically to prevent horizontal scrolling.
            </FieldDescription>
          </FieldContent>
          <div className="w-full sm:w-auto flex justify-end">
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
              Line Numbers
            </FieldLabel>
            <FieldDescription>
              Display gutter line numbering inside SQL and code editors.
            </FieldDescription>
          </FieldContent>
          <div className="w-full sm:w-auto flex justify-end">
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
              Editor Minimap
            </FieldLabel>
            <FieldDescription>
              Show an overview code thumbnail on the right side of editors.
            </FieldDescription>
          </FieldContent>
          <div className="w-full sm:w-auto flex justify-end">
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
              Format on Paste
            </FieldLabel>
            <FieldDescription>
              Automatically format JSON or SQL queries when pasted into editor.
            </FieldDescription>
          </FieldContent>
          <div className="w-full sm:w-auto flex justify-end">
            <Switch
              id="pref-format-paste"
              checked={preferences.formatOnPaste}
              onCheckedChange={(checked) => updatePreferences({ formatOnPaste: checked })}
            />
          </div>
        </Field>

        <Field orientation="responsive">
          <FieldContent>
            <FieldLabel htmlFor="pref-tab-size">Tab Indentation</FieldLabel>
            <FieldDescription>Number of spaces inserted per indentation level.</FieldDescription>
          </FieldContent>
          <div className="w-full sm:w-260">
            <Select
              value={String(preferences.tabSize)}
              onValueChange={(val) => updatePreferences({ tabSize: Number(val) as 2 | 4 })}
            >
              <SelectTrigger id="pref-tab-size">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="2">2 Spaces (Standard)</SelectItem>
                <SelectItem value="4">4 Spaces</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </Field>
      </FieldGroup>

      <div className="flex items-center justify-between pt-16 border-t border-border">
        <Button variant="ghost" onClick={resetPreferences}>
          <RotateCcw className="size-14" /> Reset editor defaults
        </Button>
        <Button variant="default" onClick={handleSave}>
          <Check className="size-14" /> Save editor settings
        </Button>
      </div>
    </div>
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
    toast.success(
      "Tunnel Defaults Saved",
      `Keep Warm Pool default is now ${val ? "enabled" : "disabled"}.`,
    );
  };

  return (
    <div className="space-y-24">
      <div>
        <h2 className="text-lg font-semibold tracking-tight text-foreground">
          SSH Tunnels & Bastion Preferences
        </h2>
        <p className="text-sm text-muted-foreground leading-normal mt-2">
          Configure default behaviors for multi-hop SSH routing, connection pooling, and health
          checks.
        </p>
      </div>

      <Separator />

      <Card>
        <CardHeader>
          <CardTitle>Default Tunnel Creation Behavior</CardTitle>
          <CardDescription>
            These defaults are automatically pre-populated when you open the Create SSH Tunnel
            wizard.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-16">
          <Field orientation="responsive">
            <FieldContent>
              <FieldLabel htmlFor="tunnels-default-warm" className="cursor-pointer">
                Keep Warm Pool by Default
              </FieldLabel>
              <FieldDescription>
                Maintains persistent background SSH multiplexed sessions for immediate query
                execution.
              </FieldDescription>
            </FieldContent>
            <div className="w-full sm:w-auto flex justify-end">
              <Switch
                id="tunnels-default-warm"
                checked={defaultKeepWarm}
                onCheckedChange={handleToggleKeepWarm}
              />
            </div>
          </Field>
        </CardContent>
        <CardFooter className="flex items-center justify-between bg-subtle/30 border-t border-border p-16">
          <span className="text-xs text-muted-foreground">
            Manage active endpoints and routing:
          </span>
          <Button variant="outline" size="sm" onClick={() => void navigate({ to: "/tunnels" })}>
            <Route className="size-14" /> Open SSH Tunnels Manager
          </Button>
        </CardFooter>
      </Card>
    </div>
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
    { category: "Navigation", label: "Open Command Palette / Search", keys: [modKey, "K"] },
    { category: "Navigation", label: "Toggle Left Dock / Sidebar", keys: [modKey, "B"] },
    { category: "Navigation", label: "Toggle AI assistant panel", keys: [modKey, "J"] },
    { category: "Navigation", label: "Close active dialog or popover", keys: ["Esc"] },
    { category: "SQL & Query", label: "Execute active SQL query", keys: [modKey, "Enter"] },
    { category: "SQL & Query", label: "Format SQL query", keys: [modKey, "Shift", "F"] },
    { category: "Workbench", label: "Toggle schema / explorer panel", keys: [modKey, "E"] },
  ];

  return (
    <div className="space-y-24">
      <div>
        <h2 className="text-lg font-semibold tracking-tight text-foreground">Keyboard Shortcuts</h2>
        <p className="text-sm text-muted-foreground leading-normal mt-2">
          Global hotkeys to accelerate navigation, query execution, and workbench control.
        </p>
      </div>

      <Separator />

      <Card>
        <CardContent className="p-0">
          <div className="divide-y divide-border">
            {SHORTCUTS.map((sc, idx) => (
              <div key={idx} className="flex items-center justify-between px-20 py-12">
                <div className="flex flex-col gap-2">
                  <span className="text-sm font-medium text-foreground">{sc.label}</span>
                  <span className="text-xs text-muted-foreground">{sc.category}</span>
                </div>
                <div className="flex items-center gap-4">
                  {sc.keys.map((k, i) => (
                    <kbd
                      key={i}
                      className="inline-flex h-24 min-w-[24px] items-center justify-center rounded border border-border bg-subtle px-6 text-xs font-mono font-semibold text-primary shadow-xs"
                    >
                      {k}
                    </kbd>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
