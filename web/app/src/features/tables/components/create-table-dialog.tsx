import {
  Activity,
  Flag,
  Hash,
  Kanban,
  Plus,
  Sparkles,
  Table2,
} from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { SequenceSpec } from "../sequences-api";
import { createBlankTable } from "../storage";
import type { UserTable } from "../types";

export interface CreateTableDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sequences?: SequenceSpec[];
  onCreate: (table: UserTable) => void;
}

type TemplateType = "blank" | "sprint" | "sequence_orders" | "qa" | "flags" | "benchmarks";

export function CreateTableDialog({
  open,
  onOpenChange,
  sequences = [],
  onCreate,
}: CreateTableDialogProps) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [selectedTemplate, setSelectedTemplate] = useState<TemplateType>("blank");

  const handleCreate = () => {
    const now = new Date().toISOString();
    const id = `tbl_${Date.now()}`;
    let table: UserTable;

    if (selectedTemplate === "blank") {
      table = createBlankTable(name.trim() || "Untitled Database", description);
    } else if (selectedTemplate === "sprint") {
      table = {
        id,
        name: name.trim() || "Sprint Tasks & Roadmap",
        description: description || "Multi-view sprint board, table, and calendar tracker.",
        icon: "🚀",
        cover: "aurora",
        createdAt: now,
        updatedAt: now,
        columns: [
          { id: "col_title", name: "Task", type: "text", width: 260 },
          {
            id: "col_status",
            name: "Status",
            type: "status",
            width: 150,
            options: [
              { id: "st_1", label: "Not started", color: "gray", group: "todo" },
              { id: "st_2", label: "In progress", color: "blue", group: "in_progress" },
              { id: "st_3", label: "In review", color: "purple", group: "in_progress" },
              { id: "st_4", label: "Done", color: "green", group: "complete" },
            ],
          },
          {
            id: "col_priority",
            name: "Priority",
            type: "select",
            width: 120,
            options: [
              { id: "p1", label: "P0 Critical", color: "red" },
              { id: "p2", label: "P1 High", color: "orange" },
              { id: "p3", label: "P2 Normal", color: "blue" },
            ],
          },
          { id: "col_owner", name: "Assignee", type: "person", width: 150 },
          { id: "col_progress", name: "Completion", type: "progress", width: 150, config: { progressColor: "emerald" } },
          { id: "col_due", name: "Due Date", type: "date", width: 130 },
        ],
        rows: [],
        views: [
          { id: "v_board", name: "Board", type: "board", filters: [], sorts: [], hiddenColumnIds: [], groupByColumnId: "col_status" },
          { id: "v_table", name: "All Tasks", type: "table", filters: [], sorts: [], hiddenColumnIds: [] },
          { id: "v_cal", name: "Schedule", type: "calendar", filters: [], sorts: [], hiddenColumnIds: [], dateColumnId: "col_due" },
          { id: "v_doc", name: "Sprint Brief", type: "page", filters: [], sorts: [], hiddenColumnIds: [] },
        ],
        activeViewId: "v_board",
      };
    } else if (selectedTemplate === "sequence_orders") {
      const linkedSeq = sequences[0]?.name;
      table = {
        id,
        name: name.trim() || "Sequence-Backed Records",
        description: description || "Auto-allocated atomic IDs powered by Sequences & Number Pools.",
        icon: "⚡",
        cover: "ocean",
        createdAt: now,
        updatedAt: now,
        columns: [
          { id: "col_title", name: "Record Name", type: "text", width: 220 },
          {
            id: "col_seq",
            name: "Sequence ID",
            type: "sequence",
            width: 190,
            config: { sequenceName: linkedSeq, autoGenerate: true },
          },
          {
            id: "col_status",
            name: "Status",
            type: "status",
            width: 140,
            options: [
              { id: "s1", label: "Allocated", color: "blue", group: "in_progress" },
              { id: "s2", label: "Verified", color: "green", group: "complete" },
              { id: "s3", label: "Revoked", color: "red", group: "todo" },
            ],
          },
          { id: "col_env", name: "Tags", type: "multiSelect", width: 180, options: [{ id: "t1", label: "prod", color: "rose" }, { id: "t2", label: "staging", color: "amber" }] },
          { id: "col_date", name: "Issued At", type: "date", width: 130 },
        ],
        rows: [],
        views: [
          { id: "v_table", name: "All Allocations", type: "table", filters: [], sorts: [], hiddenColumnIds: [] },
          { id: "v_board", name: "By Status", type: "board", filters: [], sorts: [], hiddenColumnIds: [], groupByColumnId: "col_status" },
        ],
        activeViewId: "v_table",
      };
    } else if (selectedTemplate === "qa") {
      table = {
        id,
        name: name.trim() || "QA Test Matrix",
        description: description || "Test case execution tracking and flaky test monitoring.",
        icon: "🧪",
        cover: "forest",
        createdAt: now,
        updatedAt: now,
        columns: [
          { id: "c_case", name: "Test Case", type: "text", width: 240 },
          {
            id: "c_suite",
            name: "Suite",
            type: "select",
            width: 140,
            options: [
              { id: "s1", label: "Auth", color: "blue" },
              { id: "s2", label: "Billing", color: "purple" },
              { id: "s3", label: "Database", color: "orange" },
            ],
          },
          {
            id: "c_status",
            name: "Status",
            type: "status",
            width: 130,
            options: [
              { id: "st1", label: "Passed", color: "green", group: "complete" },
              { id: "st2", label: "Failed", color: "red", group: "todo" },
              { id: "st3", label: "Flaky", color: "yellow", group: "in_progress" },
            ],
          },
          { id: "c_auto", name: "Automated", type: "checkbox", width: 100 },
          { id: "c_duration", name: "Duration (ms)", type: "number", width: 130 },
          { id: "c_date", name: "Run Date", type: "date", width: 130 },
          {
            id: "c_tags",
            name: "Tags",
            type: "multiSelect",
            width: 200,
            options: [
              { id: "t1", label: "smoke", color: "blue" },
              { id: "t2", label: "regression", color: "purple" },
              { id: "t3", label: "p0", color: "red" },
            ],
          },
        ],
        rows: [],
        views: [
          { id: "v_table", name: "All Tests", type: "table", filters: [], sorts: [], hiddenColumnIds: [] },
          { id: "v_board", name: "By Status", type: "board", filters: [], sorts: [], hiddenColumnIds: [], groupByColumnId: "c_status" },
        ],
        activeViewId: "v_table",
      };
    } else if (selectedTemplate === "flags") {
      table = {
        id,
        name: name.trim() || "Feature Flags & Rollouts",
        description: description || "Feature rollouts and targeting rules.",
        icon: "🚩",
        cover: "lavender-dream",
        createdAt: now,
        updatedAt: now,
        columns: [
          { id: "c_key", name: "Flag Key", type: "text", width: 220 },
          {
            id: "c_env",
            name: "Environment",
            type: "select",
            width: 130,
            options: [
              { id: "e1", label: "Production", color: "red" },
              { id: "e2", label: "Staging", color: "amber" },
              { id: "e3", label: "Dev", color: "green" },
            ],
          },
          { id: "c_enabled", name: "Enabled", type: "checkbox", width: 90 },
          { id: "c_rollout", name: "Rollout %", type: "progress", width: 140, config: { progressColor: "indigo" } },
          { id: "c_owner", name: "Owner", type: "person", width: 150 },
          { id: "c_date", name: "Created", type: "date", width: 120 },
        ],
        rows: [],
        views: [{ id: "v_table", name: "All Flags", type: "table", filters: [], sorts: [], hiddenColumnIds: [] }],
        activeViewId: "v_table",
      };
    } else {
      table = {
        id,
        name: name.trim() || "API Benchmarks & SLA",
        description: description || "Microservice SLA metrics and latency measurements.",
        icon: "⚡",
        cover: "sunset",
        createdAt: now,
        updatedAt: now,
        columns: [
          { id: "c_endpoint", name: "Endpoint Path", type: "text", width: 240 },
          {
            id: "c_method",
            name: "Method",
            type: "select",
            width: 110,
            options: [
              { id: "m1", label: "GET", color: "blue" },
              { id: "m2", label: "POST", color: "green" },
              { id: "m3", label: "DELETE", color: "red" },
            ],
          },
          { id: "c_p95", name: "P95 (ms)", type: "number", width: 110 },
          { id: "c_p99", name: "P99 (ms)", type: "number", width: 110 },
          { id: "c_rating", name: "Health", type: "rating", width: 120 },
          { id: "c_slo", name: "SLO Met", type: "checkbox", width: 90 },
          { id: "c_date", name: "Bench Date", type: "date", width: 120 },
        ],
        rows: [],
        views: [
          { id: "v_table", name: "Benchmarks", type: "table", filters: [], sorts: [], hiddenColumnIds: [] },
          { id: "v_gallery", name: "Cards", type: "gallery", filters: [], sorts: [], hiddenColumnIds: [] },
        ],
        activeViewId: "v_table",
      };
    }

    onCreate(table);
    onOpenChange(false);
    setName("");
    setDescription("");
    setSelectedTemplate("blank");
  };

  const TEMPLATES: { id: TemplateType; label: string; desc: string; icon: React.ReactNode }[] = [
    {
      id: "blank",
      label: "Blank Database",
      desc: "Table, Board, and Calendar views ready to customize",
      icon: <Table2 className="size-15 text-secondary" />,
    },
    {
      id: "sprint",
      label: "Sprint & Tasks",
      desc: "Kanban board, progress bars, assignees, and schedule",
      icon: <Kanban className="size-15 text-purple-500" />,
    },
    {
      id: "sequence_orders",
      label: "Sequence-Backed IDs",
      desc: "Auto-allocating atomic IDs from your Sequence Pools",
      icon: <Hash className="size-15 text-sky-500" />,
    },
    {
      id: "qa",
      label: "QA Test Matrix",
      desc: "Suites, pass/fail statuses, durations, and tags",
      icon: <Activity className="size-15 text-emerald-500" />,
    },
    {
      id: "flags",
      label: "Feature Flags",
      desc: "Environment targeting, rollout %, and owners",
      icon: <Flag className="size-15 text-indigo-500" />,
    },
    {
      id: "benchmarks",
      label: "API Benchmarks",
      desc: "Endpoints, P95/P99 latency, star health & SLOs",
      icon: <Sparkles className="size-15 text-amber-500" />,
    },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[600px]">
        <DialogHeader>
          <DialogTitle>New Notion Database</DialogTitle>
          <DialogDescription>
            Start from a blank multi-view database or choose a tailored template.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-12 py-8">
          <div className="flex flex-col gap-4">
            <label className="text-caption font-medium text-secondary">Database Name</label>
            <input
              type="text"
              placeholder="e.g. Engineering Roadmap, Sequence Allocations"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="h-34 w-full rounded-md border border-line bg-canvas px-10 text-label text-primary outline-none focus:border-[#2383e2]"
              autoFocus
            />
          </div>

          <div className="flex flex-col gap-4">
            <label className="text-caption font-medium text-secondary">Description</label>
            <input
              type="text"
              placeholder="Optional subtitle shown under the database title"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="h-34 w-full rounded-md border border-line bg-canvas px-10 text-label text-primary outline-none focus:border-[#2383e2]"
            />
          </div>

          <div className="flex flex-col gap-6">
            <label className="text-caption font-medium text-secondary">Template</label>
            <div className="grid grid-cols-2 gap-8">
              {TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => setSelectedTemplate(tpl.id)}
                  className={`flex flex-col rounded-lg border p-10 text-left transition-[color,background-color,border-color,opacity,transform] cursor-pointer ${
                    selectedTemplate === tpl.id
                      ? "border-[#2383e2] bg-[#2383e2]/8 ring-1 ring-[#2383e2]/35"
                      : "border-line bg-canvas hover:bg-subtle/50"
                  }`}
                >
                  <div className="flex items-center gap-6 text-label font-semibold text-primary">
                    {tpl.icon}
                    <span>{tpl.label}</span>
                  </div>
                  <span className="mt-3 text-[11px] text-secondary leading-snug">{tpl.desc}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        <DialogFooter className="gap-6">
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button size="sm" onClick={handleCreate} className="bg-[#2383e2] text-white hover:bg-[#1b6ec2]">
            <Plus className="size-13" /> Create Database
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
