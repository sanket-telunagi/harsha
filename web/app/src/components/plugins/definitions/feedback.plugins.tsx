import { AlertCircle, AlertTriangle, CheckCircle2, Info } from "lucide-react";
import React from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Progress } from "@/components/ui/progress";
import type { UIComponentPlugin } from "../core/types";

export const alertPlugin: UIComponentPlugin = {
  id: "ui.alert",
  name: "Alert",
  category: "feedback",
  description:
    "Prominent contextual notification banner with status icons and semantic color variants.",
  version: "1.0.0",
  icon: "AlertCircle",
  component: Alert,
  subcomponents: {
    Title: AlertTitle,
    Description: AlertDescription,
  },
  schema: {
    properties: {
      variant: {
        name: "variant",
        type: "select",
        label: "Variant",
        defaultValue: "default",
        options: [
          { label: "Default", value: "default" },
          { label: "Destructive", value: "destructive" },
          { label: "Success", value: "success" },
          { label: "Warning", value: "warning" },
          { label: "Info", value: "info" },
        ],
      },
    },
  },
  examples: [
    {
      id: "alert-variants",
      title: "Contextual Alerts",
      description: "Warning and success notification banners.",
      code: `<div className="space-y-12 w-full max-w-md">
  <Alert variant="warning">
    <AlertTriangle />
    <AlertTitle>Connection Throttled</AlertTitle>
    <AlertDescription>Rate limit reached (950 / 1000 requests per minute).</AlertDescription>
  </Alert>
  <Alert variant="success">
    <CheckCircle2 />
    <AlertTitle>Schema Synchronized</AlertTitle>
    <AlertDescription>DuckDB catalog migrated to latest revision.</AlertDescription>
  </Alert>
</div>`,
      render: () => (
        <div className="space-y-12 w-full max-w-md">
          <Alert variant="warning">
            <AlertTriangle />
            <AlertTitle>Connection Throttled</AlertTitle>
            <AlertDescription>
              Rate limit reached (950 / 1000 requests per minute).
            </AlertDescription>
          </Alert>
          <Alert variant="success">
            <CheckCircle2 />
            <AlertTitle>Schema Synchronized</AlertTitle>
            <AlertDescription>DuckDB catalog migrated to latest revision.</AlertDescription>
          </Alert>
        </div>
      ),
    },
  ],
  tags: ["alert", "notification", "feedback", "banner"],
};

function ProgressInteractiveDemo() {
  const [val, setVal] = React.useState(68);
  return (
    <div className="w-full max-w-sm space-y-8">
      <div className="flex justify-between text-caption text-secondary">
        <span>Migration Progress</span>
        <span className="font-mono text-primary">{val}%</span>
      </div>
      <Progress value={val} />
    </div>
  );
}

export const progressPlugin: UIComponentPlugin = {
  id: "ui.progress",
  name: "Progress",
  category: "feedback",
  description: "Determinate loading and progress bar with animated transitions.",
  version: "1.0.0",
  icon: "Activity",
  component: Progress,
  schema: {
    properties: {
      value: { name: "value", type: "number", label: "Value (0-100)", defaultValue: 65 },
      max: { name: "max", type: "number", label: "Maximum", defaultValue: 100 },
    },
  },
  examples: [
    {
      id: "progress-interactive",
      title: "Interactive Progress Bar",
      description: "Progress indicator with dynamic status percentage.",
      code: `function ProgressDemo() {
  const [val, setVal] = React.useState(68);
  return (
    <div className="w-full max-w-sm space-y-8">
      <div className="flex justify-between text-caption text-secondary">
        <span>Migration Progress</span>
        <span className="font-mono text-primary">{val}%</span>
      </div>
      <Progress value={val} />
    </div>
  );
}`,
      render: () => <ProgressInteractiveDemo />,
    },
  ],
  tags: ["progress", "loading", "bar", "feedback"],
};

export const feedbackPlugins: UIComponentPlugin[] = [alertPlugin, progressPlugin];
