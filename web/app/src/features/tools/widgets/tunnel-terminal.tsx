import { Check, Copy, Loader2, Play, Terminal as TerminalIcon, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { get, post } from "@/api/client";
import { toast } from "@/components/ui/sonner";
import type { WidgetInstanceNode } from "../ast";

interface TunnelOption {
  id: string;
  name: string;
  enabled: boolean;
  state?: string;
}

interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
  truncated?: boolean;
}

export interface TunnelTerminalWidgetProps {
  node?: WidgetInstanceNode;
  id?: string;
  config?: Record<string, any>;
  emitOutput?: (portName: string, value: any) => void;
}

export function TunnelTerminalWidget({ config, emitOutput }: TunnelTerminalWidgetProps) {
  const [tunnels, setTunnels] = useState<TunnelOption[]>([]);
  const [tunnelId, setTunnelId] = useState<string>(String(config?.tunnelId ?? ""));
  const [command, setCommand] = useState<string>(String(config?.command ?? "uptime"));
  const [running, setRunning] = useState(false);
  const [copied, setCopied] = useState(false);
  const [result, setResult] = useState<ExecResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void get<{ tunnels?: TunnelOption[] }>("/api/tunnels")
      .then((res) => {
        if (!active) return;
        const list = res.tunnels ?? [];
        setTunnels(list);
        if (!tunnelId && list.length > 0 && list[0]) {
          setTunnelId(list[0].id);
        }
      })
      .catch(() => {
        if (active) setTunnels([]);
      });
    return () => {
      active = false;
    };
  }, [tunnelId]);

  async function runCommand() {
    if (!tunnelId || !command.trim() || running) return;
    setRunning(true);
    setError(null);
    try {
      const res = await post<ExecResult>(`/api/tunnels/${tunnelId}/exec`, {
        command: command.trim(),
        timeout: Number(config?.timeout ?? 60),
      });
      setResult(res);
      emitOutput?.("onOutput", res.stdout || res.stderr);
      emitOutput?.("onExitCode", res.exitCode);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to run command on tunnel.";
      setError(msg);
      toast.error(msg);
    } finally {
      setRunning(false);
    }
  }

  function copyOutput() {
    const text = [result?.stdout, result?.stderr].filter(Boolean).join("\n");
    if (!text) return;
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  }

  const combinedOutput = result
    ? [result.stdout, result.stderr].filter(Boolean).join("\n") || "(no output)"
    : "";

  return (
    <div className="flex h-full flex-col gap-[10px] rounded-[8px] border border-[#e5e5e5] bg-white p-[12px] font-[family-name:var(--font-geist)] dark:border-white/15 dark:bg-[#09090b]">
      <div className="flex flex-wrap items-center gap-[8px]">
        <div className="flex items-center gap-[6px] text-[13px] font-medium text-[#0a0a0a] dark:text-[#fafafa]">
          <TerminalIcon className="size-[15px]" />
          <span>Tunnel Terminal</span>
        </div>
        <select
          aria-label="SSH tunnel"
          value={tunnelId}
          onChange={(e) => setTunnelId(e.target.value)}
          disabled={running || tunnels.length === 0}
          className="h-[32px] min-w-[160px] rounded-[6px] border border-[#e5e5e5] bg-transparent px-[8px] text-[13px] text-[#0a0a0a] outline-none focus-visible:ring-[2px] focus-visible:ring-[#a3a3a3]/50 dark:border-white/15 dark:bg-white/[0.045] dark:text-[#fafafa]"
        >
          {tunnels.length === 0 && <option value="">No tunnels available</option>}
          {tunnels.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <input
          type="text"
          aria-label="Remote command"
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void runCommand();
            }
          }}
          placeholder="Enter command to run over tunnel..."
          disabled={running}
          className="h-[32px] min-w-[200px] flex-1 rounded-[6px] border border-[#e5e5e5] bg-transparent px-[10px] font-mono text-[12px] text-[#0a0a0a] outline-none placeholder:text-[#737373] focus-visible:ring-[2px] focus-visible:ring-[#a3a3a3]/50 dark:border-white/15 dark:bg-white/[0.045] dark:text-[#fafafa] dark:placeholder:text-[#a3a3a3]"
        />
        <button
          type="button"
          onClick={() => void runCommand()}
          disabled={running || !tunnelId || !command.trim()}
          className="inline-flex h-[32px] cursor-pointer items-center gap-[6px] rounded-[6px] bg-[#171717] px-[12px] text-[13px] font-medium text-[#fafafa] transition-colors hover:bg-[#171717]/90 disabled:pointer-events-none disabled:opacity-50 dark:bg-[#e5e5e5] dark:text-[#171717] dark:hover:bg-[#e5e5e5]/90"
        >
          {running ? (
            <Loader2 className="size-[14px] animate-spin" />
          ) : (
            <Play className="size-[14px]" />
          )}
          <span>{running ? "Running…" : "Run"}</span>
        </button>
      </div>

      <div className="flex min-h-[140px] flex-1 flex-col overflow-hidden rounded-[6px] border border-[#e5e5e5] bg-[#0a0a0a] text-[#e5e5e5] dark:border-white/15">
        <div className="flex items-center justify-between border-b border-white/10 px-[10px] py-[6px] text-[11px] text-[#a3a3a3]">
          <div className="flex items-center gap-[8px]">
            <span>Output</span>
            {result && (
              <>
                <span
                  className={
                    result.exitCode === 0
                      ? "rounded-[4px] bg-emerald-500/15 px-[6px] py-[1px] font-medium text-emerald-400"
                      : "rounded-[4px] bg-red-500/15 px-[6px] py-[1px] font-medium text-red-400"
                  }
                >
                  exit {result.exitCode}
                </span>
                <span>{result.durationMs}ms</span>
                {result.truncated && <span className="text-amber-400">(truncated)</span>}
              </>
            )}
          </div>
          <div className="flex items-center gap-[4px]">
            <button
              type="button"
              onClick={copyOutput}
              disabled={!result}
              aria-label="Copy output"
              className="rounded-[4px] p-[4px] hover:bg-white/10 disabled:opacity-40"
            >
              {copied ? <Check className="size-[13px]" /> : <Copy className="size-[13px]" />}
            </button>
            <button
              type="button"
              onClick={() => {
                setResult(null);
                setError(null);
              }}
              disabled={!result && !error}
              aria-label="Clear output"
              className="rounded-[4px] p-[4px] hover:bg-white/10 disabled:opacity-40"
            >
              <Trash2 className="size-[13px]" />
            </button>
          </div>
        </div>
        <pre className="flex-1 overflow-auto p-[10px] font-mono text-[12px] leading-[18px] whitespace-pre-wrap break-words">
          {error ? (
            <span className="text-red-400">{error}</span>
          ) : result ? (
            combinedOutput
          ) : (
            <span className="text-[#737373]">Ready. Select a tunnel and run a command.</span>
          )}
        </pre>
      </div>
    </div>
  );
}
