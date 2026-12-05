import { Filter, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  UiSdkPopover,
  UiSdkPopoverContent,
  UiSdkPopoverTrigger,
} from "@/components/ui-sdk/popover";
import {
  UiSdkSelect,
  UiSdkSelectContent,
  UiSdkSelectItem,
  UiSdkSelectTrigger,
  UiSdkSelectValue,
} from "@/components/ui-sdk/select";
import type { FilterOperator, TableColumn, TableFilter } from "../types";

export interface FilterBuilderProps {
  columns: TableColumn[];
  filters: TableFilter[];
  onChange: (filters: TableFilter[]) => void;
}

const OPERATORS_BY_TYPE: Record<string, { op: FilterOperator; label: string }[]> = {
  text: [
    { op: "contains", label: "Contains" },
    { op: "notContains", label: "Does not contain" },
    { op: "equals", label: "Is" },
    { op: "notEquals", label: "Is not" },
    { op: "isEmpty", label: "Is empty" },
    { op: "isNotEmpty", label: "Is not empty" },
  ],
  person: [
    { op: "contains", label: "Contains" },
    { op: "equals", label: "Is" },
    { op: "isEmpty", label: "Is empty" },
    { op: "isNotEmpty", label: "Is not empty" },
  ],
  sequence: [
    { op: "contains", label: "Contains" },
    { op: "equals", label: "Is" },
    { op: "isEmpty", label: "Is empty" },
    { op: "isNotEmpty", label: "Is not empty" },
  ],
  number: [
    { op: "equals", label: "=" },
    { op: "notEquals", label: "≠" },
    { op: "greaterThan", label: ">" },
    { op: "lessThan", label: "<" },
    { op: "isEmpty", label: "Is empty" },
    { op: "isNotEmpty", label: "Is not empty" },
  ],
  rating: [
    { op: "equals", label: "=" },
    { op: "greaterThan", label: ">" },
    { op: "lessThan", label: "<" },
  ],
  progress: [
    { op: "equals", label: "=" },
    { op: "greaterThan", label: ">" },
    { op: "lessThan", label: "<" },
  ],
  select: [
    { op: "equals", label: "Is" },
    { op: "notEquals", label: "Is not" },
    { op: "isEmpty", label: "Is empty" },
    { op: "isNotEmpty", label: "Is not empty" },
  ],
  status: [
    { op: "equals", label: "Is" },
    { op: "notEquals", label: "Is not" },
    { op: "isEmpty", label: "Is empty" },
    { op: "isNotEmpty", label: "Is not empty" },
  ],
  multiSelect: [
    { op: "hasTag", label: "Contains" },
    { op: "isEmpty", label: "Is empty" },
    { op: "isNotEmpty", label: "Is not empty" },
  ],
  checkbox: [
    { op: "isChecked", label: "Is checked" },
    { op: "isUnchecked", label: "Is unchecked" },
  ],
  date: [
    { op: "equals", label: "Is" },
    { op: "greaterThan", label: "Is after" },
    { op: "lessThan", label: "Is before" },
    { op: "isEmpty", label: "Is empty" },
  ],
  url: [
    { op: "contains", label: "Contains" },
    { op: "isEmpty", label: "Is empty" },
    { op: "isNotEmpty", label: "Is not empty" },
  ],
  email: [
    { op: "contains", label: "Contains" },
    { op: "isEmpty", label: "Is empty" },
    { op: "isNotEmpty", label: "Is not empty" },
  ],
  json: [
    { op: "isEmpty", label: "Is empty" },
    { op: "isNotEmpty", label: "Is not empty" },
  ],
};

export function FilterRulesContent({ columns, filters, onChange }: FilterBuilderProps) {
  const handleAddFilter = () => {
    const firstCol = columns[0];
    if (!firstCol) return;
    const defaultOp = OPERATORS_BY_TYPE[firstCol.type]?.[0]?.op ?? "contains";
    onChange([
      ...filters,
      { id: `flt_${Date.now()}`, columnId: firstCol.id, operator: defaultOp, value: "" },
    ]);
  };

  return (
    <div className="flex flex-col gap-8">
      <div className="flex items-center justify-between pb-6 border-b border-line/60">
        <span className="text-caption font-semibold text-primary">Filter Rules</span>
        {filters.length > 0 && (
          <button
            type="button"
            onClick={() => onChange([])}
            className="text-eyebrow text-secondary hover:text-destructive cursor-pointer"
          >
            Clear all
          </button>
        )}
      </div>

      {filters.length === 0 ? (
        <div className="py-12 text-center">
          <p className="text-caption text-secondary mb-8">No active filters on this view.</p>
          <Button variant="outline" size="xs" onClick={handleAddFilter} className="gap-4">
            <Plus className="size-12" />
            <span>Add filter rule</span>
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-8">
          {filters.map((f, idx) => {
            const col = columns.find((c) => c.id === f.columnId) ?? columns[0];
            const ops = col ? (OPERATORS_BY_TYPE[col.type] ?? OPERATORS_BY_TYPE.text!) : [];
            const needsValue =
              f.operator !== "isEmpty" &&
              f.operator !== "isNotEmpty" &&
              f.operator !== "isChecked" &&
              f.operator !== "isUnchecked";

            return (
              <div key={f.id} className="flex items-center gap-6">
                <span className="w-42 text-eyebrow font-medium text-secondary shrink-0">
                  {idx === 0 ? "Where" : "And"}
                </span>

                <div className="w-[125px] shrink-0">
                  <UiSdkSelect
                    value={f.columnId}
                    onValueChange={(newColId) => {
                      const nextCol = columns.find((c) => c.id === newColId);
                      const nextOp = nextCol
                        ? (OPERATORS_BY_TYPE[nextCol.type]?.[0]?.op ?? "contains")
                        : "contains";
                      onChange(
                        filters.map((item) =>
                          item.id === f.id
                            ? { ...item, columnId: newColId, operator: nextOp, value: "" }
                            : item,
                        ),
                      );
                    }}
                  >
                    <UiSdkSelectTrigger className="h-28 text-caption">
                      <UiSdkSelectValue />
                    </UiSdkSelectTrigger>
                    <UiSdkSelectContent>
                      {columns.map((c) => (
                        <UiSdkSelectItem key={c.id} value={c.id}>
                          {c.name}
                        </UiSdkSelectItem>
                      ))}
                    </UiSdkSelectContent>
                  </UiSdkSelect>
                </div>

                <div className="w-[115px] shrink-0">
                  <UiSdkSelect
                    value={f.operator}
                    onValueChange={(op) =>
                      onChange(
                        filters.map((item) =>
                          item.id === f.id ? { ...item, operator: op as FilterOperator } : item,
                        ),
                      )
                    }
                  >
                    <UiSdkSelectTrigger className="h-28 text-caption">
                      <UiSdkSelectValue />
                    </UiSdkSelectTrigger>
                    <UiSdkSelectContent>
                      {ops.map((o) => (
                        <UiSdkSelectItem key={o.op} value={o.op}>
                          {o.label}
                        </UiSdkSelectItem>
                      ))}
                    </UiSdkSelectContent>
                  </UiSdkSelect>
                </div>

                {needsValue && (
                  <input
                    type="text"
                    placeholder="Value..."
                    value={f.value}
                    onChange={(e) =>
                      onChange(
                        filters.map((item) =>
                          item.id === f.id ? { ...item, value: e.target.value } : item,
                        ),
                      )
                    }
                    className="h-28 min-w-[90px] flex-1 rounded-md border border-line bg-canvas px-8 text-caption text-primary outline-none focus:border-[#2383e2]"
                  />
                )}

                <button
                  type="button"
                  onClick={() => onChange(filters.filter((item) => item.id !== f.id))}
                  aria-label="Remove filter rule"
                  className="flex size-24 items-center justify-center rounded text-secondary hover:bg-destructive/10 hover:text-destructive cursor-pointer shrink-0"
                >
                  <Trash2 className="size-12" />
                </button>
              </div>
            );
          })}

          <button
            type="button"
            onClick={handleAddFilter}
            className="mt-2 inline-flex w-fit items-center gap-4 rounded-md px-6 py-4 text-caption font-medium text-secondary hover:bg-subtle hover:text-primary cursor-pointer"
          >
            <Plus className="size-12" />
            <span>Add filter rule</span>
          </button>
        </div>
      )}
    </div>
  );
}

export function FilterBuilder({ columns, filters, onChange }: FilterBuilderProps) {
  return (
    <UiSdkPopover>
      <UiSdkPopoverTrigger
        className={`inline-flex h-26 items-center gap-5 rounded-md px-8 text-[12px] font-medium transition-colors cursor-pointer ${
          filters.length > 0
            ? "bg-[#2383e2]/12 text-[#2383e2]"
            : "text-secondary hover:bg-[var(--notion-hover)] hover:text-primary"
        }`}
      >
        <Filter className="size-13" />
        <span>Filter</span>
        {filters.length > 0 && (
          <span className="rounded-full bg-[#2383e2] px-5 py-0.5 text-[10px] font-semibold text-white">
            {filters.length}
          </span>
        )}
      </UiSdkPopoverTrigger>
      <UiSdkPopoverContent align="end" className="w-[460px] max-w-[94vw] p-12 bg-popover">
        <FilterRulesContent columns={columns} filters={filters} onChange={onChange} />
      </UiSdkPopoverContent>
    </UiSdkPopover>
  );
}

export default FilterBuilder;
