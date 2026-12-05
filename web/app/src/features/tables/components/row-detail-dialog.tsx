import type { SequenceSpec } from "../sequences-api";
import type { TableCellData, TableColumn, TableRow } from "../types";
import { NotionPagePeek } from "./notion-page-peek";

export interface RowDetailDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  row: TableRow | null;
  columns: TableColumn[];
  tableName?: string;
  readOnly?: boolean;
  isDark?: boolean;
  sequences?: SequenceSpec[];
  onUpdateCell?: (rowId: string, columnId: string, value: TableCellData) => void;
  onUpdateNotes?: (rowId: string, notes: string) => void;
  onUpdateRowBlocks?: (rowId: string, blocks: unknown[], markdown: string) => void;
  onUpdateRowIcon?: (rowId: string, icon: string | undefined) => void;
  onUpdateRowCover?: (rowId: string, cover: string | undefined) => void;
  onUpdateColumn?: (column: TableColumn) => void;
  onAddColumn?: (column: TableColumn) => void;
  onDuplicateRow?: (rowId: string) => void;
  onDeleteRow?: (rowId: string) => void;
}

export function RowDetailDialog(props: RowDetailDialogProps) {
  return <NotionPagePeek {...props} />;
}

export default RowDetailDialog;
