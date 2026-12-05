import "@/features/databases/monaco-setup";
import Editor from "@monaco-editor/react";
import { useDarkMode } from "./use-dark-mode";

export interface ScriptEditorProps {
  value: string;
  onChange: (value: string) => void;
  readOnly: boolean;
  ariaLabel: string;
}

export function ScriptEditor({ value, onChange, readOnly, ariaLabel }: ScriptEditorProps) {
  const dark = useDarkMode();
  return (
    <div className="h-full min-h-0 overflow-hidden rounded-control border border-line bg-canvas">
      <Editor
        height="100%"
        width="100%"
        language="javascript"
        theme={dark ? "tester-dark" : "tester-light"}
        value={value}
        onChange={(next) => onChange(next ?? "")}
        options={{
          ariaLabel,
          automaticLayout: true,
          minimap: { enabled: false },
          fontSize: 12,
          lineNumbers: "on",
          scrollBeyondLastLine: false,
          wordWrap: "on",
          padding: { top: 8, bottom: 8 },
          readOnly,
          tabSize: 2,
          overviewRulerLanes: 0,
          hideCursorInOverviewRuler: true,
        }}
      />
    </div>
  );
}
