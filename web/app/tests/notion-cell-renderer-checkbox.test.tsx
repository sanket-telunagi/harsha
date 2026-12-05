import { describe, expect, it } from "bun:test";
import { renderToString } from "react-dom/server";
import { NotionCellRenderer } from "../src/features/tables/components/notion-cell-renderer";

describe("Notion checkbox cells", () => {
  const column = { id: "verified", name: "Verified", type: "checkbox" as const };

  it("renders a checked visual state when the cell value is true", () => {
    const html = renderToString(
      <NotionCellRenderer column={column} rowId="row-1" value={true} />,
    );

    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('data-state="checked"');
    expect(html).toContain("<svg");
  });

  it("renders an unchecked visual state when the cell value is false", () => {
    const html = renderToString(
      <NotionCellRenderer column={column} rowId="row-1" value={false} />,
    );

    expect(html).toContain('aria-checked="false"');
    expect(html).toContain('data-state="unchecked"');
    expect(html).not.toContain("<svg");
  });
});
