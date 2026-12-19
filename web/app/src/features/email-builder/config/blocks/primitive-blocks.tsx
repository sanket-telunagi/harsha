import type { ComponentConfig, RichText } from "@puckeditor/core";
import { EMAIL_BLOCK_FONT_OPTIONS } from "../../utils/fonts";
import {
  resolveTagVisual,
  type TagChipItem,
  type TagIcon,
  type TagSurface,
  type TagTone,
  type TagVariant,
} from "../../utils/tag-styles";

export type HeadingProps = {
  text: string;
  level: "h1" | "h2" | "h3";
  color: string;
  align: "left" | "center" | "right";
  fontSize?: number;
  fontFamily?: string;
};

export type RichTextBlockProps = {
  content: RichText;
  color: string;
  align: "left" | "center" | "right";
  fontSize: number;
  fontFamily?: string;
};

export type ButtonBlockProps = {
  label: string;
  href: string;
  backgroundColor: string;
  color: string;
  align: "left" | "center" | "right";
  borderRadius: number;
  paddingY: number;
  paddingX: number;
  fontSize: number;
  fontFamily?: string;
};

export type ImageBlockProps = {
  src: string;
  alt: string;
  href: string;
  width: number;
  align: "left" | "center" | "right";
  borderRadius: number;
};

export type DividerBlockProps = {
  color: string;
  thickness: number;
};

export type SpacerBlockProps = {
  height: number;
};

export type StatusBadgeProps = {
  text: string;
  tone: TagTone;
  variant: TagVariant;
  surface: TagSurface;
  icon: TagIcon;
  backgroundColor: string;
  color: string;
  align: "left" | "center" | "right";
};

export type TagGroupBlockProps = {
  tags: TagChipItem[];
  variant: TagVariant;
  surface: TagSurface;
  gap: number;
  align: "left" | "center" | "right";
};

const ALIGN_OPTIONS = [
  { label: "Left", value: "left" },
  { label: "Center", value: "center" },
  { label: "Right", value: "right" },
];

export const HeadingBlock: ComponentConfig<HeadingProps> = {
  label: "Heading",
  fields: {
    text: { type: "text", label: "Heading Text", contentEditable: true },
    level: {
      type: "select",
      label: "Size",
      options: [
        { label: "H1 (26px)", value: "h1" },
        { label: "H2 (20px)", value: "h2" },
        { label: "H3 (16px)", value: "h3" },
      ],
    },
    color: { type: "text", label: "Text Color" },
    align: { type: "radio", label: "Alignment", options: ALIGN_OPTIONS },
    fontSize: { type: "number", label: "Override Font Size (px)", min: 12, max: 48 },
    fontFamily: { type: "select", label: "Font Family", options: EMAIL_BLOCK_FONT_OPTIONS },
  },
  defaultProps: {
    text: "Section Heading",
    level: "h2",
    color: "#0f172a",
    align: "left",
    fontFamily: "",
  },
  render: ({ text, level, color, align, fontSize, fontFamily }) => {
    const defaultSize = level === "h1" ? 26 : level === "h3" ? 16 : 20;
    const size = fontSize || defaultSize;
    return (
      <div
        style={{
          color: color || "#0f172a",
          textAlign: align || "left",
          fontSize: `${size}px`,
          lineHeight: `${size + 8}px`,
          fontFamily: fontFamily || undefined,
          fontWeight: 700,
          padding: "4px 0",
          margin: 0,
          maxWidth: "100%",
          overflowWrap: "anywhere",
          wordBreak: "break-word",
        }}
      >
        {text}
      </div>
    );
  },
};

const SAFE_RICH_TAGS = new Set([
  "p",
  "br",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "strike",
  "del",
  "code",
  "pre",
  "blockquote",
  "ul",
  "ol",
  "li",
  "a",
  "h1",
  "h2",
  "h3",
  "h4",
  "span",
  "hr",
]);

function sanitizeClientEmailHtml(raw: string): string {
  if (typeof DOMParser === "undefined") {
    return raw.replace(/<[^>]*>/g, "");
  }
  const doc = new DOMParser().parseFromString(raw, "text/html");
  const cleanNode = (node: Node): void => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        const el = child as Element;
        const tag = el.tagName.toLowerCase();
        if (!SAFE_RICH_TAGS.has(tag)) {
          if (
            tag === "script" ||
            tag === "style" ||
            tag === "iframe" ||
            tag === "object" ||
            tag === "embed" ||
            tag === "svg"
          ) {
            el.remove();
          } else {
            cleanNode(el);
            const frag = doc.createDocumentFragment();
            while (el.firstChild) frag.appendChild(el.firstChild);
            el.replaceWith(frag);
          }
          continue;
        }
        for (const attr of Array.from(el.attributes)) {
          const name = attr.name.toLowerCase();
          if (name.startsWith("on")) {
            el.removeAttribute(attr.name);
          } else if (tag === "a" && name === "href") {
            const val = attr.value.trim();
            if (!/^(?:https?:\/\/|mailto:|tel:|#|\/)/i.test(val)) {
              el.removeAttribute(attr.name);
            } else {
              el.setAttribute("rel", "noopener noreferrer");
              el.setAttribute("target", "_blank");
            }
          } else if (name === "style") {
            const safeDecls = attr.value
              .split(";")
              .map((d) => d.trim())
              .filter((d) => {
                const idx = d.indexOf(":");
                if (idx <= 0) return false;
                const prop = d.slice(0, idx).trim().toLowerCase();
                const val = d.slice(idx + 1).trim();
                return (
                  [
                    "color",
                    "background-color",
                    "font-weight",
                    "font-style",
                    "text-align",
                    "text-decoration",
                  ].includes(prop) &&
                  /^[A-Za-z0-9#%,.\s-]+$/.test(val) &&
                  !/url|expression/i.test(val)
                );
              });
            if (safeDecls.length) el.setAttribute("style", safeDecls.join("; "));
            else el.removeAttribute("style");
          } else {
            el.removeAttribute(attr.name);
          }
        }
        cleanNode(el);
      }
    }
  };
  cleanNode(doc.body);
  return doc.body.innerHTML;
}

export const RichTextBlock: ComponentConfig<RichTextBlockProps> = {
  label: "Rich Text",
  fields: {
    content: {
      type: "richtext",
      label: "Content (click canvas to edit inline)",
      contentEditable: true,
      initialHeight: 160,
    },
    color: { type: "text", label: "Text Color" },
    align: { type: "radio", label: "Alignment", options: ALIGN_OPTIONS },
    fontSize: { type: "number", label: "Font Size (px)", min: 11, max: 28 },
    fontFamily: { type: "select", label: "Font Family", options: EMAIL_BLOCK_FONT_OPTIONS },
  },
  defaultProps: {
    content:
      "<p>Write your message here. Use <strong>{{table.name}}</strong> or <strong>{{now}}</strong> for dynamic data.</p>",
    color: "#334155",
    align: "left",
    fontSize: 14,
    fontFamily: "",
  },
  render: ({ content, color, align, fontSize, fontFamily }) => {
    const size = fontSize || 14;
    const style: React.CSSProperties = {
      color: color || "#334155",
      textAlign: align || "left",
      fontSize: `${size}px`,
      lineHeight: `${size + 8}px`,
      fontFamily: fontFamily || undefined,
      padding: "4px 0",
      maxWidth: "100%",
      overflowWrap: "anywhere",
      wordBreak: "break-word",
    };
    if (typeof content === "string") {
      return (
        <div
          className="email-richtext-preview"
          style={style}
          // In edit mode Puck swaps `content` with a ReactNode editor when contentEditable=true;
          // string rendering only happens in read-only/preview states for template JSON.
          dangerouslySetInnerHTML={{ __html: sanitizeClientEmailHtml(content) }}
        />
      );
    }
    return (
      <div className="email-richtext-preview" style={style}>
        {content}
      </div>
    );
  },
};

export const ButtonBlock: ComponentConfig<ButtonBlockProps> = {
  label: "Button (Outlook VML)",
  fields: {
    label: { type: "text", label: "Button Label", contentEditable: true },
    href: { type: "text", label: "Destination URL" },
    backgroundColor: { type: "text", label: "Button Color" },
    color: { type: "text", label: "Text Color" },
    align: { type: "radio", label: "Alignment", options: ALIGN_OPTIONS },
    borderRadius: { type: "number", label: "Corner Radius (px)", min: 0, max: 32 },
    paddingY: { type: "number", label: "Padding Y (px)", min: 4, max: 32 },
    paddingX: { type: "number", label: "Padding X (px)", min: 8, max: 64 },
    fontSize: { type: "number", label: "Font Size (px)", min: 11, max: 24 },
    fontFamily: { type: "select", label: "Font Family", options: EMAIL_BLOCK_FONT_OPTIONS },
  },
  defaultProps: {
    label: "View Full Report",
    href: "https://example.com",
    backgroundColor: "#2563eb",
    color: "#ffffff",
    align: "left",
    borderRadius: 6,
    paddingY: 10,
    paddingX: 20,
    fontSize: 14,
    fontFamily: "",
  },
  render: ({
    label,
    backgroundColor,
    color,
    align,
    borderRadius,
    paddingY,
    paddingX,
    fontSize,
    fontFamily,
  }) => (
    <div style={{ textAlign: align || "left", padding: "8px 0" }}>
      <span
        style={{
          display: "inline-block",
          maxWidth: "100%",
          overflowWrap: "anywhere",
          backgroundColor: backgroundColor || "#2563eb",
          color: color || "#ffffff",
          borderRadius: `${borderRadius ?? 6}px`,
          padding: `${paddingY ?? 10}px ${paddingX ?? 20}px`,
          fontSize: `${fontSize ?? 14}px`,
          fontFamily: fontFamily || undefined,
          fontWeight: 600,
          lineHeight: 1.2,
          textDecoration: "none",
        }}
      >
        {label}
      </span>
    </div>
  ),
};

export const ImageBlock: ComponentConfig<ImageBlockProps> = {
  label: "Image",
  fields: {
    src: { type: "text", label: "Image URL (https://...)" },
    alt: { type: "text", label: "Alt Text" },
    href: { type: "text", label: "Link URL (optional)" },
    width: { type: "number", label: "Width (px)", min: 24, max: 640 },
    align: { type: "radio", label: "Alignment", options: ALIGN_OPTIONS },
    borderRadius: { type: "number", label: "Corner Radius (px)", min: 0, max: 32 },
  },
  defaultProps: {
    src: "",
    alt: "Email graphic",
    href: "",
    width: 552,
    align: "center",
    borderRadius: 6,
  },
  render: ({ src, alt, width, align, borderRadius }) => (
    <div style={{ textAlign: align || "center", padding: "6px 0" }}>
      {src ? (
        <img
          src={src}
          alt={alt}
          style={{
            display: "inline-block",
            width: `${width || 552}px`,
            maxWidth: "100%",
            height: "auto",
            borderRadius: `${borderRadius || 0}px`,
          }}
        />
      ) : (
        <div
          style={{
            border: "1px dashed #cbd5e1",
            borderRadius: "8px",
            padding: "24px 16px",
            color: "#64748b",
            fontSize: "12px",
            backgroundColor: "#f8fafc",
          }}
        >
          Image block — paste an HTTPS image URL in the inspector
        </div>
      )}
    </div>
  ),
};

export const DividerBlock: ComponentConfig<DividerBlockProps> = {
  label: "Divider",
  fields: {
    color: { type: "text", label: "Line Color" },
    thickness: { type: "number", label: "Thickness (px)", min: 1, max: 8 },
  },
  defaultProps: {
    color: "#e2e8f0",
    thickness: 1,
  },
  render: ({ color, thickness }) => (
    <div style={{ padding: "12px 0" }}>
      <hr
        style={{
          border: 0,
          borderTop: `${thickness || 1}px solid ${color || "#e2e8f0"}`,
          margin: 0,
        }}
      />
    </div>
  ),
};

export const SpacerBlock: ComponentConfig<SpacerBlockProps> = {
  label: "Spacer",
  fields: {
    height: { type: "number", label: "Height (px)", min: 4, max: 120 },
  },
  defaultProps: {
    height: 16,
  },
  render: ({ height }) => (
    <div
      style={{ height: `${height || 16}px` }}
      className="border border-dashed border-transparent hover:border-slate-300/70 transition-colors"
    />
  ),
};

const TONE_OPTIONS = [
  { label: "Auto (from text)", value: "auto" },
  { label: "Indigo (Verified)", value: "indigo" },
  { label: "Green (Active)", value: "green" },
  { label: "Amber (Unverified)", value: "amber" },
  { label: "Red (Blocked)", value: "red" },
  { label: "Neutral (Inactive)", value: "neutral" },
];

const VARIANT_OPTIONS = [
  { label: "Soft Tinted", value: "soft" },
  { label: "Outlined Border", value: "outlined" },
  { label: "Solid Fill", value: "solid" },
];

const ICON_OPTIONS = [
  { label: "Auto (from tone)", value: "auto" },
  { label: "Check (✓)", value: "check" },
  { label: "Blocked (⊘)", value: "block" },
  { label: "Inactive (⊖)", value: "minus" },
  { label: "Pending (✺)", value: "spinner" },
  { label: "None", value: "none" },
];

const SURFACE_OPTIONS = [
  { label: "Light Email Section", value: "light" },
  { label: "Dark Email Section", value: "dark" },
];

function renderTagPillSpan(
  text: string,
  tone: TagTone,
  variant: TagVariant,
  surface: TagSurface,
  icon: TagIcon,
  bgOverride?: string,
  fgOverride?: string,
) {
  const { bg, fg, border, symbol } = resolveTagVisual(text, tone, variant, surface, icon);
  const finalBg = bgOverride?.trim() ? bgOverride : bg;
  const finalFg = fgOverride?.trim() ? fgOverride : fg;
  const hasBorder = border !== "transparent";
  return (
    <span
      style={{
        display: "inline-block",
        padding: hasBorder ? "2px 9px" : "3px 10px",
        backgroundColor: finalBg,
        border: hasBorder ? `1px solid ${border}` : undefined,
        color: finalFg,
        fontSize: "11px",
        lineHeight: "16px",
        fontWeight: 600,
        borderRadius: "999px",
        whiteSpace: "nowrap",
      }}
    >
      {symbol ? `${symbol} ` : ""}
      {text}
    </span>
  );
}

export const StatusBadgeBlock: ComponentConfig<StatusBadgeProps> = {
  label: "Status Tag Pill",
  fields: {
    text: { type: "text", label: "Tag Label", contentEditable: true },
    tone: { type: "select", label: "Semantic Tone", options: TONE_OPTIONS },
    variant: { type: "radio", label: "Style Variant", options: VARIANT_OPTIONS },
    icon: { type: "select", label: "Leading Icon", options: ICON_OPTIONS },
    surface: { type: "radio", label: "Background Surface", options: SURFACE_OPTIONS },
    backgroundColor: { type: "text", label: "Custom BG Override (optional)" },
    color: { type: "text", label: "Custom Text Override (optional)" },
    align: { type: "radio", label: "Alignment", options: ALIGN_OPTIONS },
  },
  defaultProps: {
    text: "Verified",
    tone: "auto",
    variant: "soft",
    icon: "auto",
    surface: "light",
    backgroundColor: "",
    color: "",
    align: "left",
  },
  render: ({ text, tone, variant, surface, icon, backgroundColor, color, align }) => (
    <div style={{ textAlign: align || "left", padding: "4px 0", maxWidth: "100%" }}>
      {renderTagPillSpan(
        text || "Verified",
        tone || "auto",
        variant || "soft",
        surface || "light",
        icon || "auto",
        backgroundColor,
        color,
      )}
    </div>
  ),
};

export const TagGroupBlock: ComponentConfig<TagGroupBlockProps> = {
  label: "Tag Pill Group",
  fields: {
    tags: {
      type: "array",
      label: "Tags",
      getItemSummary: (item) => item.text || "Tag",
      arrayFields: {
        text: { type: "text", label: "Label" },
        tone: { type: "select", label: "Tone", options: TONE_OPTIONS },
        variant: { type: "select", label: "Variant", options: VARIANT_OPTIONS },
        icon: { type: "select", label: "Icon", options: ICON_OPTIONS },
      },
    },
    variant: { type: "radio", label: "Default Variant", options: VARIANT_OPTIONS },
    surface: { type: "radio", label: "Background Surface", options: SURFACE_OPTIONS },
    gap: { type: "number", label: "Spacing (px)", min: 2, max: 24 },
    align: { type: "radio", label: "Alignment", options: ALIGN_OPTIONS },
  },
  defaultProps: {
    tags: [
      { text: "Verified", tone: "indigo", variant: "soft", icon: "check" },
      { text: "Active", tone: "green", variant: "outlined", icon: "check" },
      { text: "Unverified", tone: "amber", variant: "soft", icon: "spinner" },
      { text: "Blocked", tone: "red", variant: "soft", icon: "block" },
      { text: "Inactive", tone: "neutral", variant: "outlined", icon: "minus" },
    ],
    variant: "soft",
    surface: "light",
    gap: 8,
    align: "left",
  },
  render: ({ tags, variant, surface, gap, align }) => (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        gap: `${gap ?? 8}px`,
        justifyContent:
          align === "center" ? "center" : align === "right" ? "flex-end" : "flex-start",
        padding: "4px 0",
        maxWidth: "100%",
      }}
    >
      {(tags || []).map((item, idx) => (
        <span key={`${item.text}-${idx}`}>
          {renderTagPillSpan(
            item.text || "Tag",
            item.tone || "auto",
            item.variant || variant || "soft",
            surface || "light",
            item.icon || "auto",
          )}
        </span>
      ))}
    </div>
  ),
};
