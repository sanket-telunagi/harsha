import { Bell, Bold, Italic, Sparkles, Underline, User } from "lucide-react";
import React from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input, Label, Textarea } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Toggle } from "@/components/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { UIComponentPlugin } from "../core/types";

export const buttonPlugin: UIComponentPlugin = {
  id: "ui.button",
  name: "Button",
  category: "primitive",
  description:
    "Interactive button supporting default, secondary, outline, ghost, destructive, and run variants across multiple sizes.",
  version: "1.0.0",
  icon: "SquarePlay",
  component: Button,
  schema: {
    properties: {
      variant: {
        name: "variant",
        type: "select",
        label: "Variant",
        defaultValue: "default",
        options: [
          { label: "Default", value: "default" },
          { label: "Secondary", value: "secondary" },
          { label: "Outline", value: "outline" },
          { label: "Ghost", value: "ghost" },
          { label: "Destructive", value: "destructive" },
          { label: "Run", value: "run" },
        ],
      },
      size: {
        name: "size",
        type: "select",
        label: "Size",
        defaultValue: "md",
        options: [
          { label: "Extra Small (xs)", value: "xs" },
          { label: "Small (sm)", value: "sm" },
          { label: "Medium (md)", value: "md" },
          { label: "Large (lg)", value: "lg" },
        ],
      },
      disabled: {
        name: "disabled",
        type: "boolean",
        label: "Disabled",
        defaultValue: false,
      },
    },
    defaultProps: {
      variant: "default",
      size: "md",
      children: "Button",
    },
  },
  examples: [
    {
      id: "variants",
      title: "Button Variants",
      description: "Standard visual variants conforming to design tokens.",
      code: `<div className="flex flex-wrap gap-8">
  <Button variant="default">Default</Button>
  <Button variant="secondary">Secondary</Button>
  <Button variant="outline">Outline</Button>
  <Button variant="ghost">Ghost</Button>
  <Button variant="destructive">Destructive</Button>
  <Button variant="run">Run Query</Button>
</div>`,
      render: () => (
        <div className="flex flex-wrap gap-8">
          <Button variant="default">Default</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="outline">Outline</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="destructive">Destructive</Button>
          <Button variant="run">Run Query</Button>
        </div>
      ),
    },
    {
      id: "sizes",
      title: "Button Sizes",
      description: "From compact data-grid buttons to large prominent actions.",
      code: `<div className="flex items-center gap-8">
  <Button size="xs">Extra Small</Button>
  <Button size="sm">Small</Button>
  <Button size="md">Medium</Button>
  <Button size="lg">Large</Button>
</div>`,
      render: () => (
        <div className="flex items-center gap-8">
          <Button size="xs">Extra Small</Button>
          <Button size="sm">Small</Button>
          <Button size="md">Medium</Button>
          <Button size="lg">Large</Button>
        </div>
      ),
    },
  ],
  tags: ["button", "action", "interactive", "clickable"],
};

export const badgePlugin: UIComponentPlugin = {
  id: "ui.badge",
  name: "Badge",
  category: "primitive",
  description: "Compact status and category indicator pills with semantic color variants.",
  version: "1.0.0",
  icon: "Tag",
  component: Badge,
  schema: {
    properties: {
      variant: {
        name: "variant",
        type: "select",
        label: "Variant",
        defaultValue: "default",
        options: [
          { label: "Default", value: "default" },
          { label: "Secondary", value: "secondary" },
          { label: "Outline", value: "outline" },
          { label: "Good (Green)", value: "good" },
          { label: "Warn (Yellow)", value: "warn" },
          { label: "Bad (Red)", value: "bad" },
          { label: "Info (Blue)", value: "info" },
          { label: "Purple", value: "purple" },
        ],
      },
    },
    defaultProps: {
      variant: "default",
      children: "Status",
    },
  },
  examples: [
    {
      id: "palette",
      title: "Badge Status Palette",
      description: "Visual indicator badges for database states, environments, and tags.",
      code: `<div className="flex flex-wrap gap-8">
  <Badge variant="default">Default</Badge>
  <Badge variant="secondary">Secondary</Badge>
  <Badge variant="outline">Outline</Badge>
  <Badge variant="good">Active</Badge>
  <Badge variant="warn">Warning</Badge>
  <Badge variant="bad">Critical</Badge>
  <Badge variant="info">Syncing</Badge>
  <Badge variant="purple">Experimental</Badge>
</div>`,
      render: () => (
        <div className="flex flex-wrap gap-8">
          <Badge variant="default">Default</Badge>
          <Badge variant="secondary">Secondary</Badge>
          <Badge variant="outline">Outline</Badge>
          <Badge variant="good">Active</Badge>
          <Badge variant="warn">Warning</Badge>
          <Badge variant="bad">Critical</Badge>
          <Badge variant="info">Syncing</Badge>
          <Badge variant="purple">Experimental</Badge>
        </div>
      ),
    },
  ],
  tags: ["badge", "pill", "status", "tag"],
};

export const inputPlugin: UIComponentPlugin = {
  id: "ui.input",
  name: "Input",
  category: "form",
  description:
    "Text input and textarea fields with focus rings, placeholder, and disabled styling.",
  version: "1.0.0",
  icon: "TextCursorInput",
  component: Input,
  subcomponents: { Textarea, Label },
  schema: {
    properties: {
      placeholder: {
        name: "placeholder",
        type: "string",
        label: "Placeholder",
        defaultValue: "Enter value...",
      },
      disabled: {
        name: "disabled",
        type: "boolean",
        label: "Disabled",
        defaultValue: false,
      },
    },
  },
  examples: [
    {
      id: "fields",
      title: "Inputs with Labels",
      description: "Standard text field and multiline textarea.",
      code: `<div className="grid w-full max-w-sm gap-12">
  <div className="grid gap-4">
    <Label htmlFor="demo-name">Endpoint URL</Label>
    <Input id="demo-name" placeholder="https://api.example.com/v1" />
  </div>
  <div className="grid gap-4">
    <Label htmlFor="demo-desc">Description</Label>
    <Textarea id="demo-desc" placeholder="Add descriptive notes..." rows={3} />
  </div>
</div>`,
      render: () => (
        <div className="grid w-full max-w-sm gap-12">
          <div className="grid gap-4">
            <Label htmlFor="demo-name">Endpoint URL</Label>
            <Input
              id="demo-name"
              placeholder="https://api.example.com/v1"
              defaultValue="https://api.example.com/v1"
            />
          </div>
          <div className="grid gap-4">
            <Label htmlFor="demo-desc">Description</Label>
            <Textarea
              id="demo-desc"
              placeholder="Add descriptive notes..."
              rows={3}
              defaultValue="Production database proxy endpoint."
            />
          </div>
        </div>
      ),
    },
  ],
  tags: ["input", "form", "text", "textarea", "field"],
};

export const switchPlugin: UIComponentPlugin = {
  id: "ui.switch",
  name: "Switch",
  category: "form",
  description: "Binary toggle switch for enabling/disabling features and preferences.",
  version: "1.0.0",
  icon: "ToggleLeft",
  component: Switch,
  schema: {
    properties: {
      defaultChecked: {
        name: "defaultChecked",
        type: "boolean",
        label: "Checked by default",
        defaultValue: false,
      },
      disabled: {
        name: "disabled",
        type: "boolean",
        label: "Disabled",
        defaultValue: false,
      },
    },
  },
  examples: [
    {
      id: "interactive-switch",
      title: "Feature Toggles",
      description: "Accessible toggle switch with state label.",
      code: `<div className="flex items-center gap-12">
  <Switch id="auto-sync" defaultChecked />
  <Label htmlFor="auto-sync">Enable real-time synchronization</Label>
</div>`,
      render: () => (
        <div className="flex items-center gap-12">
          <Switch id="auto-sync" defaultChecked />
          <Label htmlFor="auto-sync">Enable real-time synchronization</Label>
        </div>
      ),
    },
  ],
  tags: ["switch", "toggle", "form", "boolean"],
};

function SliderInteractiveDemo() {
  const [val, setVal] = React.useState([45]);
  return (
    <div className="w-full max-w-sm space-y-8">
      <div className="flex justify-between text-caption text-secondary">
        <span>Timeline Offset</span>
        <span className="font-mono text-primary">{val[0]}%</span>
      </div>
      <Slider value={val} onValueChange={setVal} max={100} step={1} />
    </div>
  );
}

export const sliderPlugin: UIComponentPlugin = {
  id: "ui.slider",
  name: "Slider",
  category: "form",
  description:
    "Continuous and stepped range scrubber slider supporting drag scrubbing and keyboard navigation.",
  version: "1.0.0",
  icon: "SlidersHorizontal",
  component: Slider,
  schema: {
    properties: {
      min: { name: "min", type: "number", label: "Minimum", defaultValue: 0 },
      max: { name: "max", type: "number", label: "Maximum", defaultValue: 100 },
      step: { name: "step", type: "number", label: "Step", defaultValue: 1 },
      disabled: { name: "disabled", type: "boolean", label: "Disabled", defaultValue: false },
    },
  },
  examples: [
    {
      id: "range-slider",
      title: "Interactive Range Slider",
      description: "Scrubber slider with live reactive value readout.",
      code: `function SliderDemo() {
  const [val, setVal] = React.useState([45]);
  return (
    <div className="w-full max-w-sm space-y-8">
      <div className="flex justify-between text-caption text-secondary">
        <span>Timeline Offset</span>
        <span className="font-mono text-primary">{val[0]}%</span>
      </div>
      <Slider value={val} onValueChange={setVal} max={100} step={1} />
    </div>
  );
}`,
      render: () => <SliderInteractiveDemo />,
    },
  ],
  tags: ["slider", "range", "scrubber", "form"],
};

export const checkboxPlugin: UIComponentPlugin = {
  id: "ui.checkbox",
  name: "Checkbox",
  category: "form",
  description: "Accessible multi-state checkbox with checkmark and minus indicators.",
  version: "1.0.0",
  icon: "CheckSquare",
  component: Checkbox,
  schema: {
    properties: {
      defaultChecked: {
        name: "defaultChecked",
        type: "boolean",
        label: "Default Checked",
        defaultValue: false,
      },
      disabled: {
        name: "disabled",
        type: "boolean",
        label: "Disabled",
        defaultValue: false,
      },
    },
  },
  examples: [
    {
      id: "checkbox-states",
      title: "Checkbox States",
      description: "Checked, unchecked, indeterminate, and disabled variations.",
      code: `<div className="flex flex-col gap-8">
  <div className="flex items-center gap-8">
    <Checkbox id="c1" defaultChecked />
    <Label htmlFor="c1">Include system schemas</Label>
  </div>
  <div className="flex items-center gap-8">
    <Checkbox id="c2" checked="indeterminate" />
    <Label htmlFor="c2">Partial selection</Label>
  </div>
  <div className="flex items-center gap-8">
    <Checkbox id="c3" disabled />
    <Label htmlFor="c3" className="opacity-50">Locked permission</Label>
  </div>
</div>`,
      render: () => (
        <div className="flex flex-col gap-8">
          <div className="flex items-center gap-8">
            <Checkbox id="c1" defaultChecked />
            <Label htmlFor="c1">Include system schemas</Label>
          </div>
          <div className="flex items-center gap-8">
            <Checkbox id="c2" checked="indeterminate" />
            <Label htmlFor="c2">Partial selection</Label>
          </div>
          <div className="flex items-center gap-8">
            <Checkbox id="c3" disabled />
            <Label htmlFor="c3" className="opacity-50">
              Locked permission
            </Label>
          </div>
        </div>
      ),
    },
  ],
  tags: ["checkbox", "check", "form", "selection"],
};

export const avatarPlugin: UIComponentPlugin = {
  id: "ui.avatar",
  name: "Avatar",
  category: "primitive",
  description:
    "User and entity profile avatar supporting images, initials fallback, and responsive sizing.",
  version: "1.0.0",
  icon: "CircleUser",
  component: Avatar,
  subcomponents: { Image: AvatarImage, Fallback: AvatarFallback },
  schema: {
    properties: {
      size: {
        name: "size",
        type: "select",
        label: "Size",
        defaultValue: "md",
        options: [
          { label: "XS (20px)", value: "xs" },
          { label: "SM (28px)", value: "sm" },
          { label: "MD (36px)", value: "md" },
          { label: "LG (44px)", value: "lg" },
          { label: "XL (56px)", value: "xl" },
        ],
      },
    },
  },
  examples: [
    {
      id: "avatar-sizes",
      title: "Avatar Sizes & Fallbacks",
      description: "Initials fallback and image rendering.",
      code: `<div className="flex items-center gap-12">
  <Avatar size="sm">
    <AvatarFallback>JD</AvatarFallback>
  </Avatar>
  <Avatar size="md">
    <AvatarFallback>AL</AvatarFallback>
  </Avatar>
  <Avatar size="lg">
    <AvatarFallback>TR</AvatarFallback>
  </Avatar>
</div>`,
      render: () => (
        <div className="flex items-center gap-12">
          <Avatar size="sm">
            <AvatarFallback>JD</AvatarFallback>
          </Avatar>
          <Avatar size="md">
            <AvatarFallback>AL</AvatarFallback>
          </Avatar>
          <Avatar size="lg">
            <AvatarFallback>TR</AvatarFallback>
          </Avatar>
        </div>
      ),
    },
  ],
  tags: ["avatar", "user", "profile", "image"],
};

export const skeletonPlugin: UIComponentPlugin = {
  id: "ui.skeleton",
  name: "Skeleton",
  category: "feedback",
  description: "Animated shimmer loading placeholders for cards, tables, and typography.",
  version: "1.0.0",
  icon: "Loader",
  component: Skeleton,
  schema: {
    properties: {},
  },
  examples: [
    {
      id: "card-skeleton",
      title: "Loading Card Skeleton",
      description: "Placeholder simulating an entity card during query loading.",
      code: `<div className="flex items-center gap-16 rounded-control border border-line p-16 w-full max-w-sm">
  <Skeleton className="size-40 rounded-full" />
  <div className="space-y-8 flex-1">
    <Skeleton className="h-14 w-3/4" />
    <Skeleton className="h-10 w-1/2" />
  </div>
</div>`,
      render: () => (
        <div className="flex items-center gap-16 rounded-control border border-line p-16 w-full max-w-sm">
          <Skeleton className="size-40 rounded-full" />
          <div className="space-y-8 flex-1">
            <Skeleton className="h-14 w-3/4" />
            <Skeleton className="h-10 w-1/2" />
          </div>
        </div>
      ),
    },
  ],
  tags: ["skeleton", "loading", "shimmer", "placeholder"],
};

export const togglePlugin: UIComponentPlugin = {
  id: "ui.toggle",
  name: "Toggle",
  category: "primitive",
  description: "2-state pressable button for toggling formatting or view modes.",
  version: "1.0.0",
  icon: "ToggleRight",
  component: Toggle,
  schema: {
    properties: {
      variant: {
        name: "variant",
        type: "select",
        label: "Variant",
        defaultValue: "default",
        options: [
          { label: "Default", value: "default" },
          { label: "Outline", value: "outline" },
        ],
      },
    },
  },
  examples: [
    {
      id: "toggle-demo",
      title: "Formatting Toggles",
      description: "Pressable toggle buttons with icons.",
      code: `<div className="flex gap-4">
  <Toggle aria-label="Toggle bold" defaultPressed>
    <Bold className="size-14" />
  </Toggle>
  <Toggle aria-label="Toggle italic">
    <Italic className="size-14" />
  </Toggle>
</div>`,
      render: () => (
        <div className="flex gap-4">
          <Toggle aria-label="Toggle bold" defaultPressed>
            <Bold className="size-14" />
          </Toggle>
          <Toggle aria-label="Toggle italic">
            <Italic className="size-14" />
          </Toggle>
        </div>
      ),
    },
  ],
  tags: ["toggle", "button", "format"],
};

export const toggleGroupPlugin: UIComponentPlugin = {
  id: "ui.toggle-group",
  name: "ToggleGroup",
  category: "form",
  description: "Segmented multi-item switcher supporting single and multiple selection modes.",
  version: "1.0.0",
  icon: "Layers",
  component: ToggleGroup as any,
  subcomponents: { Item: ToggleGroupItem },
  schema: {
    properties: {
      type: {
        name: "type",
        type: "select",
        label: "Selection Mode",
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
      id: "time-format-switcher",
      title: "Time Format Switcher (12h / 24h)",
      description: "Segmented control for toggling between 12-hour and 24-hour clocks.",
      code: `<ToggleGroup type="single" defaultValue="24h" variant="outline">
  <ToggleGroupItem value="12h">12-Hour</ToggleGroupItem>
  <ToggleGroupItem value="24h">24-Hour</ToggleGroupItem>
</ToggleGroup>`,
      render: () => (
        <ToggleGroup type="single" defaultValue="24h" variant="outline">
          <ToggleGroupItem value="12h">12-Hour</ToggleGroupItem>
          <ToggleGroupItem value="24h">24-Hour</ToggleGroupItem>
        </ToggleGroup>
      ),
    },
  ],
  tags: ["toggle-group", "segmented", "switch", "radio"],
};

export const primitivePlugins: UIComponentPlugin[] = [
  buttonPlugin,
  badgePlugin,
  inputPlugin,
  switchPlugin,
  sliderPlugin,
  checkboxPlugin,
  avatarPlugin,
  skeletonPlugin,
  togglePlugin,
  toggleGroupPlugin,
];
