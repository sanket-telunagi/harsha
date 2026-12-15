import type { ComponentConfig, Slot } from "@puckeditor/core";

export type SectionProps = {
  backgroundColor: string;
  backgroundUrl: string;
  paddingY: number;
  paddingX: number;
  accentBorderColor: string;
  content: Slot;
};

export type TwoColumnSectionProps = {
  backgroundColor: string;
  paddingY: number;
  paddingX: number;
  left: Slot;
  right: Slot;
};

export type ThreeColumnSectionProps = {
  backgroundColor: string;
  paddingY: number;
  paddingX: number;
  col1: Slot;
  col2: Slot;
  col3: Slot;
};

const ALLOW_ALL_CONTENT = [
  "Heading",
  "RichText",
  "Button",
  "Image",
  "Divider",
  "Spacer",
  "StatusBadge",
  "TagGroupBlock",
  "DataTableBlock",
  "DirectoryTableBlock",
  "LedgerBentoBlock",
  "LedgerTableBlock",
  "KeyValueCardBlock",
  "RecordListBlock",
];

export const SectionBlock: ComponentConfig<SectionProps> = {
  label: "Section (1 Column)",
  fields: {
    backgroundColor: { type: "text", label: "Background Color" },
    backgroundUrl: { type: "text", label: "Background Image URL (VML)" },
    paddingY: { type: "number", label: "Vertical Padding (px)", min: 0, max: 96 },
    paddingX: { type: "number", label: "Horizontal Padding (px)", min: 0, max: 64 },
    accentBorderColor: { type: "text", label: "Left Accent Border" },
    content: { type: "slot", allow: ALLOW_ALL_CONTENT },
  },
  defaultProps: {
    backgroundColor: "#ffffff",
    backgroundUrl: "",
    paddingY: 24,
    paddingX: 24,
    accentBorderColor: "",
    content: [],
  },
  render: ({
    backgroundColor,
    backgroundUrl,
    paddingY,
    paddingX,
    accentBorderColor,
    content: ContentSlot,
  }) => (
    <div
      style={{
        backgroundColor: backgroundColor || "#ffffff",
        backgroundImage: backgroundUrl ? `url(${backgroundUrl})` : undefined,
        backgroundSize: "cover",
        backgroundPosition: "center",
        padding: `${paddingY}px ${paddingX}px`,
        borderLeft: accentBorderColor ? `4px solid ${accentBorderColor}` : undefined,
      }}
    >
      <ContentSlot />
    </div>
  ),
};

export const TwoColumnSectionBlock: ComponentConfig<TwoColumnSectionProps> = {
  label: "2 Columns (50 / 50)",
  fields: {
    backgroundColor: { type: "text", label: "Background Color" },
    paddingY: { type: "number", label: "Vertical Padding (px)", min: 0, max: 96 },
    paddingX: { type: "number", label: "Horizontal Padding (px)", min: 0, max: 64 },
    left: { type: "slot", allow: ALLOW_ALL_CONTENT },
    right: { type: "slot", allow: ALLOW_ALL_CONTENT },
  },
  defaultProps: {
    backgroundColor: "#ffffff",
    paddingY: 20,
    paddingX: 24,
    left: [],
    right: [],
  },
  render: ({ backgroundColor, paddingY, paddingX, left: LeftSlot, right: RightSlot }) => (
    <div
      style={{
        backgroundColor: backgroundColor || "#ffffff",
        padding: `${paddingY}px ${paddingX}px`,
      }}
    >
      <div className="grid grid-cols-1 gap-16 sm:grid-cols-2">
        <div className="min-w-0 overflow-hidden">
          <LeftSlot />
        </div>
        <div className="min-w-0 overflow-hidden">
          <RightSlot />
        </div>
      </div>
    </div>
  ),
};

export const ThreeColumnSectionBlock: ComponentConfig<ThreeColumnSectionProps> = {
  label: "3 Columns (33 / 33 / 33)",
  fields: {
    backgroundColor: { type: "text", label: "Background Color" },
    paddingY: { type: "number", label: "Vertical Padding (px)", min: 0, max: 96 },
    paddingX: { type: "number", label: "Horizontal Padding (px)", min: 0, max: 64 },
    col1: { type: "slot", allow: ALLOW_ALL_CONTENT },
    col2: { type: "slot", allow: ALLOW_ALL_CONTENT },
    col3: { type: "slot", allow: ALLOW_ALL_CONTENT },
  },
  defaultProps: {
    backgroundColor: "#ffffff",
    paddingY: 20,
    paddingX: 24,
    col1: [],
    col2: [],
    col3: [],
  },
  render: ({
    backgroundColor,
    paddingY,
    paddingX,
    col1: Col1Slot,
    col2: Col2Slot,
    col3: Col3Slot,
  }) => (
    <div
      style={{
        backgroundColor: backgroundColor || "#ffffff",
        padding: `${paddingY}px ${paddingX}px`,
      }}
    >
      <div className="grid grid-cols-1 gap-12 sm:grid-cols-3">
        <div className="min-w-0 overflow-hidden">
          <Col1Slot />
        </div>
        <div className="min-w-0 overflow-hidden">
          <Col2Slot />
        </div>
        <div className="min-w-0 overflow-hidden">
          <Col3Slot />
        </div>
      </div>
    </div>
  ),
};
