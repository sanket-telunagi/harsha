import { HelpCircle, Info, Menu, MoreVertical, Sliders } from "lucide-react";
import React from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { UIComponentPlugin } from "../core/types";

export const tooltipPlugin: UIComponentPlugin = {
  id: "ui.tooltip",
  name: "Tooltip",
  category: "overlay",
  description:
    "Lightweight hover tooltip with micro-delay, portal rendering, and directional indicators.",
  version: "1.0.0",
  icon: "MessageSquare",
  component: Tooltip,
  subcomponents: {
    Provider: TooltipProvider,
    Trigger: TooltipTrigger,
    Content: TooltipContent,
  },
  schema: {
    properties: {
      delayDuration: {
        name: "delayDuration",
        type: "number",
        label: "Delay (ms)",
        defaultValue: 200,
      },
    },
  },
  examples: [
    {
      id: "tooltip-demo",
      title: "Contextual Tooltip",
      description: "Hover over the button to view contextual explanation.",
      code: `<TooltipProvider>
  <Tooltip>
    <TooltipTrigger asChild>
      <Button variant="outline" size="sm">
        <HelpCircle className="size-14 mr-6" /> Hover for info
      </Button>
    </TooltipTrigger>
    <TooltipContent side="top">
      Executes query in read-only sandbox mode.
    </TooltipContent>
  </Tooltip>
</TooltipProvider>`,
      render: () => (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="outline" size="sm">
                <HelpCircle className="size-14 mr-6" /> Hover for info
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">Executes query in read-only sandbox mode.</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      ),
    },
  ],
  tags: ["tooltip", "hint", "overlay", "hover"],
};

export const popoverPlugin: UIComponentPlugin = {
  id: "ui.popover",
  name: "Popover",
  category: "overlay",
  description:
    "Floating contextual anchor popover used for filters, options, and rich interactive panels.",
  version: "1.0.0",
  icon: "PanelTopOpen",
  component: Popover,
  subcomponents: {
    Trigger: PopoverTrigger,
    Content: PopoverContent,
  },
  schema: {
    properties: {},
  },
  examples: [
    {
      id: "filter-popover",
      title: "Interactive Filter Popover",
      description: "Click to open floating options card.",
      code: `<Popover>
  <PopoverTrigger asChild>
    <Button variant="outline" size="sm">
      <Sliders className="size-14 mr-6" /> Filter Settings
    </Button>
  </PopoverTrigger>
  <PopoverContent align="start" className="w-80 space-y-12">
    <h4 className="text-label-strong font-medium text-primary">Data Filter</h4>
    <p className="text-caption text-secondary">
      Filter rows by timestamp, latency, or status flags.
    </p>
    <div className="pt-8 border-t border-line flex justify-end">
      <Button size="xs">Apply Filters</Button>
    </div>
  </PopoverContent>
</Popover>`,
      render: () => (
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline" size="sm">
              <Sliders className="size-14 mr-6" /> Filter Settings
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-80 space-y-12">
            <h4 className="text-label-strong font-medium text-primary">Data Filter</h4>
            <p className="text-caption text-secondary">
              Filter rows by timestamp, latency, or status flags.
            </p>
            <div className="pt-8 border-t border-line flex justify-end">
              <Button size="xs">Apply Filters</Button>
            </div>
          </PopoverContent>
        </Popover>
      ),
    },
  ],
  tags: ["popover", "floating", "overlay", "anchor"],
};

export const alertDialogPlugin: UIComponentPlugin = {
  id: "ui.alert-dialog",
  name: "AlertDialog",
  category: "overlay",
  description:
    "Modal confirmation dialog with backdrop blur, keyboard escape, and confirm/cancel actions.",
  version: "1.0.0",
  icon: "AlertOctagon",
  component: AlertDialog,
  subcomponents: {
    Trigger: AlertDialogTrigger,
    Content: AlertDialogContent,
    Header: AlertDialogHeader,
    Title: AlertDialogTitle,
    Description: AlertDialogDescription,
    Footer: AlertDialogFooter,
    Action: AlertDialogAction,
    Cancel: AlertDialogCancel,
  },
  schema: {
    properties: {},
  },
  examples: [
    {
      id: "confirmation-modal",
      title: "Destructive Confirmation Modal",
      description: "AlertDialog preventing accidental data drops.",
      code: `<AlertDialog>
  <AlertDialogTrigger asChild>
    <Button variant="destructive" size="sm">Drop Table</Button>
  </AlertDialogTrigger>
  <AlertDialogContent>
    <AlertDialogHeader>
      <AlertDialogTitle>Are you absolutely sure?</AlertDialogTitle>
      <AlertDialogDescription>
        This action cannot be undone. This will permanently delete the selected database table and remove all cached parquet replicas.
      </AlertDialogDescription>
    </AlertDialogHeader>
    <AlertDialogFooter>
      <AlertDialogCancel>Cancel</AlertDialogCancel>
      <AlertDialogAction className="bg-[#B42318] hover:bg-[#912018]">Drop Table</AlertDialogAction>
    </AlertDialogFooter>
  </AlertDialogContent>
</AlertDialog>`,
      render: () => (
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="destructive" size="sm">
              Drop Table
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Are you absolutely sure?</AlertDialogTitle>
              <AlertDialogDescription>
                This action cannot be undone. This will permanently delete the selected database
                table and remove all cached parquet replicas.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction className="bg-[#B42318] hover:bg-[#912018]">
                Drop Table
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ),
    },
  ],
  tags: ["alert-dialog", "modal", "dialog", "confirmation"],
};

export const sheetPlugin: UIComponentPlugin = {
  id: "ui.sheet",
  name: "Sheet",
  category: "overlay",
  description:
    "Sliding drawer panels extending from top, bottom, left, or right edges of the screen.",
  version: "1.0.0",
  icon: "PanelRight",
  component: Sheet,
  subcomponents: {
    Trigger: SheetTrigger,
    Content: SheetContent,
    Header: SheetHeader,
    Title: SheetTitle,
    Description: SheetDescription,
    Footer: SheetFooter,
    Close: SheetClose,
  },
  schema: {
    properties: {},
  },
  examples: [
    {
      id: "drawer-demo",
      title: "Right Sidebar Drawer",
      description: "Slide-in drawer containing workspace details.",
      code: `<Sheet>
  <SheetTrigger asChild>
    <Button variant="outline" size="sm">
      <Menu className="size-14 mr-6" /> Open Details Drawer
    </Button>
  </SheetTrigger>
  <SheetContent side="right">
    <SheetHeader>
      <SheetTitle>Connection Details</SheetTitle>
      <SheetDescription>Inspect active network sockets and metrics.</SheetDescription>
    </SheetHeader>
    <div className="py-24 text-caption text-secondary">
      WebSocket protocol active on port 5173.
    </div>
    <SheetFooter>
      <SheetClose asChild>
        <Button variant="secondary" size="sm">Close Panel</Button>
      </SheetClose>
    </SheetFooter>
  </SheetContent>
</Sheet>`,
      render: () => (
        <Sheet>
          <SheetTrigger asChild>
            <Button variant="outline" size="sm">
              <Menu className="size-14 mr-6" /> Open Details Drawer
            </Button>
          </SheetTrigger>
          <SheetContent side="right">
            <SheetHeader>
              <SheetTitle>Connection Details</SheetTitle>
              <SheetDescription>Inspect active network sockets and metrics.</SheetDescription>
            </SheetHeader>
            <div className="py-24 text-caption text-secondary">
              WebSocket protocol active on port 5173.
            </div>
            <SheetFooter>
              <SheetClose asChild>
                <Button variant="secondary" size="sm">
                  Close Panel
                </Button>
              </SheetClose>
            </SheetFooter>
          </SheetContent>
        </Sheet>
      ),
    },
  ],
  tags: ["sheet", "drawer", "sidebar", "overlay"],
};

export const dropdownMenuPlugin: UIComponentPlugin = {
  id: "ui.dropdown-menu",
  name: "DropdownMenu",
  category: "overlay",
  description: "Nested action menus with keyboard navigation, items, separators, and shortcuts.",
  version: "1.0.0",
  icon: "Menu",
  component: DropdownMenu,
  subcomponents: {
    Trigger: DropdownMenuTrigger,
    Content: DropdownMenuContent,
    Item: DropdownMenuItem,
    Label: DropdownMenuLabel,
    Separator: DropdownMenuSeparator,
  },
  schema: {
    properties: {},
  },
  examples: [
    {
      id: "dropdown-actions",
      title: "Action Menu",
      description: "Dropdown menu with actions and separators.",
      code: `<DropdownMenu>
  <DropdownMenuTrigger asChild>
    <Button variant="outline" size="sm">
      <MoreVertical className="size-14" /> Options
    </Button>
  </DropdownMenuTrigger>
  <DropdownMenuContent>
    <DropdownMenuLabel>Record Actions</DropdownMenuLabel>
    <DropdownMenuItem>Copy SQL Literal</DropdownMenuItem>
    <DropdownMenuItem>Export JSON</DropdownMenuItem>
    <DropdownMenuSeparator />
    <DropdownMenuItem className="text-line-error">Delete Record</DropdownMenuItem>
  </DropdownMenuContent>
</DropdownMenu>`,
      render: () => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm">
              <MoreVertical className="size-14 mr-4" /> Options
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuLabel>Record Actions</DropdownMenuLabel>
            <DropdownMenuItem>Copy SQL Literal</DropdownMenuItem>
            <DropdownMenuItem>Export JSON</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-line-error">Delete Record</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ],
  tags: ["dropdown", "menu", "context-menu", "overlay"],
};

export const overlayPlugins: UIComponentPlugin[] = [
  tooltipPlugin,
  popoverPlugin,
  alertDialogPlugin,
  sheetPlugin,
  dropdownMenuPlugin,
];
