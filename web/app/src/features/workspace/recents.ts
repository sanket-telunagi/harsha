export type WorkspaceItemKind =
  | "database"
  | "table"
  | "dataset"
  | "notebook"
  | "collection"
  | "studio"
  | "loadtest"
  | "schedule"
  | "tool"
  | "ide"
  | "tunnel"
  | "download";

export interface RecentWorkspaceItem {
  id: string;
  kind: WorkspaceItemKind;
  title: string;
  subtitle?: string;
  href: string;
  scope?: "team" | "private";
  status?: string;
  updatedAt: number;
}

const RECENTS_KEY = "harsha_recent_items_v1";
const ONBOARDING_DISMISSED_KEY = "harsha_onboarding_dismissed_v1";
const MAX_RECENTS = 20;

export function readRecentItems(): RecentWorkspaceItem[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(RECENTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is RecentWorkspaceItem =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as RecentWorkspaceItem).id === "string" &&
        typeof (item as RecentWorkspaceItem).title === "string" &&
        typeof (item as RecentWorkspaceItem).href === "string" &&
        typeof (item as RecentWorkspaceItem).updatedAt === "number",
    );
  } catch {
    return [];
  }
}

export function recordRecentItem(item: Omit<RecentWorkspaceItem, "updatedAt">): void {
  try {
    if (typeof localStorage === "undefined") return;
    const current = readRecentItems();
    const key = `${item.kind}:${item.id}`;
    const filtered = current.filter((entry) => `${entry.kind}:${entry.id}` !== key);
    const next: RecentWorkspaceItem[] = [{ ...item, updatedAt: Date.now() }, ...filtered].slice(
      0,
      MAX_RECENTS,
    );
    localStorage.setItem(RECENTS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

export function readOnboardingDismissed(): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    return localStorage.getItem(ONBOARDING_DISMISSED_KEY) === "true";
  } catch {
    return false;
  }
}

export function setOnboardingDismissed(dismissed: boolean): void {
  try {
    if (typeof localStorage === "undefined") return;
    if (dismissed) localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    else localStorage.removeItem(ONBOARDING_DISMISSED_KEY);
  } catch {
    // ignore storage errors
  }
}
