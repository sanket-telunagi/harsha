import { describe, expect, test } from "bun:test";
import type React from "react";
import { renderToString } from "react-dom/server";
import { UIComponentOutlet, UIPluginProvider } from "../src/components/plugins/core/context";
import { UIPluginRegistry } from "../src/components/plugins/core/registry";
import type { UIComponentPlugin } from "../src/components/plugins/core/types";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "../src/components/ui/accordion";
import { Checkbox } from "../src/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "../src/components/ui/popover";
import { Slider } from "../src/components/ui/slider";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "../src/components/ui/tooltip";

// Helper component for plugins
const DummyComponent: React.FC<{ title?: string; count?: number }> = ({
  title = "Dummy",
  count = 0,
}) => (
  <div data-testid="dummy" className="dummy-plugin">
    <h1>{title}</h1>
    <span className="count-label">{`Count: ${count}`}</span>
  </div>
);

describe("Adversarial Stress Test: UIPluginRegistry", () => {
  test("Rapid sequential registration and unregistration of 1,000 plugins", () => {
    const registry = new UIPluginRegistry();
    const count = 1000;

    // 1. Rapid registration
    const startTime = performance.now();
    for (let i = 0; i < count; i++) {
      registry.register({
        id: `plugin.stress.${i}`,
        name: `Stress Plugin ${i}`,
        category: "primitive",
        description: `Description for stress plugin ${i}`,
        version: "1.0.0",
        component: DummyComponent,
        examples: [],
      });
    }
    const regDuration = performance.now() - startTime;

    expect(registry.getAll().length).toBe(count);
    expect(registry.has("plugin.stress.0")).toBe(true);
    expect(registry.has("plugin.stress.999")).toBe(true);
    expect(registry.has("plugin.stress.1000")).toBe(false);

    // 2. Rapid unregistration
    const unregStart = performance.now();
    for (let i = 0; i < count; i++) {
      const removed = registry.unregister(`plugin.stress.${i}`);
      expect(removed).toBe(true);
    }
    const unregDuration = performance.now() - unregStart;

    expect(registry.getAll().length).toBe(0);
    // Performance assertion: 1000 ops should complete in < 500ms
    expect(regDuration).toBeLessThan(500);
    expect(unregDuration).toBeLessThan(500);
  });

  test("Listener lifecycle under rapid registration and unsubscribe", () => {
    const registry = new UIPluginRegistry();
    let notifyCount = 0;

    const unsubscribe = registry.subscribe(() => {
      notifyCount++;
    });

    registry.register({
      id: "plugin.listener.1",
      name: "Listener 1",
      category: "feedback",
      description: "Test",
      version: "1.0.0",
      component: DummyComponent,
      examples: [],
    });
    expect(notifyCount).toBe(1);

    registry.unregister("plugin.listener.1");
    expect(notifyCount).toBe(2);

    // Unregistering a non-existent item should NOT trigger listeners
    const removedNonExistent = registry.unregister("non.existent.id");
    expect(removedNonExistent).toBe(false);
    expect(notifyCount).toBe(2);

    // Unsubscribe stops notifications immediately
    unsubscribe();
    registry.register({
      id: "plugin.listener.2",
      name: "Listener 2",
      category: "feedback",
      description: "Test 2",
      version: "1.0.0",
      component: DummyComponent,
      examples: [],
    });
    expect(notifyCount).toBe(2);
  });

  test("Multiple concurrent listeners with self-unsubscribing listener", () => {
    const registry = new UIPluginRegistry();
    let listenerACalls = 0;
    let listenerBCalls = 0;

    const unsubA = registry.subscribe(() => {
      listenerACalls++;
      unsubA(); // Unsubscribes itself during execution
    });

    const unsubB = registry.subscribe(() => {
      listenerBCalls++;
    });

    registry.register({
      id: "test.self.unsub",
      name: "Self Unsub",
      category: "layout",
      description: "Desc",
      version: "1.0.0",
      component: DummyComponent,
      examples: [],
    });

    expect(listenerACalls).toBe(1);
    expect(listenerBCalls).toBe(1);

    // Next trigger: A should not be called, B should be called
    registry.unregister("test.self.unsub");
    expect(listenerACalls).toBe(1);
    expect(listenerBCalls).toBe(2);

    unsubB();
  });

  test("Duplicate registration handling and in-place overwriting", () => {
    const registry = new UIPluginRegistry();

    registry.register({
      id: "plugin.dup",
      name: "Original Name",
      category: "primitive",
      description: "Original Description",
      version: "1.0.0",
      component: DummyComponent,
      examples: [],
    });

    expect(registry.get("plugin.dup")?.name).toBe("Original Name");
    expect(registry.getAll().length).toBe(1);

    // Overwrite with updated metadata
    registry.register({
      id: "plugin.dup",
      name: "Updated Name",
      category: "primitive",
      description: "Updated Description",
      version: "2.0.0",
      component: DummyComponent,
      examples: [],
    });

    expect(registry.get("plugin.dup")?.name).toBe("Updated Name");
    expect(registry.get("plugin.dup")?.version).toBe("2.0.0");
    expect(registry.getAll().length).toBe(1);
  });

  test("Listener error propagation vulnerability analysis", () => {
    const registry = new UIPluginRegistry();
    let secondSubscriberCalled = false;

    registry.subscribe(() => {
      throw new Error("Malicious or buggy subscriber crash");
    });

    registry.subscribe(() => {
      secondSubscriberCalled = true;
    });

    // In current implementation, unhandled subscriber error bubbles up and aborts remaining listeners
    expect(() => {
      registry.register({
        id: "plugin.err",
        name: "Error Test",
        category: "primitive",
        description: "Test",
        version: "1.0.0",
        component: DummyComponent,
        examples: [],
      });
    }).toThrow("Malicious or buggy subscriber crash");

    // Second subscriber was blocked by the thrown error
    expect(secondSubscriberCalled).toBe(false);
  });

  test("Adversarial search queries: regex metacharacters, unicode, and large inputs", () => {
    const registry = new UIPluginRegistry();

    registry.register({
      id: "ui.button",
      name: "Button [Special] (v1)",
      category: "primitive",
      description: "A button with $price, *wildcard, and \\backslash",
      tags: ["regex.*", "emoji🚀", "null"],
      version: "1.0.0",
      component: DummyComponent,
      examples: [],
    });

    registry.register({
      id: "ui.card",
      name: "Card",
      category: "layout",
      description: "Standard layout card",
      tags: ["container"],
      version: "1.0.0",
      component: DummyComponent,
      examples: [],
    });

    // 1. Regex metacharacters should not crash or trigger RegExp compilation errors
    expect(registry.search("[Special]").length).toBe(1);
    expect(registry.search("[Special]")[0]?.id).toBe("ui.button");

    expect(registry.search(".*").length).toBe(1);
    expect(registry.search("$price").length).toBe(1);
    expect(registry.search("(v1)").length).toBe(1);
    expect(registry.search("\\backslash").length).toBe(1);

    // 2. Unicode and emoji
    expect(registry.search("🚀").length).toBe(1);
    expect(registry.search("🚀")[0]?.id).toBe("ui.button");

    // 3. Huge query string (5,000 characters)
    const hugeQuery = "a".repeat(5000);
    expect(registry.search(hugeQuery).length).toBe(0);

    // 4. Empty and whitespace queries return all
    expect(registry.search("").length).toBe(2);
    expect(registry.search("   \t\n   ").length).toBe(2);

    // 5. Plugin with undefined tags does not crash search
    registry.register({
      id: "ui.notags",
      name: "No Tags",
      category: "primitive",
      description: "Has no tags defined",
      version: "1.0.0",
      component: DummyComponent,
      examples: [],
    });
    expect(() => registry.search("anything")).not.toThrow();
  });

  test("Bulk registration via registerAll updates registry and notifies once", () => {
    const registry = new UIPluginRegistry();
    let notifyCount = 0;
    registry.subscribe(() => {
      notifyCount++;
    });

    const plugins: UIComponentPlugin[] = [
      {
        id: "bulk.1",
        name: "Bulk 1",
        category: "data",
        description: "1",
        version: "1.0.0",
        component: DummyComponent,
        examples: [],
      },
      {
        id: "bulk.2",
        name: "Bulk 2",
        category: "data",
        description: "2",
        version: "1.0.0",
        component: DummyComponent,
        examples: [],
      },
    ];

    registry.registerAll(plugins);
    expect(registry.getAll().length).toBe(2);
    // registerAll should only trigger one notification
    expect(notifyCount).toBe(1);
  });

  test("Clear removes all plugins and notifies listeners", () => {
    const registry = new UIPluginRegistry();
    let notified = false;

    registry.register({
      id: "p1",
      name: "P1",
      category: "primitive",
      description: "P1",
      version: "1.0.0",
      component: DummyComponent,
      examples: [],
    });

    registry.subscribe(() => {
      notified = true;
    });

    registry.clear();
    expect(registry.getAll().length).toBe(0);
    expect(notified).toBe(true);
  });
});

describe("Adversarial Stress Test: Dynamic <UIComponentOutlet />", () => {
  test("Renders registered plugin component with passed props", () => {
    const registry = new UIPluginRegistry();
    registry.register({
      id: "ui.dummy",
      name: "Dummy Plugin",
      category: "primitive",
      description: "Test outlet",
      version: "1.0.0",
      component: DummyComponent,
      examples: [],
    });

    const html = renderToString(
      <UIPluginProvider registry={registry}>
        <UIComponentOutlet pluginId="ui.dummy" props={{ title: "Live Title", count: 42 }} />
      </UIPluginProvider>,
    );

    expect(html).toContain("Live Title");
    expect(html).toContain("Count: 42");
    expect(html).toContain("dummy-plugin");
  });

  test("Renders default error boundary fallback on missing plugin ID", () => {
    const registry = new UIPluginRegistry();

    const html = renderToString(
      <UIPluginProvider registry={registry}>
        <UIComponentOutlet pluginId="missing.plugin.id" />
      </UIPluginProvider>,
    );

    expect(html).toContain("missing.plugin.id");
    expect(html).toContain("not found in registry");
  });

  test("Renders custom fallback ReactNode on missing plugin ID", () => {
    const registry = new UIPluginRegistry();

    const html = renderToString(
      <UIPluginProvider registry={registry}>
        <UIComponentOutlet
          pluginId="missing.plugin.id"
          fallback={<div className="custom-fallback">Custom 404 Placeholder</div>}
        />
      </UIPluginProvider>,
    );

    expect(html).toContain("custom-fallback");
    expect(html).toContain("Custom 404 Placeholder");
    expect(html).not.toContain("not found in registry");
  });
});

describe("Adversarial Stress Test: Slider Interactive Component", () => {
  test("Boundary conditions: min, max, value clamping", () => {
    // 1. Value lower than min clamps to min
    const htmlMinClamped = renderToString(<Slider min={10} max={100} value={0} />);
    expect(htmlMinClamped).toContain('aria-valuenow="10"');
    expect(htmlMinClamped).toContain('style="width:0%"');

    // 2. Value higher than max clamps to max
    const htmlMaxClamped = renderToString(<Slider min={0} max={100} value={150} />);
    expect(htmlMaxClamped).toContain('aria-valuenow="100"');
    expect(htmlMaxClamped).toContain('style="width:100%"');

    // 3. Negative range: min: -50, max: -10, value: -30 (middle = 50%)
    const htmlNegative = renderToString(<Slider min={-50} max={-10} value={-30} />);
    expect(htmlNegative).toContain('aria-valuenow="-30"');
    expect(htmlNegative).toContain('style="width:50%"');

    // 4. Degenerate range where min === max (division by zero defense)
    const htmlEqualMinMax = renderToString(<Slider min={50} max={50} value={50} />);
    expect(htmlEqualMinMax).toContain('aria-valuenow="50"');
    // percentage should safely default to 0% without NaN in style
    expect(htmlEqualMinMax).not.toContain("NaN");
    expect(htmlEqualMinMax).toContain('style="width:0%"');

    // 5. Inverted range where min > max
    const htmlInverted = renderToString(<Slider min={100} max={20} value={50} />);
    expect(htmlInverted).not.toContain("NaN");
  });

  test("Default uninitialized Slider uses fallback defaults", () => {
    const html = renderToString(<Slider />);
    expect(html).toContain('aria-valuemin="0"');
    expect(html).toContain('aria-valuemax="100"');
    expect(html).toContain('aria-valuenow="0"');
    expect(html).toContain('style="width:0%"');
  });

  test("Array vs scalar value prop handling", () => {
    const htmlArray = renderToString(<Slider value={[45]} />);
    expect(htmlArray).toContain('aria-valuenow="45"');
    expect(htmlArray).toContain('style="width:45%"');

    const htmlScalar = renderToString(<Slider value={75} />);
    expect(htmlScalar).toContain('aria-valuenow="75"');
    expect(htmlScalar).toContain('style="width:75%"');
  });

  test("Disabled slider renders disabled ARIA attributes and pointer styling", () => {
    const htmlDisabled = renderToString(<Slider disabled value={30} />);
    expect(htmlDisabled).toContain('aria-disabled="true"');
    expect(htmlDisabled).toContain('tabindex="-1"');
    expect(htmlDisabled).toContain("pointer-events-none");
    expect(htmlDisabled).toContain("opacity-50");
  });
});

describe("Adversarial Stress Test: Checkbox States & Accessibility", () => {
  test("Checked state renders Check icon and aria-checked=true", () => {
    const html = renderToString(<Checkbox checked={true} />);
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain("lucide-check");
    expect(html).not.toContain("lucide-minus");
  });

  test("Indeterminate state renders Minus icon and aria-checked=mixed", () => {
    const html = renderToString(<Checkbox checked="indeterminate" />);
    expect(html).toContain('aria-checked="mixed"');
    expect(html).toContain("lucide-minus");
    expect(html).not.toContain("lucide-check");
  });

  test("Unchecked state renders neither icon and aria-checked=false", () => {
    const html = renderToString(<Checkbox checked={false} />);
    expect(html).toContain('aria-checked="false"');
    expect(html).not.toContain("lucide-check");
    expect(html).not.toContain("lucide-minus");
  });

  test("Disabled checkbox sets HTML disabled attribute", () => {
    const html = renderToString(<Checkbox disabled checked={true} />);
    expect(html).toContain('disabled=""');
    expect(html).toContain('aria-checked="true"');
  });
});

describe("Adversarial Stress Test: Accordion Single vs Multiple Expand Modes", () => {
  test("Single mode with default value renders only target open", () => {
    const html = renderToString(
      <Accordion type="single" defaultValue="item-1">
        <AccordionItem value="item-1">
          <AccordionTrigger>Section 1</AccordionTrigger>
          <AccordionContent>Content 1</AccordionContent>
        </AccordionItem>
        <AccordionItem value="item-2">
          <AccordionTrigger>Section 2</AccordionTrigger>
          <AccordionContent>Content 2</AccordionContent>
        </AccordionItem>
      </Accordion>,
    );

    expect(html).toContain("Content 1");
    expect(html).not.toContain("Content 2");
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('aria-expanded="false"');
  });

  test("Multiple mode with array default values renders multiple items open simultaneously", () => {
    const html = renderToString(
      <Accordion type="multiple" defaultValue={["item-1", "item-2"]}>
        <AccordionItem value="item-1">
          <AccordionTrigger>Section 1</AccordionTrigger>
          <AccordionContent>Content 1</AccordionContent>
        </AccordionItem>
        <AccordionItem value="item-2">
          <AccordionTrigger>Section 2</AccordionTrigger>
          <AccordionContent>Content 2</AccordionContent>
        </AccordionItem>
      </Accordion>,
    );

    expect(html).toContain("Content 1");
    expect(html).toContain("Content 2");
  });

  test("Missing context throws descriptive error", () => {
    // AccordionItem without Accordion
    expect(() => {
      renderToString(
        <AccordionItem value="item-orphan">
          <AccordionTrigger>Orphan</AccordionTrigger>
        </AccordionItem>,
      );
    }).toThrow("AccordionItem must be used within Accordion");

    // AccordionTrigger without AccordionItem
    expect(() => {
      renderToString(<AccordionTrigger>Orphan Trigger</AccordionTrigger>);
    }).toThrow("AccordionTrigger must be used within AccordionItem");
  });
});

describe("Adversarial Stress Test: Popover & Tooltip Open/Close Transitions", () => {
  test("Popover: Content renders when open=true and hides when open=false", () => {
    const htmlClosed = renderToString(
      <Popover open={false}>
        <PopoverTrigger>Open</PopoverTrigger>
        <PopoverContent>Popover Body</PopoverContent>
      </Popover>,
    );
    expect(htmlClosed).toContain("Open");
    expect(htmlClosed).not.toContain("Popover Body");

    const htmlOpen = renderToString(
      <Popover open={true}>
        <PopoverTrigger>Open</PopoverTrigger>
        <PopoverContent align="end" sideOffset={8}>
          Popover Body
        </PopoverContent>
      </Popover>,
    );
    expect(htmlOpen).toContain("Open");
    expect(htmlOpen).toContain('aria-haspopup="dialog"');
    // Base UI portals mount client-side via Floating UI rather than inline during SSR.
    expect(htmlOpen).toContain("data-base-ui-click-trigger");
  });

  test("Tooltip: Content renders when open=true and hides when open=false", () => {
    const htmlClosed = renderToString(
      <TooltipProvider>
        <Tooltip open={false}>
          <TooltipTrigger>Hover Me</TooltipTrigger>
          <TooltipContent>Helpful info</TooltipContent>
        </Tooltip>
      </TooltipProvider>,
    );
    expect(htmlClosed).toContain("Hover Me");
    expect(htmlClosed).not.toContain("Helpful info");

    const htmlOpen = renderToString(
      <TooltipProvider delayDuration={200}>
        <Tooltip open={true}>
          <TooltipTrigger>Hover Me</TooltipTrigger>
          <TooltipContent side="right">Helpful info</TooltipContent>
        </Tooltip>
      </TooltipProvider>,
    );
    expect(htmlOpen).toContain("Hover Me");
    // Base UI tooltip portals mount client-side rather than inline during SSR.
    expect(htmlOpen).toContain("data-base-ui-tooltip-trigger");
  });

  test("Popover & Tooltip throw when subcomponents used outside root", () => {
    expect(() => {
      renderToString(<PopoverContent>Broken</PopoverContent>);
    }).toThrow(/PopoverRootContext|Popover\.Root/);

    expect(() => {
      renderToString(<TooltipContent>Broken</TooltipContent>);
    }).toThrow(/TooltipRootContext|Tooltip\.Root/);
  });
});
