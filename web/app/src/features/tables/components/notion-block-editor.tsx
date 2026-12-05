import { filterSuggestionItems, type PartialBlock } from "@blocknote/core";
import {
  type DefaultReactSuggestionItem,
  getDefaultReactSlashMenuItems,
  SuggestionMenuController,
  useCreateBlockNote,
} from "@blocknote/react";
import { BlockNoteView } from "@blocknote/shadcn";
import "@blocknote/shadcn/style.css";
import { Hash, Sparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { createDebouncedTask } from "../lib/debounced-task";
import { type SequenceSpec, sequencesApi } from "../sequences-api";

export interface NotionBlockEditorProps {
  docKey: string;
  initialBlocks?: unknown[];
  initialMarkdown?: string;
  editable?: boolean;
  compact?: boolean;
  sequences?: SequenceSpec[];
  onChangeBlocks?: (blocks: unknown[], markdown: string) => void;
  className?: string;
}

interface PendingBlockChange {
  blocks: PartialBlock[];
  onChange: NonNullable<NotionBlockEditorProps["onChangeBlocks"]>;
  serialize: () => string;
}

function useSafeDarkMode(): boolean {
  const [dark, setDark] = useState(() =>
    typeof document !== "undefined" ? document.documentElement.classList.contains("dark") : false,
  );
  useEffect(() => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(() => {
      setDark(document.documentElement.classList.contains("dark"));
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);
  return dark;
}

export function NotionBlockEditor({
  docKey,
  initialBlocks,
  initialMarkdown,
  editable = true,
  compact = false,
  sequences = [],
  onChangeBlocks,
  className,
}: NotionBlockEditorProps) {
  const isDark = useSafeDarkMode();
  const initializedKeyRef = useRef<string>("");
  const isHydratingRef = useRef(false);
  const pendingChangeRef = useRef<PendingBlockChange | null>(null);
  const deferredChange = useMemo(
    () =>
      createDebouncedTask(() => {
        const pending = pendingChangeRef.current;
        pendingChangeRef.current = null;
        if (!pending) return;
        let markdown = "";
        try {
          markdown = pending.serialize();
        } catch {
          // Keep the structured blocks if markdown export fails.
        }
        pending.onChange(pending.blocks, markdown);
      }, 250),
    [],
  );

  const safeInitialContent = useMemo(() => {
    if (Array.isArray(initialBlocks) && initialBlocks.length > 0) {
      return initialBlocks as PartialBlock[];
    }
    return undefined;
  }, [docKey]); // Only recalculate when switching document

  const editor = useCreateBlockNote(
    {
      initialContent: safeInitialContent,
    },
    [docKey],
  );

  useEffect(() => () => deferredChange.flush(), [deferredChange, docKey]);

  // Hydrate markdown fallback if no structured blocks exist yet
  useEffect(() => {
    if (initializedKeyRef.current === docKey) return;
    initializedKeyRef.current = docKey;

    if (
      (!Array.isArray(initialBlocks) || initialBlocks.length === 0) &&
      initialMarkdown &&
      initialMarkdown.trim().length > 0
    ) {
      try {
        isHydratingRef.current = true;
        const parsed = editor.tryParseMarkdownToBlocks(initialMarkdown);
        if (parsed.length > 0) {
          editor.replaceBlocks(editor.document, parsed);
        }
      } catch {
        // Ignore markdown parse failures gracefully
      } finally {
        isHydratingRef.current = false;
      }
    }
  }, [docKey, editor, initialBlocks, initialMarkdown]);

  const handleChange = () => {
    if (isHydratingRef.current || !onChangeBlocks) return;
    const blocks = editor.document;
    pendingChangeRef.current = {
      blocks,
      onChange: onChangeBlocks,
      serialize: () => editor.blocksToMarkdownLossy(blocks),
    };
    deferredChange.schedule();
  };

  const getCustomSlashMenuItems = (query: string): DefaultReactSuggestionItem[] => {
    const defaults = getDefaultReactSlashMenuItems(editor);

    const sequenceItems: DefaultReactSuggestionItem[] = sequences.flatMap((seq) => [
      {
        title: `Sequence Token: ${seq.name}`,
        subtext: `Insert {{$seq('${seq.name}')}} placeholder`,
        group: "Sequences",
        icon: <Hash className="size-16 text-sky-500" />,
        aliases: ["seq", "sequence", seq.name.toLowerCase()],
        onItemClick: () => {
          editor.insertInlineContent([
            {
              type: "text",
              text: `{{$seq('${seq.name}')}}`,
              styles: { code: true, textColor: "blue" },
            },
            { type: "text", text: " ", styles: {} },
          ]);
        },
      },
      {
        title: `Generate Next: ${seq.name}`,
        subtext: `Fetch live atomic value (${seq.format_template})`,
        group: "Sequences",
        icon: <Sparkles className="size-16 text-emerald-500" />,
        aliases: ["next", "generate", seq.name.toLowerCase()],
        onItemClick: () => {
          void sequencesApi
            .next(seq.name)
            .then((res) => {
              editor.insertInlineContent([
                {
                  type: "text",
                  text: res.formatted,
                  styles: { code: true, bold: true, textColor: "green" },
                },
                { type: "text", text: " ", styles: {} },
              ]);
            })
            .catch(() => {
              editor.insertInlineContent([
                {
                  type: "text",
                  text: `{{$seq('${seq.name}')}}`,
                  styles: { code: true },
                },
              ]);
            });
        },
      },
    ]);

    return filterSuggestionItems([...defaults, ...sequenceItems], query);
  };

  if (typeof window === "undefined") {
    return (
      <div
        className={cn("rounded-lg border border-line/50 p-16 text-sm text-secondary", className)}
      >
        {initialMarkdown || "Notion Block Editor"}
      </div>
    );
  }

  return (
    <div
      className={cn(
        "notion-block-editor w-full",
        compact && "notion-block-editor-compact",
        className,
      )}
    >
      <BlockNoteView
        editor={editor}
        editable={editable}
        theme={isDark ? "dark" : "light"}
        formattingToolbar={editable}
        slashMenu={false}
        onChange={handleChange}
      >
        <SuggestionMenuController
          triggerCharacter="/"
          getItems={async (query) => getCustomSlashMenuItems(query)}
        />
      </BlockNoteView>
    </div>
  );
}

export default NotionBlockEditor;
