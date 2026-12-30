import {
  ArrowUpIcon,
  ArrowUpRight,
  Bell,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronDownIcon,
  Copy,
  DollarSign,
  Info,
  Layers,
  MessageSquare,
  PlusIcon,
  QrCode,
  RefreshCw,
  Send,
  Shield,
  Sliders,
  Sparkles,
  Wallet,
} from "lucide-react";
import React, { useState } from "react";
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

/**
 * 1. Device Pair & QR Gateway
 * Matches the QR device connect widget from the design reference.
 */
export function DeviceQrConnectPreview() {
  const [copied, setCopied] = useState(false);
  const [token, setToken] = useState("ldgr_sec_9941a8e2");

  const handleCopy = () => {
    void navigator.clipboard.writeText(token);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleRegenerate = () => {
    const nextToken = `ldgr_sec_${Math.random().toString(36).substring(2, 10)}`;
    setToken(nextToken);
  };

  return (
    <div className="flex flex-col items-center justify-between p-16 rounded-xl bg-card/60 border border-border/70 text-center select-none">
      <div className="size-150 p-12 bg-white rounded-2xl flex items-center justify-center shadow-md border border-white/20">
        {/* Crisp vector QR Code representation */}
        <svg viewBox="0 0 120 120" className="size-full text-black fill-current">
          {/* Top-Left Finder */}
          <rect x="10" y="10" width="30" height="30" rx="4" />
          <rect x="16" y="16" width="18" height="18" fill="white" rx="2" />
          <rect x="20" y="20" width="10" height="10" rx="1" />
          {/* Top-Right Finder */}
          <rect x="80" y="10" width="30" height="30" rx="4" />
          <rect x="86" y="16" width="18" height="18" fill="white" rx="2" />
          <rect x="90" y="20" width="10" height="10" rx="1" />
          {/* Bottom-Left Finder */}
          <rect x="10" y="80" width="30" height="30" rx="4" />
          <rect x="16" y="86" width="18" height="18" fill="white" rx="2" />
          <rect x="20" y="90" width="10" height="10" rx="1" />
          {/* Data Modules */}
          <rect x="46" y="14" width="8" height="8" rx="1" />
          <rect x="58" y="14" width="8" height="8" rx="1" />
          <rect x="46" y="28" width="8" height="8" rx="1" />
          <rect x="64" y="28" width="8" height="8" rx="1" />
          <rect x="46" y="46" width="12" height="12" rx="2" />
          <rect x="64" y="46" width="10" height="10" rx="2" />
          <rect x="14" y="46" width="8" height="8" rx="1" />
          <rect x="26" y="58" width="8" height="8" rx="1" />
          <rect x="82" y="46" width="10" height="10" rx="2" />
          <rect x="98" y="58" width="8" height="8" rx="1" />
          <rect x="46" y="70" width="10" height="10" rx="2" />
          <rect x="62" y="70" width="12" height="12" rx="2" />
          <rect x="82" y="70" width="8" height="8" rx="1" />
          <rect x="94" y="84" width="12" height="12" rx="2" />
          <rect x="46" y="92" width="14" height="14" rx="2" />
          <rect x="66" y="92" width="10" height="10" rx="1" />
        </svg>
      </div>

      <div className="mt-14 space-y-4">
        <h4 className="text-xs font-semibold text-foreground tracking-tight">
          Scan to connect your mobile device
        </h4>
        <p className="text-[11px] text-muted-foreground max-w-220 mx-auto leading-relaxed">
          Open the Ledger or Authenticator app and scan this barcode to establish a secure paired
          tunnel.
        </p>
      </div>

      <div className="flex items-center gap-6 mt-14 pt-12 border-t border-border/50 w-full justify-between">
        <span className="font-mono text-[11px] text-muted-foreground truncate max-w-140">
          {token}
        </span>
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={handleRegenerate}
            title="Regenerate Pairing Secret"
            className="p-5 rounded hover:bg-muted text-muted-foreground hover:text-foreground transition"
          >
            <RefreshCw className="size-11" />
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-3 px-8 py-3 rounded bg-muted/80 hover:bg-muted text-foreground text-[11px] font-semibold transition"
          >
            {copied ? <Check className="size-10 text-emerald-500" /> : <Copy className="size-10" />}
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * 2. Contribution History Bar Chart
 * Matches the vertical activity histogram from the user reference screenshot.
 */
export function ContributionHistoryPreview() {
  const [selectedMonth, setSelectedMonth] = useState("Jan");

  const MONTHS = [
    { label: "Dec", height: 60, value: "$9,400" },
    { label: "Jan", height: 95, value: "$15,200" },
    { label: "Feb", height: 70, value: "$11,800" },
    { label: "Mar", height: 88, value: "$14,100" },
    { label: "Apr", height: 50, value: "$8,300" },
  ];

  return (
    <div className="flex flex-col p-16 rounded-xl bg-card/60 border border-border/70 select-none">
      <div className="flex items-center justify-between">
        <div>
          <h4 className="text-xs font-semibold text-foreground">Contribution History</h4>
          <p className="text-[11px] text-muted-foreground">Last 6 months of system activity</p>
        </div>
        <span className="text-[11px] font-mono font-semibold px-6 py-1 rounded bg-emerald-500/10 text-emerald-500 border border-emerald-500/20">
          +24.6%
        </span>
      </div>

      {/* Histogram Bar Canvas */}
      <div className="flex items-end justify-between gap-10 h-110 my-16 pt-10 px-6">
        {MONTHS.map((m) => {
          const isSelected = selectedMonth === m.label;
          return (
            <div
              key={m.label}
              onClick={() => setSelectedMonth(m.label)}
              className="group flex-1 flex flex-col items-center gap-6 cursor-pointer"
            >
              <div className="relative w-full flex items-end justify-center h-85">
                <div
                  style={{ height: `${m.height}%` }}
                  className={`w-full max-w-28 rounded-lg transition-[color,background-color,border-color,opacity,transform] duration-300 ${
                    isSelected
                      ? "bg-primary shadow-sm"
                      : "bg-muted-foreground/30 group-hover:bg-muted-foreground/50"
                  }`}
                />
              </div>
              <span
                className={`text-[11px] font-mono transition-colors ${
                  isSelected ? "font-bold text-foreground" : "text-muted-foreground"
                }`}
              >
                {m.label}
              </span>
            </div>
          );
        })}
      </div>

      {/* Milestone Breakdown Summary */}
      <div className="grid grid-cols-2 gap-10 p-10 rounded-lg bg-muted/20 border border-border/40 text-[11px]">
        <div>
          <span className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">
            Upcoming
          </span>
          <div className="font-semibold text-foreground text-xs mt-1">May 2024</div>
          <span className="text-[11px] text-muted-foreground">Scheduled</span>
        </div>
        <div>
          <span className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">
            Savings Plan
          </span>
          <div className="font-semibold text-foreground text-xs mt-1">Accelerated</div>
          <span className="text-[11px] text-muted-foreground">Recurring</span>
        </div>
      </div>

      <button
        type="button"
        className="w-full mt-12 py-7 px-12 rounded-lg bg-muted/80 hover:bg-muted text-foreground text-xs font-semibold transition"
      >
        View Full Report
      </button>
    </div>
  );
}

/**
 * 3. Payout Threshold & Budget Guard
 * Matches the interactive slider & currency card from the reference screenshot.
 */
export function PayoutThresholdPreview() {
  const [currency, setCurrency] = useState("USD");
  const [amount, setAmount] = useState(2500);
  const [notes, setNotes] = useState("");

  return (
    <div className="flex flex-col p-16 rounded-xl bg-card/60 border border-border/70 select-none">
      <div className="flex items-center justify-between border-b border-border/50 pb-10">
        <div>
          <h4 className="text-xs font-semibold text-foreground">Payout Threshold</h4>
          <p className="text-[11px] text-muted-foreground">
            Set minimum balance required before payout trigger
          </p>
        </div>
        <Sliders className="size-14 text-muted-foreground" />
      </div>

      <div className="mt-12 space-y-12">
        <div>
          <label className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Preferred Currency
          </label>
          <div className="mt-4">
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <button
                    type="button"
                    className="w-full h-34 px-10 text-xs rounded-lg border border-border bg-background text-foreground flex items-center justify-between hover:bg-muted/40 transition cursor-pointer"
                  >
                    <span className="font-medium">
                      {currency === "USD"
                        ? "USD — United States Dollar"
                        : currency === "EUR"
                          ? "EUR — Euro"
                          : currency === "GBP"
                            ? "GBP — British Pound"
                            : currency === "INR"
                              ? "INR — Indian Rupee"
                              : "JPY — Japanese Yen"}
                    </span>
                    <ChevronDown className="size-13 text-muted-foreground shrink-0" />
                  </button>
                }
              />
              <DropdownMenuContent
                align="start"
                className="w-64 bg-card border border-border shadow-xl"
              >
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Supported Currencies</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuRadioGroup
                    value={currency}
                    onValueChange={(val) => {
                      setCurrency(val);
                      toast.info(`Preferred currency set to ${val}`);
                    }}
                  >
                    {[
                      { id: "USD", name: "USD — United States Dollar" },
                      { id: "EUR", name: "EUR — Euro" },
                      { id: "GBP", name: "GBP — British Pound" },
                      { id: "INR", name: "INR — Indian Rupee" },
                      { id: "JPY", name: "JPY — Japanese Yen" },
                    ].map((item) => (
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

        <div className="p-10 rounded-lg bg-muted/20 border border-border/40">
          <div className="flex items-baseline justify-between">
            <span className="text-[11px] text-muted-foreground font-medium">
              Minimum Payout Amount
            </span>
            <span className="text-base font-bold font-mono text-foreground">
              ${amount.toLocaleString()}
            </span>
          </div>

          <input
            type="range"
            min={50}
            max={10000}
            step={50}
            value={amount}
            onChange={(e) => setAmount(Number(e.target.value))}
            className="w-full mt-8 accent-primary cursor-pointer"
          />

          <div className="flex justify-between text-[11px] font-mono text-muted-foreground mt-2">
            <span>$50 (MIN)</span>
            <span>$10,000 (MAX)</span>
          </div>
        </div>

        <div>
          <label className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Notes
          </label>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Add any notes for this payout configuration..."
            rows={2}
            className="w-full mt-4 p-8 text-xs rounded-lg border border-border bg-background focus:outline-none focus:ring-1 focus:ring-primary resize-none"
          />
        </div>
      </div>
    </div>
  );
}

/**
 * 4. Claimable Balance & Royalties Card
 * Matches the financial card from the reference screenshot.
 */
export function ClaimableBalancePreview() {
  return (
    <div className="flex flex-col p-16 rounded-xl bg-card/60 border border-border/70 select-none">
      <div className="flex items-center justify-between">
        <span className="text-[11px] text-muted-foreground font-medium">Claimable Balance</span>
        <span className="inline-flex items-center gap-4 text-[11px] font-semibold px-6 py-1 rounded-full bg-amber-500/10 text-amber-500 border border-amber-500/20">
          <span className="size-5 rounded-full bg-amber-500 animate-pulse" />
          Pending Setup
        </span>
      </div>

      <div className="mt-8 mb-12">
        <div className="text-28 font-bold font-mono text-foreground leading-none tracking-tight">
          $1,211.29
        </div>
      </div>

      <div className="space-y-6 pt-10 border-t border-border/40 text-xs">
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground">Net Royalties</span>
          <span className="font-mono font-medium text-foreground">$1,248.75</span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground">Processing Fee</span>
          <span className="font-mono text-destructive">-$37.46</span>
        </div>
        <div className="flex items-center justify-between pt-6 border-t border-border/30 font-semibold">
          <span className="text-foreground">Total Ready to Claim</span>
          <span className="font-mono text-foreground">$1,211.29 USD</span>
        </div>
      </div>

      <p className="text-[11px] text-muted-foreground mt-12 leading-relaxed">
        Once your destination account is connected, balances over $10.00 are automatically eligible
        for monthly distribution.
      </p>
    </div>
  );
}

/**
 * 5. Notification & Alert Dispatcher
 * Matches the interactive toggle checklist from the reference screenshot.
 */
export function NotificationDispatcherPreview() {
  const [alerts, setAlerts] = useState({
    transactions: true,
    security: true,
    milestones: false,
  });

  const toggleAlert = (key: keyof typeof alerts) => {
    setAlerts((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="flex flex-col p-16 rounded-xl bg-card/60 border border-border/70 select-none">
      <div className="flex items-center justify-between border-b border-border/50 pb-10">
        <div>
          <h4 className="text-xs font-semibold text-foreground">Notifications</h4>
          <p className="text-[11px] text-muted-foreground">
            Configure event dispatch and push alerts
          </p>
        </div>
        <Bell className="size-14 text-muted-foreground" />
      </div>

      <div className="mt-12 space-y-10">
        <label
          onClick={() => toggleAlert("transactions")}
          className="flex items-start gap-10 p-8 rounded-lg hover:bg-muted/40 cursor-pointer transition"
        >
          <div
            className={`size-16 rounded flex items-center justify-center shrink-0 mt-2 border transition ${
              alerts.transactions
                ? "bg-primary border-primary text-primary-foreground"
                : "border-border bg-background"
            }`}
          >
            {alerts.transactions && <Check className="size-11 stroke-3" />}
          </div>
          <div>
            <div className="text-xs font-medium text-foreground">Transaction alerts</div>
            <div className="text-[11px] text-muted-foreground mt-1">
              Deposits, withdrawals, and incoming transfers.
            </div>
          </div>
        </label>

        <label
          onClick={() => toggleAlert("security")}
          className="flex items-start gap-10 p-8 rounded-lg hover:bg-muted/40 cursor-pointer transition"
        >
          <div
            className={`size-16 rounded flex items-center justify-center shrink-0 mt-2 border transition ${
              alerts.security
                ? "bg-primary border-primary text-primary-foreground"
                : "border-border bg-background"
            }`}
          >
            {alerts.security && <Check className="size-11 stroke-3" />}
          </div>
          <div>
            <div className="text-xs font-medium text-foreground">Security alerts</div>
            <div className="text-[11px] text-muted-foreground mt-1">
              Login attempts, credential updates, and IP changes.
            </div>
          </div>
        </label>

        <label
          onClick={() => toggleAlert("milestones")}
          className="flex items-start gap-10 p-8 rounded-lg hover:bg-muted/40 cursor-pointer transition"
        >
          <div
            className={`size-16 rounded flex items-center justify-center shrink-0 mt-2 border transition ${
              alerts.milestones
                ? "bg-primary border-primary text-primary-foreground"
                : "border-border bg-background"
            }`}
          >
            {alerts.milestones && <Check className="size-11 stroke-3" />}
          </div>
          <div>
            <div className="text-xs font-medium text-foreground">Goal milestones</div>
            <div className="text-[11px] text-muted-foreground mt-1">
              Progress pings at 25%, 50%, 75%, and 100%.
            </div>
          </div>
        </label>
      </div>
    </div>
  );
}

const CHAT_PROVIDERS = [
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

const CHAT_MODELS = CHAT_PROVIDERS.flatMap((provider) => provider.models);

const CHAT_EFFORTS = [
  { id: "low", name: "Low" },
  { id: "medium", name: "Medium" },
  { id: "high", name: "High" },
];

/**
 * 6. Quick Chat & Assistant Console
 * Matches the conversational AI prompt card from the reference screenshot.
 */
export function ChatAssistantPreview() {
  const [inputVal, setInputVal] = useState("");
  const [model, setModel] = useState(CHAT_MODELS[0]!.id);
  const [effort, setEffort] = useState(CHAT_EFFORTS[1]!.id);
  const [messages, setMessages] = useState<string[]>([
    "Explain difference between UTC and GMT with daylight shifts",
  ]);

  const currentModel = CHAT_MODELS.find((item) => item.id === model) ?? CHAT_MODELS[0]!;
  const currentEffort = CHAT_EFFORTS.find((item) => item.id === effort) ?? CHAT_EFFORTS[1]!;
  const canSend = inputVal.trim().length > 0;

  const handleSend = () => {
    if (!canSend) return;
    setMessages((prev) => [...prev, inputVal.trim()]);
    toast.success(`Dispatched query to ${currentModel.name} [Effort: ${currentEffort.name}]`);
    setInputVal("");
  };

  return (
    <div className="flex flex-col p-16 rounded-xl bg-card/60 border border-border/70 select-none">
      <div className="flex items-center justify-between border-b border-border/50 pb-10">
        <div className="flex items-center gap-6">
          <MessageSquare className="size-13 text-primary" />
          <h4 className="text-xs font-semibold text-foreground">New Chat</h4>
        </div>
        <button
          type="button"
          onClick={() => setMessages([])}
          className="p-4 rounded hover:bg-muted text-muted-foreground hover:text-foreground transition"
          title="Reset conversation"
        >
          <RefreshCw className="size-11" />
        </button>
      </div>

      <div className="my-12 text-center space-y-4">
        <div className="size-32 rounded-xl bg-primary/10 text-primary flex items-center justify-center mx-auto border border-primary/20 shadow-xs">
          <Sparkles className="size-16" />
        </div>
        <h5 className="text-xs font-bold text-foreground">Morning, shadcn!</h5>
        <p className="text-[11px] text-muted-foreground max-w-220 mx-auto">
          What are we working on today? Press send to start a new conversation
        </p>
      </div>

      <div className="space-y-6 max-h-90 overflow-y-auto mb-12">
        {messages.map((m, idx) => (
          <div
            key={idx}
            className="p-8 rounded-lg bg-muted/40 border border-border/40 text-[11px] text-foreground font-mono"
          >
            &gt; {m}
          </div>
        ))}
      </div>

      {/* InputGroup with DropdownMenu model and effort selectors */}
      <InputGroup>
        <InputGroupTextarea
          value={inputVal}
          onChange={(event) => setInputVal(event.target.value)}
          placeholder="Ask the agent to change your code..."
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              handleSend();
            }
          }}
          className="p-3 text-xs"
        />
        <InputGroupAddon align="block-end">
          <InputGroupButton
            type="button"
            size="icon-sm"
            variant="outline"
            className="rounded-full"
            disabled={!canSend}
            aria-label="Attach"
          >
            <PlusIcon className="size-13" />
          </InputGroupButton>

          {/* Model Selector Dropdown */}
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <InputGroupButton
                  size="sm"
                  variant="outline"
                  aria-label={`Model: ${currentModel.name}`}
                  className="ml-auto text-[11px]"
                >
                  {currentModel.name}
                  <ChevronDownIcon className="size-12" />
                </InputGroupButton>
              }
            />
            <DropdownMenuContent
              align="start"
              className="w-48 bg-card border border-border shadow-xl"
            >
              <DropdownMenuRadioGroup value={model} onValueChange={setModel}>
                {CHAT_PROVIDERS.map((provider, index) => (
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

          {/* Effort Selector Dropdown */}
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <InputGroupButton
                  size="sm"
                  variant="outline"
                  aria-label={`Effort: ${currentEffort.name}`}
                  className="text-[11px]"
                >
                  <span className="text-muted-foreground mr-1">Effort:</span>
                  {currentEffort.name}
                  <ChevronDownIcon className="size-12" />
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
                  {CHAT_EFFORTS.map((item) => (
                    <DropdownMenuRadioItem key={item.id} value={item.id} closeOnClick>
                      {item.name}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>

          <InputGroupButton
            type="button"
            size="icon-sm"
            variant="default"
            className="rounded-full"
            disabled={!canSend}
            onClick={handleSend}
            aria-label="Send"
          >
            <ArrowUpIcon className="size-13" />
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}
