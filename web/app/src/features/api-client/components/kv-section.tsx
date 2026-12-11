import { CheckCircle2, HelpCircle, Plus, SquarePen, Table, Trash2 } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { bulkTextToRows, rowsToBulkText } from "../model";
import { type KvRow, KvTable } from "./kv-table";
import { SECTION_BAR_CLASS } from "./panel-chrome";

export interface KvSectionProps {
  title: string;
  rows: KvRow[];
  onChange: (rows: KvRow[]) => void;
  hint?: ReactNode;
  helpUrl?: string;
  helpTitle?: string;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
  descriptionPlaceholder?: string;
  allowDescription?: boolean;
  allowSecret?: boolean;
  allowFile?: boolean;
  allowBulkEdit?: boolean;
  readOnly?: boolean;
  secretValuesOnly?: boolean;
  className?: string;
  tableClassName?: string;
  headerRight?: ReactNode;
}

export function KvSection({
  title,
  rows,
  onChange,
  hint,
  helpUrl,
  helpTitle = "Help & Documentation",
  keyPlaceholder = "Key",
  valuePlaceholder = "Value",
  descriptionPlaceholder = "Description",
  allowDescription = true,
  allowSecret = false,
  allowFile = false,
  allowBulkEdit = true,
  readOnly = false,
  secretValuesOnly = false,
  className,
  tableClassName,
  headerRight,
}: KvSectionProps) {
  const enabledCount = useMemo(() => rows.filter((r) => r.enabled).length, [rows]);
  const anyEnabled = useMemo(() => rows.some((r) => r.enabled), [rows]);

  const canBulkEdit = allowBulkEdit && !allowSecret && !allowFile && !secretValuesOnly && !readOnly;
  const [isBulkEdit, setIsBulkEdit] = useState(false);
  const [bulkText, setBulkText] = useState("");
  const isInternalChange = useRef(false);

  // Sync bulk text when rows change externally (e.g. URL change or tab switch)
  useEffect(() => {
    if (isInternalChange.current) {
      isInternalChange.current = false;
      return;
    }
    if (isBulkEdit) {
      setBulkText(rowsToBulkText(rows));
    }
  }, [rows, isBulkEdit]);

  const handleToggleBulkEdit = () => {
    if (isBulkEdit) {
      setIsBulkEdit(false);
    } else {
      setBulkText(rowsToBulkText(rows));
      setIsBulkEdit(true);
    }
  };

  const handleBulkTextChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const text = e.target.value;
    setBulkText(text);
    isInternalChange.current = true;
    onChange(bulkTextToRows(text));
  };

  const handleClearAll = () => {
    if (readOnly) return;
    if (isBulkEdit) {
      setBulkText("");
    }
    onChange([]);
  };

  const handleToggleAll = () => {
    if (readOnly || rows.length === 0) return;
    onChange(rows.map((r) => ({ ...r, enabled: !anyEnabled })));
  };

  const handleAddRow = () => {
    if (readOnly) return;
    if (isBulkEdit) {
      const separator = bulkText && !bulkText.endsWith("\n") ? "\n" : "";
      const next = `${bulkText}${separator}${keyPlaceholder.toLowerCase()}:${valuePlaceholder.toLowerCase()}`;
      setBulkText(next);
      isInternalChange.current = true;
      onChange(bulkTextToRows(next));
      return;
    }
    onChange([
      ...rows,
      {
        key: "",
        value: "",
        enabled: true,
        description: allowDescription ? "" : undefined,
      },
    ]);
  };

  return (
    <div className={cn("flex min-h-0 min-w-0 flex-col shrink-0 overflow-hidden", className)}>
      {/* Toolbar header */}
      <div className={SECTION_BAR_CLASS}>
        <div className="flex items-center gap-8 min-w-0">
          <span className="text-[13px] font-semibold text-primary">{title}</span>
          {rows.length > 0 && (
            <Badge
              variant="secondary"
              className="!text-[11px] px-5 py-0.5 font-mono tabular-nums text-secondary"
            >
              {enabledCount}/{rows.length}
            </Badge>
          )}
        </div>

        <div className="flex items-center gap-4">
          {headerRight}

          {helpUrl && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    onClick={() => window.open(helpUrl, "_blank", "noopener,noreferrer")}
                    className="text-secondary hover:text-primary transition-colors"
                  >
                    <HelpCircle className="size-15" />
                  </Button>
                }
              />
              <TooltipContent side="bottom" sideOffset={6}>
                <p>{helpTitle}</p>
              </TooltipContent>
            </Tooltip>
          )}

          {!readOnly && (
            <>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      disabled={rows.length === 0 && (!isBulkEdit || !bulkText)}
                      onClick={handleClearAll}
                      className="text-secondary hover:text-rose-500 transition-colors"
                    >
                      <Trash2 className="size-15" />
                    </Button>
                  }
                />
                <TooltipContent side="bottom" sideOffset={6}>
                  <p>{`Clear all ${title.toLowerCase()}`}</p>
                </TooltipContent>
              </Tooltip>

              {canBulkEdit && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        variant={isBulkEdit ? "secondary" : "ghost"}
                        size="icon-xs"
                        onClick={handleToggleBulkEdit}
                        className={cn(
                          "text-secondary hover:text-primary transition-colors",
                          isBulkEdit && "text-action bg-subtle border border-line/60",
                        )}
                      >
                        {isBulkEdit ? (
                          <Table className="size-15 text-action" />
                        ) : (
                          <SquarePen className="size-15" />
                        )}
                      </Button>
                    }
                  />
                  <TooltipContent side="bottom" sideOffset={6}>
                    <p>{isBulkEdit ? "Key-Value edit" : "Bulk edit"}</p>
                  </TooltipContent>
                </Tooltip>
              )}

              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      onClick={handleAddRow}
                      className="text-secondary hover:text-primary transition-colors"
                    >
                      <Plus className="size-15" />
                    </Button>
                  }
                />
                <TooltipContent side="bottom" sideOffset={6}>
                  <p>{`Add new ${keyPlaceholder.toLowerCase()}`}</p>
                </TooltipContent>
              </Tooltip>
            </>
          )}
        </div>
      </div>

      {/* Editor Area: Bulk Edit textarea OR Key-Value Table */}
      {isBulkEdit ? (
        <div className="flex min-h-[160px] flex-1 flex-col p-12">
          <div className="flex items-center justify-between pb-6 text-caption text-secondary">
            <span>
              Format: <code className="font-mono text-primary font-medium">key:value</code>. Prefix
              with <code className="font-mono text-primary font-medium">//</code> to disable.
            </span>
            <span className="font-mono tabular-nums text-caption text-secondary">
              {rows.length} {rows.length === 1 ? "row" : "rows"}
            </span>
          </div>
          <textarea
            value={bulkText}
            onChange={handleBulkTextChange}
            placeholder={`key:value\n//disabled_key:value\nkey2:value2 // optional description`}
            className="w-full min-h-[140px] flex-1 resize-y rounded-control border border-line bg-canvas p-10 font-mono text-caption text-primary placeholder:text-secondary/40 focus-visible:outline-2 focus-visible:outline-line-focus leading-relaxed select-text"
            spellCheck={false}
            autoCapitalize="none"
            autoCorrect="off"
          />
        </div>
      ) : (
        <div className={cn("min-w-0 w-full flex-1 overflow-hidden", tableClassName)}>
          <KvTable
            rows={rows}
            onChange={onChange}
            keyPlaceholder={keyPlaceholder}
            valuePlaceholder={valuePlaceholder}
            descriptionPlaceholder={descriptionPlaceholder}
            allowDescription={allowDescription}
            allowSecret={allowSecret}
            allowFile={allowFile}
            readOnly={readOnly}
            secretValuesOnly={secretValuesOnly}
            hideHeader
            bare
          />
        </div>
      )}

      {/* Footer hint */}
      {hint && (
        <div className="shrink-0 border-t border-line px-12 py-6 text-caption text-secondary">
          {hint}
        </div>
      )}
    </div>
  );
}
