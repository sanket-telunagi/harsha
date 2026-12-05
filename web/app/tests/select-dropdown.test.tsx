import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import {
  computeSelectPosition,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../src/components/ui/select";

describe("Select dropdown positioning and portal readiness", () => {
  test("top-bar method and network route selectors open downward below trigger", () => {
    const methodPos = computeSelectPosition({
      rect: { top: 84, bottom: 124, left: 100, right: 210, width: 110 },
      viewportWidth: 1440,
      viewportHeight: 900,
      contentWidth: 130,
      contentHeight: 240,
      align: "start",
      side: "bottom",
    });

    expect(methodPos.placement).toBe("bottom");
    expect(methodPos.top).toBe(130);
    expect(methodPos.bottom).toBeUndefined();
    expect(methodPos.left).toBe(100);
    expect(methodPos.minWidth).toBe(110);

    const routePos = computeSelectPosition({
      rect: { top: 84, bottom: 124, left: 1180, right: 1300, width: 120 },
      viewportWidth: 1440,
      viewportHeight: 900,
      contentWidth: 280,
      contentHeight: 220,
      align: "end",
      side: "bottom",
    });

    expect(routePos.placement).toBe("bottom");
    expect(routePos.top).toBe(130);
    expect(routePos.right).toBe(140);
    expect(routePos.left).toBeUndefined();
  });

  test("auto side opens downward when below has ample room and flips upward near viewport bottom", () => {
    const autoTop = computeSelectPosition({
      rect: { top: 80, bottom: 120, left: 40, right: 160, width: 120 },
      viewportWidth: 1280,
      viewportHeight: 800,
      contentWidth: 200,
      contentHeight: 200,
      align: "start",
      side: "auto",
    });
    expect(autoTop.placement).toBe("bottom");

    const autoBottom = computeSelectPosition({
      rect: { top: 730, bottom: 770, left: 40, right: 160, width: 120 },
      viewportWidth: 1280,
      viewportHeight: 800,
      contentWidth: 200,
      contentHeight: 220,
      align: "start",
      side: "auto",
    });
    expect(autoBottom.placement).toBe("top");
    expect(autoBottom.bottom).toBe(76);
    expect(autoBottom.top).toBeUndefined();
  });

  test("renders Select safely during SSR with selected value", () => {
    const html = renderToString(
      <Select defaultValue="GET">
        <SelectTrigger>
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="start" side="bottom">
          <SelectItem value="GET">GET</SelectItem>
          <SelectItem value="POST">POST</SelectItem>
        </SelectContent>
      </Select>,
    );
    expect(html).toContain("GET");
    expect(html).toContain('role="combobox"');
    expect(html).toContain("max-w-[calc(100vw-16px)]");
  });

  test("SelectContent clamps full-width class to avoid expanding across the entire screen", () => {
    const html = renderToString(
      <Select defaultValue="k6">
        <SelectTrigger>
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="w-full">
          <SelectItem value="k6">k6</SelectItem>
          <SelectItem value="/usr/bin/k6">/usr/bin/k6</SelectItem>
        </SelectContent>
      </Select>,
    );
    // w-full should be stripped from the root listbox so it doesn't take 100vw
    const listboxMatch = html.match(/role="listbox"[^>]*class="([^"]*)"/);
    expect(listboxMatch).not.toBeNull();
    expect(listboxMatch?.[1]).not.toContain("w-full");
    expect(html).toContain("max-w-[calc(100vw-16px)]");
  });
});
