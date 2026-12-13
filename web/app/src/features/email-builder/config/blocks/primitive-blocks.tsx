import type { ComponentConfig, RichText } from "@puckeditor/core";

export type HeadingProps = {
  text: string;
  level: "h1" | "h2" | "h3";
  color: string;
  align: "left" | "center" | "right";
  fontSize?: number;
};

export type RichTextBlockProps = {
  content: RichText;
  color: string;
  align: "left" | "center" | "right";
  fontSize: number;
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
  backgroundColor: string;
  color: string;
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
  },
  defaultProps: {
    text: "Section Heading",
    level: "h2",
    color: "#0f172a",
    align: "left",
  },
  render: ({ text, level, color, align, fontSize }) => {
    const defaultSize = level === "h1" ? 26 : level === "h3" ? 16 : 20;
    const size = fontSize || defaultSize;
    return (
      <div
        style={{
          color: color || "#0f172a",
          textAlign: align || "left",
          fontSize: `${size}px`,
          lineHeight: `${size + 8}px`,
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
  },
  defaultProps: {
    content:
      "<p>Write your message here. Use <strong>{{table.name}}</strong> or <strong>{{now}}</strong> for dynamic data.</p>",
    color: "#334155",
    align: "left",
    fontSize: 14,
  },
  render: ({ content, color, align, fontSize }) => {
    const size = fontSize || 14;
    const style: React.CSSProperties = {
      color: color || "#334155",
      textAlign: align || "left",
      fontSize: `${size}px`,
      lineHeight: `${size + 8}px`,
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
          dangerouslySetInnerHTML={{ __html: content }}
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

export const StatusBadgeBlock: ComponentConfig<StatusBadgeProps> = {
  label: "Status Badge",
  fields: {
    text: { type: "text", label: "Badge Text", contentEditable: true },
    backgroundColor: { type: "text", label: "Background Override" },
    color: { type: "text", label: "Text Color Override" },
    align: { type: "radio", label: "Alignment", options: ALIGN_OPTIONS },
  },
  defaultProps: {
    text: "PASSED",
    backgroundColor: "#dcfce7",
    color: "#166534",
    align: "left",
  },
  render: ({ text, backgroundColor, color, align }) => (
    <div style={{ textAlign: align || "left", padding: "4px 0" }}>
      <span
        style={{
          display: "inline-block",
          padding: "4px 10px",
          backgroundColor: backgroundColor || "#dcfce7",
          color: color || "#166534",
          fontSize: "11px",
          fontWeight: 700,
          letterSpacing: "0.04em",
          textTransform: "uppercase",
          borderRadius: "999px",
        }}
      >
        {text}
      </span>
    </div>
  ),
};
