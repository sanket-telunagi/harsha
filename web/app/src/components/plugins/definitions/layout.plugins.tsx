import { ChevronsUpDown } from "lucide-react";
import React from "react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { UIComponentPlugin } from "../core/types";

export const cardPlugin: UIComponentPlugin = {
  id: "ui.card",
  name: "Card",
  category: "layout",
  description:
    "Standard container card with structured header, title, description, content, and action footer.",
  version: "1.0.0",
  icon: "Square",
  component: Card,
  subcomponents: {
    Header: CardHeader,
    Title: CardTitle,
    Description: CardDescription,
    Content: CardContent,
    Footer: CardFooter,
  },
  schema: {
    properties: {},
  },
  examples: [
    {
      id: "metric-card",
      title: "Interactive Metric Card",
      description: "Structured card with title, content metrics, and action footer.",
      code: `<Card className="w-full max-w-sm">
  <CardHeader>
    <CardTitle>Database Throughput</CardTitle>
    <CardDescription>Average queries processed per second</CardDescription>
  </CardHeader>
  <CardContent>
    <div className="text-heading font-mono font-bold text-primary">34,180 ops/s</div>
    <p className="text-caption text-emerald-600 mt-4">+12.4% from previous epoch</p>
  </CardContent>
  <CardFooter className="justify-between border-t border-line pt-12">
    <span className="text-caption text-secondary">Updated just now</span>
    <Button size="xs" variant="outline">View Metrics</Button>
  </CardFooter>
</Card>`,
      render: () => (
        <Card className="w-full max-w-sm">
          <CardHeader>
            <CardTitle>Database Throughput</CardTitle>
            <CardDescription>Average queries processed per second</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="text-heading font-mono font-bold text-primary">34,180 ops/s</div>
            <p className="text-caption text-emerald-600 mt-4">+12.4% from previous epoch</p>
          </CardContent>
          <CardFooter className="justify-between border-t border-line pt-12">
            <span className="text-caption text-secondary">Updated just now</span>
            <Button size="xs" variant="outline">
              View Metrics
            </Button>
          </CardFooter>
        </Card>
      ),
    },
  ],
  tags: ["card", "container", "layout", "panel"],
};

export const separatorPlugin: UIComponentPlugin = {
  id: "ui.separator",
  name: "Separator",
  category: "layout",
  description: "Horizontal and vertical dividers with semantic or decorative roles.",
  version: "1.0.0",
  icon: "Minus",
  component: Separator,
  schema: {
    properties: {
      orientation: {
        name: "orientation",
        type: "select",
        label: "Orientation",
        defaultValue: "horizontal",
        options: [
          { label: "Horizontal", value: "horizontal" },
          { label: "Vertical", value: "vertical" },
        ],
      },
    },
  },
  examples: [
    {
      id: "horizontal-and-vertical",
      title: "Dividers in Navigation Bar",
      description: "Clean separation of actions and groups.",
      code: `<div className="space-y-12">
  <div className="flex items-center gap-12 text-caption text-secondary">
    <span>Overview</span>
    <Separator orientation="vertical" className="h-16" />
    <span>Queries</span>
    <Separator orientation="vertical" className="h-16" />
    <span>Settings</span>
  </div>
  <Separator />
</div>`,
      render: () => (
        <div className="space-y-12">
          <div className="flex items-center gap-12 text-caption text-secondary">
            <span>Overview</span>
            <Separator orientation="vertical" className="h-16" />
            <span>Queries</span>
            <Separator orientation="vertical" className="h-16" />
            <span>Settings</span>
          </div>
          <Separator />
        </div>
      ),
    },
  ],
  tags: ["separator", "divider", "line", "rule"],
};

export const scrollAreaPlugin: UIComponentPlugin = {
  id: "ui.scroll-area",
  name: "ScrollArea",
  category: "layout",
  description: "Custom scrollable viewport with thin, theme-consistent scrollbar track.",
  version: "1.0.0",
  icon: "Sliders",
  component: ScrollArea,
  subcomponents: { ScrollBar },
  schema: {
    properties: {},
  },
  examples: [
    {
      id: "scrollable-list",
      title: "Scrollable Query Log",
      description: "Constrained height container with sleek scrollbar.",
      code: `<ScrollArea className="h-120 w-full max-w-sm rounded-control border border-line p-12">
  <div className="space-y-8">
    {Array.from({ length: 15 }).map((_, i) => (
      <div key={i} className="text-caption text-secondary pb-4 border-b border-line/40">
        SELECT * FROM logs WHERE trace_id = 't_{i}'
      </div>
    ))}
  </div>
</ScrollArea>`,
      render: () => (
        <ScrollArea className="h-120 w-full max-w-sm rounded-control border border-line p-12">
          <div className="space-y-8">
            {Array.from({ length: 15 }).map((_, i) => (
              <div
                key={i}
                className="text-caption text-secondary pb-4 border-b border-line/40 font-mono"
              >
                SELECT * FROM traces WHERE id = &apos;t_{i + 100}&apos;
              </div>
            ))}
          </div>
        </ScrollArea>
      ),
    },
  ],
  tags: ["scroll", "scroll-area", "viewport", "overflow"],
};

export const accordionPlugin: UIComponentPlugin = {
  id: "ui.accordion",
  name: "Accordion",
  category: "layout",
  description: "Expandable disclosures with smooth height transitions and chevron rotation.",
  version: "1.0.0",
  icon: "ListCollapse",
  component: Accordion,
  subcomponents: {
    Item: AccordionItem,
    Trigger: AccordionTrigger,
    Content: AccordionContent,
  },
  schema: {
    properties: {
      type: {
        name: "type",
        type: "select",
        label: "Expansion Type",
        defaultValue: "single",
        options: [
          { label: "Single", value: "single" },
          { label: "Multiple", value: "multiple" },
        ],
      },
    },
  },
  examples: [
    {
      id: "accordion-demo",
      title: "Collapsible Configuration Panels",
      description: "Interactive accordion group.",
      code: `<Accordion type="single" collapsible className="w-full max-w-sm">
  <AccordionItem value="item-1">
    <AccordionTrigger>Authentication Provider</AccordionTrigger>
    <AccordionContent>Configure OAuth2, SAML, and MFA parameters.</AccordionContent>
  </AccordionItem>
  <AccordionItem value="item-2">
    <AccordionTrigger>Connection Pooling</AccordionTrigger>
    <AccordionContent>Define maximum idle connections and timeout thresholds.</AccordionContent>
  </AccordionItem>
</Accordion>`,
      render: () => (
        <Accordion type="single" collapsible defaultValue="item-1" className="w-full max-w-sm">
          <AccordionItem value="item-1">
            <AccordionTrigger>Authentication Provider</AccordionTrigger>
            <AccordionContent>
              Configure OAuth2, SAML, and MFA parameters for enterprise teams.
            </AccordionContent>
          </AccordionItem>
          <AccordionItem value="item-2">
            <AccordionTrigger>Connection Pooling</AccordionTrigger>
            <AccordionContent>
              Define maximum idle connections, retry delays, and timeout thresholds.
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      ),
    },
  ],
  tags: ["accordion", "disclosure", "collapse", "expand"],
};

export const collapsiblePlugin: UIComponentPlugin = {
  id: "ui.collapsible",
  name: "Collapsible",
  category: "layout",
  description: "Simple standalone disclosure toggle for secondary information.",
  version: "1.0.0",
  icon: "ChevronsUpDown",
  component: Collapsible,
  subcomponents: {
    Trigger: CollapsibleTrigger,
    Content: CollapsibleContent,
  },
  schema: {
    properties: {
      defaultOpen: {
        name: "defaultOpen",
        type: "boolean",
        label: "Default Open",
        defaultValue: false,
      },
    },
  },
  examples: [
    {
      id: "collapsible-demo",
      title: "Collapsible Section",
      description: "Toggleable content block.",
      code: `<Collapsible defaultOpen className="w-full max-w-sm space-y-8 rounded-control border border-line p-12">
  <div className="flex items-center justify-between">
    <span className="text-label-strong text-primary">Advanced Flags</span>
    <CollapsibleTrigger className="p-4 rounded-control hover:bg-subtle">
      <ChevronsUpDown className="size-14 text-secondary" />
    </CollapsibleTrigger>
  </div>
  <CollapsibleContent className="text-caption text-secondary pt-8 border-t border-line">
    Experimental features and beta protocol flags are active.
  </CollapsibleContent>
</Collapsible>`,
      render: () => (
        <Collapsible
          defaultOpen
          className="w-full max-w-sm space-y-8 rounded-control border border-line p-12"
        >
          <div className="flex items-center justify-between">
            <span className="text-label-strong text-primary">Advanced Flags</span>
            <CollapsibleTrigger className="p-4 rounded-control hover:bg-subtle cursor-pointer">
              <ChevronsUpDown className="size-14 text-secondary" />
            </CollapsibleTrigger>
          </div>
          <CollapsibleContent className="text-caption text-secondary pt-8 border-t border-line">
            Experimental features and beta protocol flags are currently active for this workspace.
          </CollapsibleContent>
        </Collapsible>
      ),
    },
  ],
  tags: ["collapsible", "disclosure", "toggle"],
};

export const tabsPlugin: UIComponentPlugin = {
  id: "ui.tabs",
  name: "Tabs",
  category: "navigation",
  description: "Tabbed container supporting default pill and line bottom-border variants.",
  version: "1.0.0",
  icon: "Folder",
  component: Tabs,
  subcomponents: {
    List: TabsList,
    Trigger: TabsTrigger,
    Content: TabsContent,
  },
  schema: {
    properties: {
      defaultValue: {
        name: "defaultValue",
        type: "string",
        label: "Default Tab Value",
        defaultValue: "query",
      },
    },
  },
  examples: [
    {
      id: "tabs-demo",
      title: "Line Variant Tabs",
      description: "Bottom-bordered navigation tabs.",
      code: `<Tabs defaultValue="tab1" className="w-full max-w-sm">
  <TabsList variant="line">
    <TabsTrigger value="tab1" variant="line">Overview</TabsTrigger>
    <TabsTrigger value="tab2" variant="line">Analytics</TabsTrigger>
    <TabsTrigger value="tab3" variant="line">Logs</TabsTrigger>
  </TabsList>
  <TabsContent value="tab1" className="p-12 text-caption text-secondary">Overview content panel</TabsContent>
  <TabsContent value="tab2" className="p-12 text-caption text-secondary">Analytics charts</TabsContent>
  <TabsContent value="tab3" className="p-12 text-caption text-secondary">Recent server logs</TabsContent>
</Tabs>`,
      render: () => (
        <Tabs defaultValue="tab1" className="w-full max-w-sm">
          <TabsList variant="line">
            <TabsTrigger value="tab1">Overview</TabsTrigger>
            <TabsTrigger value="tab2">Analytics</TabsTrigger>
            <TabsTrigger value="tab3">Logs</TabsTrigger>
          </TabsList>
          <TabsContent value="tab1" className="p-12 text-caption text-secondary">
            Overview content panel
          </TabsContent>
          <TabsContent value="tab2" className="p-12 text-caption text-secondary">
            Analytics charts
          </TabsContent>
          <TabsContent value="tab3" className="p-12 text-caption text-secondary">
            Recent server logs
          </TabsContent>
        </Tabs>
      ),
    },
  ],
  tags: ["tabs", "navigation", "views"],
};

export const tablePlugin: UIComponentPlugin = {
  id: "ui.table",
  name: "Table",
  category: "data",
  description: "Standard HTML data table with theme borders, hover states, and captions.",
  version: "1.0.0",
  icon: "Table",
  component: Table,
  subcomponents: {
    Header: TableHeader,
    Body: TableBody,
    Row: TableRow,
    Head: TableHead,
    Cell: TableCell,
  },
  schema: {
    properties: {},
  },
  examples: [
    {
      id: "simple-table",
      title: "Database Connections Table",
      description: "Theme-styled tabular presentation.",
      code: `<Table>
  <TableHeader>
    <TableRow>
      <TableHead>Host</TableHead>
      <TableHead>Engine</TableHead>
      <TableHead>Status</TableHead>
    </TableRow>
  </TableHeader>
  <TableBody>
    <TableRow>
      <TableCell className="font-mono">db-prod-01</TableCell>
      <TableCell>PostgreSQL</TableCell>
      <TableCell className="text-emerald-600">Online</TableCell>
    </TableRow>
    <TableRow>
      <TableCell className="font-mono">db-analytics</TableCell>
      <TableCell>DuckDB</TableCell>
      <TableCell className="text-secondary">Standby</TableCell>
    </TableRow>
  </TableBody>
</Table>`,
      render: () => (
        <Table className="max-w-md border border-line rounded-control overflow-hidden">
          <TableHeader>
            <TableRow>
              <TableHead>Host</TableHead>
              <TableHead>Engine</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell className="font-mono text-primary">db-prod-01</TableCell>
              <TableCell>PostgreSQL</TableCell>
              <TableCell className="text-emerald-600 font-medium">Online</TableCell>
            </TableRow>
            <TableRow>
              <TableCell className="font-mono text-primary">db-analytics</TableCell>
              <TableCell>DuckDB</TableCell>
              <TableCell className="text-secondary">Standby</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      ),
    },
  ],
  tags: ["table", "grid", "data", "rows"],
};

export const layoutPlugins: UIComponentPlugin[] = [
  cardPlugin,
  separatorPlugin,
  scrollAreaPlugin,
  accordionPlugin,
  collapsiblePlugin,
  tabsPlugin,
  tablePlugin,
];
