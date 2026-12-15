import type { Config } from "@puckeditor/core";
import type { EmailRootProps } from "../types";
import { EMAIL_FONT_OPTIONS } from "../utils/fonts";
import {
  DataTableBlock,
  DirectoryTableBlock,
  KeyValueCardBlock,
  LedgerBentoBlock,
  LedgerTableBlock,
  RecordListBlock,
} from "./blocks/data-blocks";
import {
  SectionBlock,
  ThreeColumnSectionBlock,
  TwoColumnSectionBlock,
} from "./blocks/layout-blocks";
import {
  ButtonBlock,
  DividerBlock,
  HeadingBlock,
  ImageBlock,
  RichTextBlock,
  SpacerBlock,
  StatusBadgeBlock,
  TagGroupBlock,
} from "./blocks/primitive-blocks";
import {
  AlertCalloutPreset,
  CapturedTableReportPreset,
  DirectoryTablePreset,
  FooterPreset,
  HeaderLogoBarPreset,
  HeroBannerPreset,
  KpiRowPreset,
  LedgerSummaryPreset,
} from "./presets/section-presets";

export const emailPuckConfig: Config<{
  components: Record<string, any>;
  root: EmailRootProps;
}> = {
  root: {
    fields: {
      subjectTemplate: { type: "text", label: "Subject Template" },
      previewText: { type: "text", label: "Inbox Preheader (mj-preview)" },
      canvasWidth: { type: "number", label: "Email Width (px)", min: 480, max: 720 },
      bodyBackgroundColor: { type: "text", label: "Outer Canvas Background" },
      fontFamily: {
        type: "select",
        label: "Email Font Stack (Web + Outlook Fallback)",
        options: EMAIL_FONT_OPTIONS,
      },
      globalTextColor: { type: "text", label: "Default Text Color" },
    },
    defaultProps: {
      subjectTemplate: "Report: {{table.name}} ({{table.row_count}} records)",
      previewText: "Latest captured data summary generated at {{now}}",
      bodyBackgroundColor: "#f1f5f9",
      canvasWidth: 600,
      fontFamily: "Arial, Helvetica, sans-serif",
      globalTextColor: "#1e293b",
    },
    render: ({ children, bodyBackgroundColor, canvasWidth, fontFamily, globalTextColor }) => (
      <div
        style={{
          backgroundColor: bodyBackgroundColor || "#f1f5f9",
          minHeight: "100%",
          padding: "24px 12px",
          fontFamily: fontFamily || "Arial, Helvetica, sans-serif",
          color: globalTextColor || "#1e293b",
        }}
      >
        <div
          style={{
            maxWidth: `${canvasWidth || 600}px`,
            margin: "0 auto",
            backgroundColor: "#ffffff",
            boxShadow: "0 1px 4px rgba(15, 23, 42, 0.08)",
          }}
        >
          {children}
        </div>
      </div>
    ),
  },
  categories: {
    prebuilt: {
      title: "Prebuilt Sections",
      components: [
        "HeaderLogoBarPreset",
        "HeroBannerPreset",
        "KpiRowPreset",
        "CapturedTableReportPreset",
        "DirectoryTablePreset",
        "LedgerSummaryPreset",
        "AlertCalloutPreset",
        "FooterPreset",
      ],
      defaultExpanded: true,
    },
    data: {
      title: "Collected Data Blocks",
      components: [
        "DataTableBlock",
        "DirectoryTableBlock",
        "LedgerBentoBlock",
        "LedgerTableBlock",
        "KeyValueCardBlock",
        "RecordListBlock",
        "StatusBadge",
        "TagGroupBlock",
      ],
      defaultExpanded: true,
    },
    content: {
      title: "Content Primitives",
      components: ["Heading", "RichText", "Button", "Image", "Divider", "Spacer"],
      defaultExpanded: true,
    },
    layout: {
      title: "Layout Containers",
      components: ["Section", "TwoColumnSection", "ThreeColumnSection"],
      defaultExpanded: false,
    },
  },
  components: {
    // Prebuilt drag-and-drop gallery sections
    HeaderLogoBarPreset,
    HeroBannerPreset,
    KpiRowPreset,
    CapturedTableReportPreset,
    DirectoryTablePreset,
    LedgerSummaryPreset,
    AlertCalloutPreset,
    FooterPreset,
    // Collected data blocks
    DataTableBlock,
    DirectoryTableBlock,
    LedgerBentoBlock,
    LedgerTableBlock,
    KeyValueCardBlock,
    RecordListBlock,
    StatusBadge: StatusBadgeBlock,
    TagGroupBlock,
    // Content primitives
    Heading: HeadingBlock,
    RichText: RichTextBlock,
    Button: ButtonBlock,
    Image: ImageBlock,
    Divider: DividerBlock,
    Spacer: SpacerBlock,
    // Layout containers
    Section: SectionBlock,
    TwoColumnSection: TwoColumnSectionBlock,
    ThreeColumnSection: ThreeColumnSectionBlock,
  },
};
