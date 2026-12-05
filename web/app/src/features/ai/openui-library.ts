/**
 * openui-library.ts
 * Tester Domain Component Catalog and Prompt Specification for OpenUI Lang.
 */

export type ComponentPropSpec = {
  name: string;
  type: "string" | "number" | "boolean" | "array" | "object" | "action" | "any";
  description: string;
  optional?: boolean;
};

export type ComponentSpec = {
  name: string;
  description: string;
  props: ComponentPropSpec[];
  example?: string;
};

export const TESTER_OPENUI_COMPONENTS: Record<string, ComponentSpec> = {
  Card: {
    name: "Card",
    description: "Top-level container card with padded body and border.",
    props: [
      {
        name: "children",
        type: "array",
        description: "Array of child component identifiers or nested components.",
      },
    ],
    example: "root = Card([header, content])",
  },
  CardHeader: {
    name: "CardHeader",
    description: "Header section for a Card with title, subtitle/description, and optional status.",
    props: [
      { name: "title", type: "string", description: "Primary card title." },
      {
        name: "description",
        type: "string",
        description: "Optional subtitle or metadata.",
        optional: true,
      },
    ],
    example: 'header = CardHeader("Database Cluster Health", "US-East Production")',
  },
  DataTable: {
    name: "DataTable",
    description: "Tabular display for SQL query results, inventories, and service listings.",
    props: [
      { name: "columns", type: "array", description: "Array of column header strings." },
      {
        name: "rows",
        type: "array",
        description: "Array of row arrays matching the column count.",
      },
      {
        name: "maxHeight",
        type: "number",
        description: "Max scroll height in pixels (default 320).",
        optional: true,
      },
    ],
    example:
      'table = DataTable(["Node", "Role", "Status"], [["db-01", "Primary", "Healthy"], ["db-02", "Replica", "Degraded"]])',
  },
  Stats: {
    name: "Stats",
    description: "Horizontal or grid layout of numeric key metrics / KPI stat cards.",
    props: [
      {
        name: "items",
        type: "array",
        description: "Array of Stat / StatItem component identifiers.",
      },
    ],
    example: "stats = Stats([stat1, stat2])",
  },
  Stat: {
    name: "Stat",
    description: "Single metric display card with label, value, and semantic status tone.",
    props: [
      { name: "label", type: "string", description: "Metric title/label." },
      {
        name: "value",
        type: "any",
        description: "Numeric or formatted value, e.g. 142 or '12.4ms'.",
      },
      {
        name: "tone",
        type: "string",
        description: "'normal' | 'good' | 'warning' | 'error'",
        optional: true,
      },
      { name: "hint", type: "string", description: "Secondary trend or caption.", optional: true },
    ],
    example: 'stat1 = Stat("Active Connections", 142, "normal", "+12% vs last hour")',
  },
  Callout: {
    name: "Callout",
    description: "Alert box highlighting essential alerts, warnings, or confirmations.",
    props: [
      { name: "text", type: "string", description: "Markdown body message." },
      {
        name: "tone",
        type: "string",
        description: "'info' | 'success' | 'warning' | 'error'",
        optional: true,
      },
      {
        name: "title",
        type: "string",
        description: "Optional bold callout title.",
        optional: true,
      },
    ],
    example:
      'alert = Callout("High I/O latency observed on db-02", "warning", "Storage Bottleneck")',
  },
  StatusBadge: {
    name: "StatusBadge",
    description: "Compact status pill indicating connectivity or health.",
    props: [
      { name: "label", type: "string", description: "Text inside badge, e.g. 'Connected'." },
      {
        name: "status",
        type: "string",
        description: "'healthy' | 'warning' | 'error' | 'inactive'",
        optional: true,
      },
    ],
    example: 'badge = StatusBadge("Healthy", "healthy")',
  },
  Actions: {
    name: "Actions",
    description: "Horizontal button bar for follow-up prompts and navigation.",
    props: [
      {
        name: "buttons",
        type: "array",
        description: "Array of ActionButton component identifiers.",
      },
    ],
    example: "actions = Actions([btn1, btn2])",
  },
  ActionButton: {
    name: "ActionButton",
    description: "Interactive button triggering @ToAssistant(...) or @Navigate(...).",
    props: [
      { name: "label", type: "string", description: "Button text." },
      {
        name: "action",
        type: "action",
        description: "@ToAssistant('prompt') or @Navigate('/path')",
      },
      {
        name: "variant",
        type: "string",
        description: "'primary' | 'secondary' | 'destructive'",
        optional: true,
      },
    ],
    example:
      'btn1 = ActionButton("Analyze Slow Queries", @ToAssistant("Analyze queries on db-02"), "primary")',
  },
  Form: {
    name: "Form",
    description: "Interactive form container for Human-In-The-Loop parameter gathering.",
    props: [
      { name: "title", type: "string", description: "Form header title." },
      {
        name: "fields",
        type: "array",
        description: "Array of FormInput, FormSelect, or FormSwitch components.",
      },
      {
        name: "submitLabel",
        type: "string",
        description: "Label for submission button (e.g. 'Run Migration').",
        optional: true,
      },
      {
        name: "actionPrompt",
        type: "string",
        description:
          "Template for prompt sent to assistant on submit, e.g. 'Execute migration with params: {params}'.",
        optional: true,
      },
    ],
    example:
      'form = Form("Restart Service Confirmation", [f1, f2], "Confirm Restart", "Restart service with options: {params}")',
  },
  FormInput: {
    name: "FormInput",
    description: "Text input field for user entry.",
    props: [
      {
        name: "name",
        type: "string",
        description: "Field key identifier in submitted parameters.",
      },
      { name: "label", type: "string", description: "Display label." },
      {
        name: "placeholder",
        type: "string",
        description: "Input placeholder text.",
        optional: true,
      },
      { name: "defaultValue", type: "string", description: "Initial value.", optional: true },
    ],
    example: 'f1 = FormInput("replicaId", "Target Replica ID", "e.g. db-02")',
  },
  FormSelect: {
    name: "FormSelect",
    description: "Dropdown selection for picking an option.",
    props: [
      { name: "name", type: "string", description: "Field key identifier." },
      { name: "label", type: "string", description: "Display label." },
      { name: "options", type: "array", description: "Array of selectable strings." },
      {
        name: "defaultValue",
        type: "string",
        description: "Initial selected option.",
        optional: true,
      },
    ],
    example: 'f2 = FormSelect("strategy", "Failover Strategy", ["Graceful", "Immediate"])',
  },
  FormSwitch: {
    name: "FormSwitch",
    description: "Boolean toggle switch.",
    props: [
      { name: "name", type: "string", description: "Field key identifier." },
      { name: "label", type: "string", description: "Display label." },
      {
        name: "defaultChecked",
        type: "boolean",
        description: "Initial checked state.",
        optional: true,
      },
    ],
    example: 'f3 = FormSwitch("force", "Force failover even if lag > 0", false)',
  },
  CodeBlock: {
    name: "CodeBlock",
    description: "Syntax-highlighted code container.",
    props: [
      { name: "code", type: "string", description: "Code source text." },
      {
        name: "language",
        type: "string",
        description: "Language tag, e.g. 'sql', 'json', 'python'.",
        optional: true,
      },
    ],
    example: 'code = CodeBlock("SELECT * FROM users WHERE active = true;", "sql")',
  },
};

export const testerOpenUILibrary = {
  components: TESTER_OPENUI_COMPONENTS,
  /**
   * Compiles the system instructions explaining OpenUI Lang grammar and allowed components.
   */
  prompt(): string {
    const lines = [
      "## OpenUI Lang Generative UI Instructions",
      "When responding with structured tables, dashboards, metric cards, or interactive forms, emit OpenUI Lang via present_openui or prompt_openui instead of verbose JSON or wide markdown tables.",
      "",
      "### Grammar Rules:",
      "- Every OpenUI script must define a `root` identifier, e.g. `root = Card([header, content])`.",
      "- Use flat assignments: `<id> = <ComponentName>(<arg1>, <arg2>, ...)`.",
      "- Positional arguments map directly to the component schema below.",
      "- Arrays use brackets `[...]` and can reference identifiers defined on other lines.",
      '- Actions use `@ToAssistant("user message text")` to resume conversation or `@Navigate("/path")` to open app pages.',
      "",
      "### Catalog of Available Components:",
    ];

    for (const comp of Object.values(TESTER_OPENUI_COMPONENTS)) {
      const argsDesc = comp.props
        .map((p) => `${p.name}${p.optional ? "?" : ""}: ${p.type}`)
        .join(", ");
      lines.push(`- **${comp.name}(${argsDesc})**: ${comp.description}`);
      if (comp.example) {
        lines.push(`  *Example:* \`${comp.example}\``);
      }
    }

    return lines.join("\n");
  },
};
