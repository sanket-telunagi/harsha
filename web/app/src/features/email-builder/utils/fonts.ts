export interface EmailFontOption {
  label: string;
  value: string;
}

export const EMAIL_FONT_OPTIONS: EmailFontOption[] = [
  { label: "Arial / Helvetica (Outlook Safe)", value: "Arial, Helvetica, sans-serif" },
  { label: "Segoe UI / Arial (Outlook Safe)", value: "'Segoe UI', Arial, Helvetica, sans-serif" },
  { label: "Verdana / Geneva (Outlook Safe)", value: "Verdana, Geneva, sans-serif" },
  { label: "Trebuchet MS (Outlook Safe)", value: "'Trebuchet MS', Helvetica, sans-serif" },
  { label: "Tahoma (Outlook Safe)", value: "Tahoma, Geneva, sans-serif" },
  { label: "Inter (Web + Arial Fallback)", value: "'Inter', 'Segoe UI', Arial, sans-serif" },
  {
    label: "Plus Jakarta Sans (Web + Arial)",
    value: "'Plus Jakarta Sans', 'Segoe UI', Arial, sans-serif",
  },
  { label: "Space Grotesk (Web + Arial)", value: "'Space Grotesk', Arial, Helvetica, sans-serif" },
  { label: "Roboto (Web + Arial)", value: "'Roboto', Arial, Helvetica, sans-serif" },
  { label: "Montserrat (Web + Arial)", value: "'Montserrat', Arial, Helvetica, sans-serif" },
  { label: "Georgia / Serif (Outlook Safe)", value: "Georgia, 'Times New Roman', serif" },
  {
    label: "Palatino / Serif (Outlook Safe)",
    value: "'Palatino Linotype', 'Book Antiqua', Palatino, serif",
  },
  { label: "Merriweather (Web + Georgia)", value: "'Merriweather', Georgia, serif" },
  { label: "Lora (Web + Georgia)", value: "'Lora', Georgia, serif" },
  {
    label: "JetBrains Mono (Web + Consolas)",
    value: "'JetBrains Mono', Consolas, 'Courier New', monospace",
  },
  { label: "Fira Code (Web + Consolas)", value: "'Fira Code', Consolas, 'Courier New', monospace" },
  {
    label: "Consolas / Courier (Outlook Mono)",
    value: "Consolas, 'Courier New', monospace",
  },
];

export const EMAIL_BLOCK_FONT_OPTIONS: EmailFontOption[] = [
  { label: "Inherit Email Font", value: "" },
  ...EMAIL_FONT_OPTIONS,
];
