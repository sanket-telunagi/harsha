import { Check, ChevronDown, FileCode2, RefreshCw, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ConfigMapListItem } from "./api";

export interface ConfigMapComboboxProps {
  items: ConfigMapListItem[];
  value: string;
  onSelect: (name: string) => void;
  onRefresh?: () => void;
  isLoading?: boolean;
  disabled?: boolean;
  metadataOnly?: boolean;
}

export function ConfigMapCombobox({
  items,
  value,
  onSelect,
  onRefresh,
  isLoading = false,
  disabled = false,
  metadataOnly = true,
}: ConfigMapComboboxProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlightIdx, setHighlightIdx] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => item.name.toLowerCase().includes(q));
  }, [items, query]);

  useEffect(() => {
    setHighlightIdx(0);
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [open]);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 0);
    } else {
      setQuery("");
    }
  }, [open]);

  const handleSelect = (name: string) => {
    onSelect(name);
    setOpen(false);
  };

  const selectedItem = items.find((item) => item.name === value);

  return (
    <div ref={containerRef} className="relative flex items-center gap-6 w-full">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
        data-testid="k8s-configmap-dropdown-trigger"
        className="flex-1 h-34 px-10 rounded-md border border-input bg-background hover:bg-muted/40 disabled:opacity-50 flex items-center justify-between gap-8 text-xs transition cursor-pointer min-w-0"
      >
        <div className="flex items-center gap-8 min-w-0">
          <FileCode2 className="size-13 text-muted-foreground shrink-0" />
          {value ? (
            <span className="font-mono font-medium text-foreground truncate">{value}</span>
          ) : (
            <span className="text-muted-foreground truncate">
              {items.length === 0
                ? "Connect to list ConfigMaps..."
                : `Select ConfigMap (${items.length} available)...`}
            </span>
          )}
        </div>
        <div className="flex items-center gap-6 shrink-0">
          {selectedItem && selectedItem.keysCount > 0 && (
            <span className="px-6 py-1 rounded bg-subtle text-[10px] font-mono text-muted-foreground">
              {selectedItem.keysCount} keys
            </span>
          )}
          <ChevronDown className="size-13 text-muted-foreground" />
        </div>
      </button>

      {onRefresh && (
        <button
          type="button"
          onClick={onRefresh}
          disabled={disabled || isLoading}
          title="Refresh ConfigMap list (metadata only)"
          data-testid="k8s-refresh-configmaps-btn"
          className="size-34 rounded-md border border-border bg-background hover:bg-muted disabled:opacity-50 flex items-center justify-center text-muted-foreground hover:text-foreground transition shrink-0 cursor-pointer"
        >
          <RefreshCw className={`size-13 ${isLoading ? "animate-spin" : ""}`} />
        </button>
      )}

      {open && (
        <div
          data-testid="k8s-configmap-dropdown-menu"
          className="absolute left-0 top-full mt-4 w-full z-40 rounded-lg border border-border bg-card shadow-xl overflow-hidden animate-in fade-in-0 zoom-in-95"
        >
          <div className="p-8 border-b border-border/60 bg-canvas/70 flex items-center gap-6">
            <Search className="size-13 text-muted-foreground shrink-0" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setHighlightIdx((i) => Math.min(i + 1, Math.max(0, filtered.length - 1)));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setHighlightIdx((i) => Math.max(i - 1, 0));
                } else if (e.key === "Enter" && filtered[highlightIdx]) {
                  e.preventDefault();
                  handleSelect(filtered[highlightIdx]!.name);
                } else if (e.key === "Escape") {
                  setOpen(false);
                }
              }}
              placeholder="Search ConfigMap name..."
              data-testid="k8s-configmap-search-input"
              className="flex-1 bg-transparent text-xs font-mono text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                className="p-2 rounded hover:bg-muted text-muted-foreground"
              >
                <X className="size-12" />
              </button>
            )}
          </div>

          <div className="max-h-240 overflow-y-auto py-4">
            {filtered.length === 0 ? (
              <div className="px-12 py-16 text-center text-xs text-muted-foreground">
                {items.length === 0
                  ? "No ConfigMaps found in this namespace."
                  : `No ConfigMaps matching "${query}".`}
              </div>
            ) : (
              filtered.map((item, idx) => {
                const isSelected = item.name === value;
                const isHighlighted = idx === highlightIdx;
                return (
                  <button
                    key={item.name}
                    type="button"
                    onClick={() => handleSelect(item.name)}
                    onMouseEnter={() => setHighlightIdx(idx)}
                    data-testid={`k8s-configmap-option-${item.name}`}
                    className={`w-full px-10 py-6 text-left flex items-center justify-between gap-8 text-xs transition cursor-pointer ${
                      isHighlighted
                        ? "bg-accent-soft/70 text-foreground"
                        : isSelected
                          ? "bg-subtle text-foreground"
                          : "text-foreground hover:bg-muted/50"
                    }`}
                  >
                    <div className="flex items-center gap-6 min-w-0">
                      <Check
                        className={`size-12 shrink-0 ${
                          isSelected ? "text-primary opacity-100" : "opacity-0"
                        }`}
                      />
                      <span className="font-mono truncate">{item.name}</span>
                    </div>
                    <span className="text-[10px] font-mono text-muted-foreground shrink-0">
                      {item.keysCount > 0
                        ? `${item.keysCount} keys`
                        : item.resourceVersion
                          ? `rv:${item.resourceVersion}`
                          : ""}
                    </span>
                  </button>
                );
              })
            )}
          </div>

          <div className="px-10 py-5 border-t border-border/60 bg-canvas/50 flex items-center justify-between text-[10px] text-muted-foreground">
            <span>
              {filtered.length} of {items.length} ConfigMaps
            </span>
            <span className="font-mono">
              {metadataOnly ? "Metadata-only (zero data transfer)" : "Names cached"}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
