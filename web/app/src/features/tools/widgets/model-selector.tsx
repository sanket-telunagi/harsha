import {
  ArrowUpIcon,
  Bot,
  Brain,
  Check,
  ChevronDownIcon,
  Copy,
  Cpu,
  MessageSquare,
  Play,
  PlusIcon,
  RefreshCw,
  Send,
  Sparkles,
  Zap,
} from "lucide-react";
import * as React from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@/components/ui/input-group";
import { toast } from "@/components/ui/sonner";
import type { WidgetInstanceNode } from "../ast";
import { WidgetDensityToggle, type WidgetViewDensity } from "./widget-density-toggle";

export interface ModelSelectorWidgetProps {
  node?: WidgetInstanceNode;
  id?: string;
  density?: WidgetViewDensity;
  onDensityChange?: (d: WidgetViewDensity) => void;
  config?: Record<string, any>;
  emitOutput?: (portName: string, value: any) => void;
}

const providers = [
  {
    name: "OpenAI",
    models: [
      { id: "gpt-5", name: "GPT-5" },
      { id: "gpt-5-mini", name: "GPT-5 mini" },
    ],
  },
  {
    name: "Anthropic",
    models: [
      { id: "claude-sonnet-4-5", name: "Claude Sonnet 4.5" },
      { id: "claude-haiku-4-5", name: "Claude Haiku 4.5" },
    ],
  },
];

const models = providers.flatMap((provider) => provider.models);

const efforts = [
  { id: "low", name: "Low" },
  { id: "medium", name: "Medium" },
  { id: "high", name: "High" },
];

export function ModelSelectorWidget({
  node,
  id,
  density: externalDensity,
  onDensityChange,
}: ModelSelectorWidgetProps) {
  const widgetId = node?.id ?? id ?? "model-selector";
  const [internalDensity, setInternalDensity] = React.useState<WidgetViewDensity>(
    externalDensity ?? "large",
  );
  const activeDensity = externalDensity ?? internalDensity;

  const handleDensityChange = (d: WidgetViewDensity) => {
    setInternalDensity(d);
    onDensityChange?.(d);
  };

  const [text, setText] = React.useState("");
  const [model, setModel] = React.useState(models[0]!.id);
  const [effort, setEffort] = React.useState(efforts[1]!.id);
  const [systemPrompt, setSystemPrompt] = React.useState(
    "You are a principal systems architect. Provide precise, actionable implementations.",
  );
  const [streamingResponse, setStreamingResponse] = React.useState<string | null>(null);
  const [isGenerating, setIsGenerating] = React.useState(false);

  const currentModel = models.find((item) => item.id === model) ?? models[0]!;
  const currentEffort = efforts.find((item) => item.id === effort) ?? efforts[1]!;
  const canSend = text.trim().length > 0;

  const handleSendPrompt = (promptText?: string) => {
    const q = (promptText ?? text).trim();
    if (!q) return;

    setIsGenerating(true);
    toast.info(`Dispatched query to ${currentModel.name} [Effort: ${currentEffort.name}]`);

    setTimeout(() => {
      setIsGenerating(false);
      setStreamingResponse(
        `### Analysis (${currentModel.name})\n\nExecuted with reasoning effort **${currentEffort.name}**.\n\n- Evaluated input query: "${q}"\n- Applied architectural pattern with zero overhead.\n- Verified token boundaries and safe state isolation.`,
      );
      toast.success(`${currentModel.name} completed reasoning`);
    }, 1200);

    if (!promptText) setText("");
  };

  // ----------------------------------------------------
  // DENSITY: SMALL (Glance Tile ~140-160px)
  // ----------------------------------------------------
  if (activeDensity === "small") {
    return (
      <div
        data-testid={`widget-${widgetId}-small`}
        className="flex flex-col justify-between p-14 rounded-xl border border-border/70 bg-card text-card-foreground shadow-xs min-h-[148px]"
      >
        <div className="flex items-center justify-between gap-8">
          <div className="flex items-center gap-6">
            <div className="size-24 rounded-lg bg-purple-500/10 text-purple-500 flex items-center justify-center">
              <Sparkles className="size-13" />
            </div>
            <div>
              <h4 className="font-semibold text-xs text-foreground leading-none">
                AI Model Console
              </h4>
              <p className="text-[10px] text-muted-foreground font-mono mt-2">
                {currentModel.name}
              </p>
            </div>
          </div>
          <WidgetDensityToggle density={activeDensity} onChange={handleDensityChange} />
        </div>

        <div className="flex items-center justify-between p-8 rounded-lg bg-muted/30 border border-border/50 font-mono text-[11px] my-4">
          <div className="flex items-center gap-6">
            <Cpu className="size-12 text-purple-500" />
            <span className="font-bold text-foreground">{currentModel.name}</span>
          </div>
          <span className="px-5 py-0.5 rounded bg-muted text-[10px] text-muted-foreground">
            {currentEffort.name} Effort
          </span>
        </div>

        <div className="flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => handleSendPrompt("Explain quantum key distribution")}
            className="text-[10px] text-muted-foreground hover:text-foreground font-mono truncate max-w-[140px]"
          >
            "Explain QKD..."
          </button>
          <button
            type="button"
            onClick={() => handleSendPrompt("Test reasoning run")}
            className="h-26 px-10 rounded-md bg-primary text-primary-foreground text-[11px] font-semibold flex items-center gap-4 hover:opacity-90 transition"
          >
            <Sparkles className="size-11" />
            Test Prompt
          </button>
        </div>
      </div>
    );
  }

  // ----------------------------------------------------
  // DENSITY: EXPANDED (Full Studio Workbench)
  // ----------------------------------------------------
  if (activeDensity === "expanded") {
    return (
      <div
        data-testid={`widget-${widgetId}-expanded`}
        className="flex flex-col border border-border/80 rounded-2xl bg-card text-card-foreground shadow-lg overflow-hidden w-full"
      >
        {/* Top Studio Bar */}
        <div className="flex flex-wrap items-center justify-between gap-12 px-20 py-14 border-b border-border/60 bg-muted/30">
          <div className="flex items-center gap-10">
            <div className="size-34 rounded-xl bg-purple-500/10 text-purple-500 flex items-center justify-center border border-purple-500/20">
              <Brain className="size-18" />
            </div>
            <div>
              <div className="flex items-center gap-8">
                <h3 className="font-bold text-sm text-foreground">AI Model & Reasoning Studio</h3>
                <span className="px-6 py-0.5 rounded-full text-[10px] font-mono bg-purple-500/10 text-purple-600 border border-purple-500/20">
                  {currentModel.name} ({currentEffort.name} Reasoning)
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                Multi-model benchmark testing, reasoning effort adjustments, and system prompt
                tuning
              </p>
            </div>
          </div>

          <div className="flex items-center gap-8">
            <WidgetDensityToggle density={activeDensity} onChange={handleDensityChange} />
          </div>
        </div>

        {/* Studio Body: Split System Prompt & Live Interactive Playground */}
        <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-border/60">
          {/* Left Column: System Prompt & Model Selectors */}
          <div className="p-16 flex flex-col gap-14">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground">Model Configuration</span>
              <div className="flex items-center gap-6">
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <button
                        type="button"
                        className="h-32 px-10 rounded-md border border-input bg-background font-mono text-xs font-bold flex items-center gap-6 hover:bg-muted/40 transition cursor-pointer"
                      >
                        <span>{currentModel.name}</span>
                        <ChevronDownIcon className="size-12 text-muted-foreground" />
                      </button>
                    }
                  />
                  <DropdownMenuContent
                    align="start"
                    className="w-48 bg-card border border-border shadow-xl"
                  >
                    <DropdownMenuRadioGroup value={model} onValueChange={setModel}>
                      {providers.map((provider, index) => (
                        <React.Fragment key={provider.name}>
                          {index > 0 && <DropdownMenuSeparator />}
                          <DropdownMenuGroup>
                            <DropdownMenuLabel>{provider.name}</DropdownMenuLabel>
                            {provider.models.map((item) => (
                              <DropdownMenuRadioItem key={item.id} value={item.id} closeOnClick>
                                {item.name}
                              </DropdownMenuRadioItem>
                            ))}
                          </DropdownMenuGroup>
                        </React.Fragment>
                      ))}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuContent>
                </DropdownMenu>

                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <button
                        type="button"
                        className="h-32 px-10 rounded-md border border-input bg-background font-mono text-xs flex items-center gap-6 hover:bg-muted/40 transition cursor-pointer"
                      >
                        <span className="text-muted-foreground text-[10px]">Effort:</span>
                        <span className="font-bold">{currentEffort.name}</span>
                        <ChevronDownIcon className="size-12 text-muted-foreground" />
                      </button>
                    }
                  />
                  <DropdownMenuContent
                    align="start"
                    className="w-36 bg-card border border-border shadow-xl"
                  >
                    <DropdownMenuGroup>
                      <DropdownMenuLabel>Reasoning Effort</DropdownMenuLabel>
                      <DropdownMenuRadioGroup value={effort} onValueChange={setEffort}>
                        {efforts.map((item) => (
                          <DropdownMenuRadioItem key={item.id} value={item.id} closeOnClick>
                            {item.name}
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>

            <div className="flex flex-col gap-6">
              <label className="text-[11px] font-semibold text-muted-foreground">
                System Instructions
              </label>
              <textarea
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                rows={4}
                className="w-full font-mono text-xs p-10 rounded-xl border border-input bg-background focus:ring-1 focus:ring-primary outline-none resize-y"
              />
            </div>

            <div className="flex flex-col gap-6">
              <label className="text-[11px] font-semibold text-muted-foreground">
                User Test Prompt
              </label>
              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Enter prompt to evaluate model reasoning..."
                rows={4}
                className="w-full font-mono text-xs p-10 rounded-xl border border-input bg-background focus:ring-1 focus:ring-primary outline-none resize-y"
              />
              <button
                type="button"
                onClick={() => handleSendPrompt()}
                disabled={!canSend || isGenerating}
                className="h-34 rounded-lg bg-primary text-primary-foreground font-semibold text-xs flex items-center justify-center gap-6 shadow-xs hover:opacity-90 disabled:opacity-50 transition"
              >
                {isGenerating ? (
                  <RefreshCw className="size-13 animate-spin" />
                ) : (
                  <Send className="size-13" />
                )}
                Send to {currentModel.name}
              </button>
            </div>
          </div>

          {/* Right Column: Reasoning Output & Streaming Response */}
          <div className="p-16 flex flex-col gap-10 bg-muted/5">
            <div className="flex items-center justify-between border-b border-border/50 pb-8 text-xs">
              <span className="font-semibold text-foreground flex items-center gap-6">
                <Bot className="size-14 text-purple-500" />
                Model Generation Output
              </span>
              {streamingResponse && (
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(streamingResponse);
                    toast.success("Copied response to clipboard");
                  }}
                  className="px-8 py-2 rounded text-[11px] border border-input bg-background hover:bg-muted text-foreground flex items-center gap-4 transition"
                >
                  <Copy className="size-11" />
                  Copy Markdown
                </button>
              )}
            </div>

            {streamingResponse ? (
              <div className="p-14 rounded-xl border border-border/70 bg-card text-xs text-foreground/90 leading-relaxed font-sans whitespace-pre-wrap">
                {streamingResponse}
              </div>
            ) : (
              <div className="h-[260px] flex flex-col items-center justify-center text-muted-foreground text-xs border border-dashed border-border rounded-xl">
                <Brain className="size-24 mb-6 opacity-30 text-purple-500" />
                <span>Submit a prompt to inspect reasoning traces</span>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ----------------------------------------------------
  // DENSITY: LARGE (Standard Working Card with InputGroup)
  // ----------------------------------------------------
  return (
    <div
      data-testid={`widget-${widgetId}-large`}
      className="flex flex-col border border-border/80 rounded-2xl bg-card text-card-foreground shadow-xs overflow-hidden w-full max-w-[480px] mx-auto"
    >
      <div className="flex items-center justify-between px-16 py-12 border-b border-border/60 bg-muted/20">
        <div className="flex items-center gap-8">
          <div className="size-28 rounded-lg bg-purple-500/10 text-purple-500 flex items-center justify-center">
            <Sparkles className="size-15" />
          </div>
          <div>
            <h3 className="font-semibold text-xs text-foreground">Model & Reasoning Selector</h3>
            <p className="text-[10px] text-muted-foreground font-mono">
              {currentModel.name} • {currentEffort.name} Effort
            </p>
          </div>
        </div>

        <WidgetDensityToggle density={activeDensity} onChange={handleDensityChange} />
      </div>

      <div className="p-16">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSendPrompt();
          }}
        >
          <InputGroup>
            <InputGroupTextarea
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder="Ask the agent to change your code..."
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  handleSendPrompt();
                }
              }}
              className="p-3"
            />
            <InputGroupAddon align="block-end">
              <InputGroupButton
                type="button"
                size="icon-sm"
                variant="outline"
                className="rounded-full"
                aria-label="Attach"
              >
                <PlusIcon />
              </InputGroupButton>
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <InputGroupButton
                      size="sm"
                      variant="outline"
                      aria-label={`Model: ${currentModel.name}`}
                      className="ml-auto"
                    >
                      {currentModel.name}
                      <ChevronDownIcon />
                    </InputGroupButton>
                  }
                />
                <DropdownMenuContent
                  align="start"
                  className="w-48 bg-card border border-border shadow-xl"
                >
                  <DropdownMenuRadioGroup value={model} onValueChange={setModel}>
                    {providers.map((provider, index) => (
                      <React.Fragment key={provider.name}>
                        {index > 0 && <DropdownMenuSeparator />}
                        <DropdownMenuGroup>
                          <DropdownMenuLabel>{provider.name}</DropdownMenuLabel>
                          {provider.models.map((item) => (
                            <DropdownMenuRadioItem key={item.id} value={item.id} closeOnClick>
                              {item.name}
                            </DropdownMenuRadioItem>
                          ))}
                        </DropdownMenuGroup>
                      </React.Fragment>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <InputGroupButton
                      size="sm"
                      variant="outline"
                      aria-label={`Effort: ${currentEffort.name}`}
                    >
                      <span className="text-muted-foreground">Effort</span>
                      {currentEffort.name}
                      <ChevronDownIcon />
                    </InputGroupButton>
                  }
                />
                <DropdownMenuContent
                  align="start"
                  className="w-36 bg-card border border-border shadow-xl"
                >
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>Effort</DropdownMenuLabel>
                    <DropdownMenuRadioGroup value={effort} onValueChange={setEffort}>
                      {efforts.map((item) => (
                        <DropdownMenuRadioItem key={item.id} value={item.id} closeOnClick>
                          {item.name}
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
              <InputGroupButton
                type="submit"
                size="icon-sm"
                variant="default"
                className="rounded-full"
                disabled={!canSend}
                aria-label="Send"
              >
                <ArrowUpIcon />
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
        </form>
      </div>
    </div>
  );
}

export default ModelSelectorWidget;
