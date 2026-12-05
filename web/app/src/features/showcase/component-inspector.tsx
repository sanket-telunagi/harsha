import { Check, Code2, Copy, FileText, Layers, Sliders } from "lucide-react";
import * as React from "react";
import { UIComponentOutlet } from "@/components/plugins/core/context";
import type { PropertyDefinition, UIComponentPlugin } from "@/components/plugins/core/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

export interface ComponentInspectorProps {
  plugin: UIComponentPlugin;
}

export function ComponentInspector({ plugin }: ComponentInspectorProps) {
  // Live props state derived from schema defaultProps
  const [liveProps, setLiveProps] = React.useState<Record<string, any>>(() => {
    return { ...(plugin.schema?.defaultProps || {}) };
  });

  // Reset live props when selected plugin changes
  React.useEffect(() => {
    setLiveProps({ ...(plugin.schema?.defaultProps || {}) });
  }, [plugin.id, plugin.schema?.defaultProps]);

  const [copiedExampleId, setCopiedExampleId] = React.useState<string | null>(null);

  const handleCopyCode = (code: string, exampleId: string) => {
    navigator.clipboard.writeText(code);
    setCopiedExampleId(exampleId);
    setTimeout(() => {
      setCopiedExampleId(null);
    }, 2000);
  };

  const schemaProperties: PropertyDefinition[] = Object.values(plugin.schema?.properties || {});

  const updateProp = (key: string, value: any) => {
    setLiveProps((prev) => ({ ...prev, [key]: value }));
  };

  return (
    <div className="flex flex-col gap-24">
      {/* Plugin Header */}
      <div className="flex flex-col gap-8 border-b border-line pb-16">
        <div className="flex flex-wrap items-center justify-between gap-12">
          <div className="flex items-center gap-12">
            <h2 className="text-brand font-semibold text-primary">{plugin.name}</h2>
            <Badge variant="outline" className="font-mono text-[11px]">
              {plugin.id}
            </Badge>
            <Badge variant="default" className="text-[10px] uppercase tracking-wider">
              {plugin.category}
            </Badge>
          </div>
          <span className="font-mono text-caption text-secondary">v{plugin.version}</span>
        </div>
        <p className="text-body text-secondary leading-relaxed max-w-3xl">{plugin.description}</p>

        {plugin.tags && plugin.tags.length > 0 && (
          <div className="flex flex-wrap items-center gap-6 pt-4">
            {plugin.tags.map((tag) => (
              <span
                key={tag}
                className="rounded-control bg-subtle px-6 py-2 text-footer font-mono text-secondary"
              >
                #{tag}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Interactive Live Sandbox (if schema has properties) */}
      {schemaProperties.length > 0 && (
        <section className="space-y-12">
          <div className="flex items-center gap-8">
            <Sliders className="size-16 text-primary" />
            <h3 className="text-label-strong font-semibold text-primary">Live Property Sandbox</h3>
          </div>

          <div className="grid gap-16 lg:grid-cols-3">
            {/* Live Canvas View */}
            <div className="flex min-h-160 items-center justify-center rounded-control border border-line bg-canvas p-24 lg:col-span-2 shadow-xs">
              <UIComponentOutlet
                pluginId={plugin.id}
                props={liveProps}
                fallback={
                  <div className="text-caption text-secondary">
                    Component rendered with default props.
                  </div>
                }
              />
            </div>

            {/* Property Controls Panel */}
            <div className="rounded-control border border-line bg-card p-16 space-y-12 shadow-xs">
              <h4 className="text-caption font-semibold uppercase tracking-wider text-secondary">
                Configurable Props
              </h4>
              <Separator />

              <div className="space-y-12">
                {schemaProperties.map((propDef) => (
                  <div key={propDef.name} className="space-y-4">
                    <Label className="text-caption font-medium text-primary">{propDef.label}</Label>

                    {propDef.type === "boolean" && (
                      <div className="flex items-center gap-8">
                        <Switch
                          checked={Boolean(liveProps[propDef.name])}
                          onCheckedChange={(val) => updateProp(propDef.name, val)}
                        />
                        <span className="text-caption text-secondary font-mono">
                          {String(Boolean(liveProps[propDef.name]))}
                        </span>
                      </div>
                    )}

                    {propDef.type === "select" && propDef.options && (
                      <select
                        value={liveProps[propDef.name] ?? propDef.defaultValue}
                        onChange={(e) => updateProp(propDef.name, e.target.value)}
                        className="h-28 w-full rounded-control border border-line bg-canvas px-8 text-caption text-primary focus-visible:outline-2 focus-visible:outline-line-focus cursor-pointer"
                      >
                        {propDef.options.map((opt) => (
                          <option key={String(opt.value)} value={String(opt.value)}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    )}

                    {propDef.type === "string" && (
                      <Input
                        value={liveProps[propDef.name] ?? ""}
                        onChange={(e) => updateProp(propDef.name, e.target.value)}
                        placeholder={`Enter ${propDef.label}...`}
                        className="h-28 text-caption"
                      />
                    )}

                    {propDef.type === "number" && (
                      <Input
                        type="number"
                        value={liveProps[propDef.name] ?? propDef.defaultValue ?? 0}
                        onChange={(e) => updateProp(propDef.name, Number(e.target.value))}
                        className="h-28 text-caption font-mono"
                      />
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Examples & States Gallery */}
      <section className="space-y-16">
        <div className="flex items-center gap-8">
          <Code2 className="size-16 text-primary" />
          <h3 className="text-label-strong font-semibold text-primary">
            Examples &amp; States Gallery
          </h3>
          <Badge variant="secondary" className="text-[10px]">
            {plugin.examples.length} Example{plugin.examples.length === 1 ? "" : "s"}
          </Badge>
        </div>

        <div className="grid gap-16 md:grid-cols-1">
          {plugin.examples.map((example) => (
            <div
              key={example.id}
              className="overflow-hidden rounded-control border border-line bg-card shadow-xs"
            >
              {/* Example Header */}
              <div className="flex items-center justify-between border-b border-line bg-subtle/50 px-16 py-10">
                <div>
                  <h4 className="text-label font-medium text-primary">{example.title}</h4>
                  {example.description && (
                    <p className="text-caption text-secondary">{example.description}</p>
                  )}
                </div>
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => handleCopyCode(example.code, example.id)}
                  className="gap-4 text-secondary hover:text-primary"
                >
                  {copiedExampleId === example.id ? (
                    <>
                      <Check className="size-12 text-emerald-600" />
                      <span className="text-emerald-600 font-medium">Copied!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="size-12" />
                      <span>Copy JSX</span>
                    </>
                  )}
                </Button>
              </div>

              {/* Live Render Area */}
              <div className="flex min-h-100 items-center justify-center p-20 bg-canvas">
                {example.render()}
              </div>

              {/* Code Snippet Box */}
              <div className="border-t border-line bg-subtle/40 p-12">
                <pre className="font-mono text-caption text-primary overflow-x-auto whitespace-pre leading-relaxed select-all">
                  {example.code}
                </pre>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Subcomponents Listing (if any) */}
      {plugin.subcomponents && Object.keys(plugin.subcomponents).length > 0 && (
        <section className="space-y-12">
          <div className="flex items-center gap-8">
            <Layers className="size-16 text-primary" />
            <h3 className="text-label-strong font-semibold text-primary">Compound Subcomponents</h3>
          </div>
          <div className="flex flex-wrap gap-8">
            {Object.keys(plugin.subcomponents).map((subKey) => (
              <span
                key={subKey}
                className="rounded-control border border-line bg-card px-10 py-6 font-mono text-caption text-primary shadow-xs"
              >
                {plugin.name}.{subKey}
              </span>
            ))}
          </div>
        </section>
      )}

      {/* Property Schema Documentation Table */}
      {schemaProperties.length > 0 && (
        <section className="space-y-12">
          <div className="flex items-center gap-8">
            <FileText className="size-16 text-primary" />
            <h3 className="text-label-strong font-semibold text-primary">
              Property Schema Definition
            </h3>
          </div>

          <div className="overflow-x-auto rounded-control border border-line bg-card shadow-xs">
            <table className="w-full text-left text-caption">
              <thead className="border-b border-line bg-subtle/60 text-secondary">
                <tr>
                  <th className="px-12 py-8 font-medium">Property</th>
                  <th className="px-12 py-8 font-medium">Type</th>
                  <th className="px-12 py-8 font-medium">Label</th>
                  <th className="px-12 py-8 font-medium">Default</th>
                  <th className="px-12 py-8 font-medium">Options</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {schemaProperties.map((p) => (
                  <tr key={p.name} className="hover:bg-subtle/30">
                    <td className="px-12 py-8 font-mono font-medium text-primary">{p.name}</td>
                    <td className="px-12 py-8 font-mono text-secondary">{p.type}</td>
                    <td className="px-12 py-8 text-primary">{p.label}</td>
                    <td className="px-12 py-8 font-mono text-secondary">
                      {p.defaultValue !== undefined ? String(p.defaultValue) : "\u2014"}
                    </td>
                    <td className="px-12 py-8 text-secondary">
                      {p.options && p.options.length > 0
                        ? p.options.map((o) => o.label).join(", ")
                        : "\u2014"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
