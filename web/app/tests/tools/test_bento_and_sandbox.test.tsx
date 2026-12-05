import { describe, expect, test } from "bun:test";
import React from "react";
import { renderToString } from "react-dom/server";
import type { CustomToolSummary } from "../../src/features/tools/api";
import { BentoToolsTab } from "../../src/features/tools/gallery/bento-tools-tab";
import { ToolModalRunner } from "../../src/features/tools/gallery/tool-modal-runner";

describe("Bento Dashboard & Multi-Launch Modes", () => {
  const sampleTools: CustomToolSummary[] = [
    {
      id: "tool_alpha",
      name: "Cluster Health Overview",
      description: "Real-time health statistics across multi-region services.",
      icon: "activity",
      visibility: "private",
      gridColSpan: 2,
      gridRowSpan: 2,
      defaultLaunchMode: "glance",
      canEdit: true,
      isOwner: true,
      createdAt: Date.now() - 3600000,
      updatedAt: Date.now(),
    },
    {
      id: "tool_beta",
      name: "Fast Query Explorer",
      description: "Quick diagnostic SQL query window.",
      icon: "database",
      visibility: "team",
      gridColSpan: 1,
      gridRowSpan: 1,
      defaultLaunchMode: "modal",
      canEdit: false,
      isOwner: false,
      createdAt: Date.now() - 7200000,
      updatedAt: Date.now(),
    },
    {
      id: "tool_gamma",
      name: "API Load Profiler",
      description: "Full-width system profiling monitor.",
      icon: "gauge",
      visibility: "public",
      gridColSpan: 4,
      gridRowSpan: 3,
      defaultLaunchMode: "new_tab",
      canEdit: true,
      isOwner: true,
      createdAt: Date.now() - 10000000,
      updatedAt: Date.now(),
    },
  ];

  test("BentoToolsTab renders cards with dynamic col and row spans", () => {
    const html = renderToString(
      <BentoToolsTab
        tools={sampleTools}
        isLoading={false}
        onRefresh={() => {}}
        onCreateOpen={() => {}}
        onLaunchModal={() => {}}
        onLaunchNewTab={() => {}}
      />,
    );

    expect(html).toContain('data-testid="bento-tools-grid"');
    expect(html).toContain('data-testid="bento-card-tool_alpha"');
    expect(html).toContain('data-testid="bento-card-tool_beta"');
    expect(html).toContain('data-testid="bento-card-tool_gamma"');

    // Tool Alpha: 2x2
    expect(html).toContain("2x2");
    expect(html).toContain("Cluster Health Overview");

    // Tool Beta: 1x1
    expect(html).toContain("1x1");
    expect(html).toContain("Fast Query Explorer");

    // Tool Gamma: 4x3
    expect(html).toContain("4x3");
    expect(html).toContain("API Load Profiler");

    // Quick launch action buttons
    expect(html).toContain('data-testid="bento-popup-tool_alpha"');
    expect(html).toContain('data-testid="bento-newtab-tool_alpha"');
    expect(html).toContain('data-testid="bento-edit-tool_alpha"');
  });

  test("BentoToolsTab renders empty state when no tools exist", () => {
    const html = renderToString(
      <BentoToolsTab
        tools={[]}
        isLoading={false}
        onRefresh={() => {}}
        onCreateOpen={() => {}}
        onLaunchModal={() => {}}
        onLaunchNewTab={() => {}}
      />,
    );

    expect(html).toContain('data-testid="bento-empty-state"');
    expect(html).toContain("No custom tools on the board");
    expect(html).toContain('data-testid="bento-create-empty-btn"');
  });

  test("ToolModalRunner renders null when toolId is not provided", () => {
    const html = renderToString(<ToolModalRunner toolId={null} onClose={() => {}} />);
    expect(html).toBe("");
  });

  test("ToolModalRunner renders dialog structure with controls when toolId is set", () => {
    const html = renderToString(<ToolModalRunner toolId="tool_alpha" onClose={() => {}} />);
    expect(html).toContain('data-testid="tool-modal-runner"');
    expect(html).toContain('data-testid="modal-open-newtab-btn"');
    expect(html).toContain('data-testid="modal-toggle-maximize-btn"');
    expect(html).toContain('data-testid="modal-close-btn"');
  });
});
