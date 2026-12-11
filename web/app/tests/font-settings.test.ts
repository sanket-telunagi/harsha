import { beforeEach, describe, expect, it } from "bun:test";
import {
  applyFontSettingsToDOM,
  compactEditorFontSize,
  DEFAULT_FONT_SETTINGS,
  getStoredFontSettings,
  MONO_FONTS,
  SANS_FONTS,
  saveFontSettings,
} from "../src/lib/font-settings";
import {
  ATLASSIAN_MONO_STACK,
  ATLASSIAN_SANS_STACK,
  DEFAULT_MONO_STACK,
  FIRA_CODE_STACK,
  GEIST_MONO_STACK,
  GEIST_SANS_STACK,
  GOOGLE_SANS_CODE_STACK,
  HELVETICA_NEUE_STACK,
  JETBRAINS_MONO_STACK,
  MENLO_STACK,
  MONACO_STACK,
  MONTSERRAT_STACK,
  NEW_YORK_STACK,
  SF_COMPACT_STACK,
  SF_MONO_STACK,
  SF_PRO_ROUNDED_STACK,
  SF_PRO_STACK,
} from "../src/lib/fonts";

// In-memory DOM and localStorage mocks for bun test environment
class MockStyle {
  private properties: Record<string, string> = {};

  setProperty(name: string, value: string): void {
    this.properties[name] = value;
  }

  getPropertyValue(name: string): string {
    return this.properties[name] ?? "";
  }

  get(name: string): string {
    return this.properties[name] ?? "";
  }
}

class LocalStorageMock {
  private store: Record<string, string> = {};

  clear() {
    this.store = {};
  }

  getItem(key: string): string | null {
    return this.store[key] ?? null;
  }

  setItem(key: string, value: string): void {
    this.store[key] = String(value);
  }

  removeItem(key: string): void {
    delete this.store[key];
  }
}

const mockStorage = new LocalStorageMock();
const mockRootStyle = new MockStyle();

const mockDocument = {
  head: { appendChild: () => {} },
  getElementsByTagName: () => [{ appendChild: () => {} }],
  createElement: () => ({ setAttribute: () => {}, appendChild: () => {}, type: "" }),
  createTextNode: () => ({}),
  documentElement: {
    style: mockRootStyle,
  },
};

(globalThis as unknown as { localStorage: LocalStorageMock }).localStorage = mockStorage;
(globalThis as unknown as { document: typeof mockDocument }).document = mockDocument;

if (typeof window === "undefined") {
  (
    globalThis as unknown as {
      window: {
        dispatchEvent: (event: unknown) => boolean;
        localStorage: LocalStorageMock;
      };
    }
  ).window = {
    dispatchEvent: () => true,
    localStorage: mockStorage,
  };
} else {
  (window as unknown as { localStorage: LocalStorageMock }).localStorage = mockStorage;
}

describe("Apple Fonts & Typography Specifications", () => {
  beforeEach(() => {
    mockStorage.clear();
  });

  describe("Monospace Font Catalog", () => {
    it("contains SF Mono, Menlo, and Monaco with Apple badges", () => {
      const sfMono = MONO_FONTS.find((f) => f.id === "sf-mono");
      expect(sfMono).toBeDefined();
      expect(sfMono?.name).toBe("SF Mono");
      expect(sfMono?.badge).toBe("Apple");
      expect(sfMono?.category).toBe("mono");
      expect(sfMono?.family).toContain("SF Mono");
      expect(sfMono?.family).toContain("ui-monospace");

      const menlo = MONO_FONTS.find((f) => f.id === "menlo");
      expect(menlo).toBeDefined();
      expect(menlo?.name).toBe("Menlo");
      expect(menlo?.badge).toBe("Apple");
      expect(menlo?.family).toContain("Menlo");

      const monaco = MONO_FONTS.find((f) => f.id === "monaco");
      expect(monaco).toBeDefined();
      expect(monaco?.name).toBe("Monaco");
      expect(monaco?.badge).toBe("Apple");
      expect(monaco?.family).toContain("Monaco");
    });

    it("contains Google Sans Code with Google badge and proper font stack", () => {
      const googleSansCode = MONO_FONTS.find((f) => f.id === "google-sans-code");
      expect(googleSansCode).toBeDefined();
      expect(googleSansCode?.name).toBe("Google Sans Code");
      expect(googleSansCode?.badge).toBe("Google");
      expect(googleSansCode?.category).toBe("mono");
      expect(googleSansCode?.family).toContain("Google Sans Code");
      expect(googleSansCode?.family).toContain("ui-monospace");
    });

    it("contains Atlassian Mono with Atlassian badge and proper font stack", () => {
      const atlassianMono = MONO_FONTS.find((f) => f.id === "atlassian-mono");
      expect(atlassianMono).toBeDefined();
      expect(atlassianMono?.name).toBe("Atlassian Mono");
      expect(atlassianMono?.badge).toBe("Atlassian");
      expect(atlassianMono?.category).toBe("mono");
      expect(atlassianMono?.family).toContain("Atlassian Mono");
      expect(atlassianMono?.family).toContain("ui-monospace");
    });

    it("contains Fira Code with Google Fonts badge and proper font stack", () => {
      const firaCode = MONO_FONTS.find((f) => f.id === "fira-code");
      expect(firaCode).toBeDefined();
      expect(firaCode?.name).toBe("Fira Code");
      expect(firaCode?.badge).toBe("Google Fonts");
      expect(firaCode?.category).toBe("mono");
      expect(firaCode?.family).toContain("Fira Code");
      expect(firaCode?.family).toContain("ui-monospace");
    });

    it("ensures all mono font IDs are unique", () => {
      const ids = MONO_FONTS.map((f) => f.id);
      const uniqueIds = new Set(ids);
      expect(ids.length).toBe(uniqueIds.size);
    });
  });

  describe("Sans-Serif & Interface Font Catalog", () => {
    it("contains SF Pro, SF Pro Rounded, SF Compact, New York, and Helvetica Neue", () => {
      const sfPro = SANS_FONTS.find((f) => f.id === "sf-pro");
      expect(sfPro).toBeDefined();
      expect(sfPro?.name).toBe("SF Pro");
      expect(sfPro?.badge).toBe("Apple");
      expect(sfPro?.category).toBe("sans");
      expect(sfPro?.family).toContain("SF Pro");
      expect(sfPro?.family).toContain("-apple-system");

      const sfProRounded = SANS_FONTS.find((f) => f.id === "sf-pro-rounded");
      expect(sfProRounded).toBeDefined();
      expect(sfProRounded?.name).toBe("SF Pro Rounded");
      expect(sfProRounded?.badge).toBe("Apple");
      expect(sfProRounded?.family).toContain("SF Pro Rounded");
      expect(sfProRounded?.family).toContain("ui-rounded");

      const sfCompact = SANS_FONTS.find((f) => f.id === "sf-compact");
      expect(sfCompact).toBeDefined();
      expect(sfCompact?.name).toBe("SF Compact");
      expect(sfCompact?.badge).toBe("Apple");
      expect(sfCompact?.family).toContain("SF Compact");

      const newYork = SANS_FONTS.find((f) => f.id === "new-york");
      expect(newYork).toBeDefined();
      expect(newYork?.name).toBe("New York");
      expect(newYork?.badge).toBe("Apple");
      expect(newYork?.family).toContain("New York");

      const helveticaNeue = SANS_FONTS.find((f) => f.id === "helvetica-neue");
      expect(helveticaNeue).toBeDefined();
      expect(helveticaNeue?.name).toBe("Helvetica Neue");
      expect(helveticaNeue?.badge).toBe("Apple");
      expect(helveticaNeue?.family).toContain("Helvetica Neue");
    });

    it("contains Atlassian Sans with Atlassian badge and proper font stack", () => {
      const atlassianSans = SANS_FONTS.find((f) => f.id === "atlassian-sans");
      expect(atlassianSans).toBeDefined();
      expect(atlassianSans?.name).toBe("Atlassian Sans");
      expect(atlassianSans?.badge).toBe("Atlassian");
      expect(atlassianSans?.category).toBe("sans");
      expect(atlassianSans?.family).toContain("Atlassian Sans");
      expect(atlassianSans?.family).toContain("sans-serif");
    });

    it("contains Montserrat with Google Fonts badge and variable stack", () => {
      const montserrat = SANS_FONTS.find((f) => f.id === "montserrat");
      expect(montserrat).toBeDefined();
      expect(montserrat?.name).toBe("Montserrat");
      expect(montserrat?.badge).toBe("Google Fonts");
      expect(montserrat?.category).toBe("sans");
      expect(montserrat?.family).toContain("Montserrat Variable");
      expect(MONTSERRAT_STACK).toContain("Montserrat Variable");
    });

    it("ensures all sans font IDs are unique", () => {
      const ids = SANS_FONTS.map((f) => f.id);
      const uniqueIds = new Set(ids);
      expect(ids.length).toBe(uniqueIds.size);
    });
  });

  describe("Font Stacks Exports in fonts.ts", () => {
    it("exports comprehensive font stacks for all Apple typography options", () => {
      expect(SF_MONO_STACK).toContain("SF Mono");
      expect(SF_PRO_STACK).toContain("SF Pro");
      expect(SF_PRO_ROUNDED_STACK).toContain("SF Pro Rounded");
      expect(SF_COMPACT_STACK).toContain("SF Compact");
      expect(MENLO_STACK).toContain("Menlo");
      expect(MONACO_STACK).toContain("Monaco");
      expect(NEW_YORK_STACK).toContain("New York");
      expect(HELVETICA_NEUE_STACK).toContain("Helvetica Neue");
      expect(GOOGLE_SANS_CODE_STACK).toContain("Google Sans Code");
      expect(GOOGLE_SANS_CODE_STACK).toContain("--user-font-mono");
      expect(ATLASSIAN_MONO_STACK).toContain("Atlassian Mono");
      expect(ATLASSIAN_MONO_STACK).toContain("--user-font-mono");
      expect(ATLASSIAN_SANS_STACK).toContain("Atlassian Sans");
      expect(ATLASSIAN_SANS_STACK).toContain("--user-font-sans");
      expect(FIRA_CODE_STACK).toContain("Fira Code");
      expect(FIRA_CODE_STACK).toContain("--user-font-mono");

      expect(DEFAULT_MONO_STACK).toBe(JETBRAINS_MONO_STACK);
      expect(GEIST_MONO_STACK).toBe(JETBRAINS_MONO_STACK);
      expect(GEIST_SANS_STACK).toContain("--user-font-sans");
    });
  });

  describe("compactEditorFontSize", () => {
    it("clamps workbench editor size between 10.5px and 12px", () => {
      expect(compactEditorFontSize(9)).toBe(10.5);
      expect(compactEditorFontSize(11)).toBe(11);
      expect(compactEditorFontSize(16)).toBe(12);
    });
  });

  describe("DOM Application and Storage Persistence", () => {
    it("applies selected Apple fonts to documentElement CSS custom properties", () => {
      applyFontSettingsToDOM({
        monoFontId: "sf-mono",
        sansFontId: "sf-pro",
        editorFontSize: 13,
        ligatures: false,
      });

      expect(mockRootStyle.getPropertyValue("--user-font-mono")).toContain("SF Mono");
      expect(mockRootStyle.getPropertyValue("--user-font-sans")).toContain("SF Pro");
      expect(mockRootStyle.getPropertyValue("--editor-font-family")).toContain("SF Mono");
      expect(mockRootStyle.getPropertyValue("--editor-font-size")).toBe("13px");
      expect(mockRootStyle.getPropertyValue("--editor-ligatures")).toBe("none");
    });

    it("persists Apple fonts to localStorage and recovers them cleanly", () => {
      saveFontSettings({
        monoFontId: "menlo",
        sansFontId: "sf-pro-rounded",
        editorFontSize: 14,
        ligatures: true,
      });

      const restored = getStoredFontSettings();
      expect(restored.monoFontId).toBe("menlo");
      expect(restored.sansFontId).toBe("sf-pro-rounded");
      expect(restored.editorFontSize).toBe(14);
      expect(restored.ligatures).toBe(true);

      expect(mockRootStyle.getPropertyValue("--user-font-mono")).toContain("Menlo");
      expect(mockRootStyle.getPropertyValue("--user-font-sans")).toContain("SF Pro Rounded");
    });

    it("applies and persists Google Sans Code cleanly", () => {
      saveFontSettings({
        monoFontId: "google-sans-code",
        sansFontId: "geist-sans",
        editorFontSize: 12,
        ligatures: true,
      });

      const restored = getStoredFontSettings();
      expect(restored.monoFontId).toBe("google-sans-code");
      expect(mockRootStyle.getPropertyValue("--user-font-mono")).toContain("Google Sans Code");
      expect(mockRootStyle.getPropertyValue("--editor-font-family")).toContain("Google Sans Code");
    });

    it("applies and persists Atlassian Mono and Atlassian Sans cleanly", () => {
      saveFontSettings({
        monoFontId: "atlassian-mono",
        sansFontId: "atlassian-sans",
        editorFontSize: 13,
        ligatures: false,
      });

      const restored = getStoredFontSettings();
      expect(restored.monoFontId).toBe("atlassian-mono");
      expect(restored.sansFontId).toBe("atlassian-sans");
      expect(mockRootStyle.getPropertyValue("--user-font-mono")).toContain("Atlassian Mono");
      expect(mockRootStyle.getPropertyValue("--user-font-sans")).toContain("Atlassian Sans");
      expect(mockRootStyle.getPropertyValue("--editor-font-family")).toContain("Atlassian Mono");
    });

    it("applies and persists Fira Code cleanly", () => {
      saveFontSettings({
        monoFontId: "fira-code",
        sansFontId: "inter",
        editorFontSize: 14,
        ligatures: true,
      });

      const restored = getStoredFontSettings();
      expect(restored.monoFontId).toBe("fira-code");
      expect(mockRootStyle.getPropertyValue("--user-font-mono")).toContain("Fira Code");
      expect(mockRootStyle.getPropertyValue("--editor-font-family")).toContain("Fira Code");
    });

    it("falls back to default settings when localStorage is cleared", () => {
      mockStorage.clear();
      const settings = getStoredFontSettings();
      expect(settings).toEqual(DEFAULT_FONT_SETTINGS);
    });
  });
});
