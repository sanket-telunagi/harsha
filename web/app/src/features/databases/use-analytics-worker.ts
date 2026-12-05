import { useEffect, useRef, useState } from "react";
import type { ColumnProfile, WorkerJobPayload } from "./analytics.worker";
import type { WorkbookQueryResult } from "./api";
import { copyToClipboard } from "./copy-formatters";

let workerInstance: Worker | null = null;

function getWorker(): Worker {
  if (!workerInstance) {
    workerInstance = new Worker(new URL("./analytics.worker.ts", import.meta.url), {
      type: "module",
    });
  }
  return workerInstance;
}

export function useAnalyticsWorker(
  result: WorkbookQueryResult | null,
  databaseName?: string | null,
) {
  const [profiling, setProfiling] = useState<ColumnProfile[] | null>(null);
  const [isProfiling, setIsProfiling] = useState(false);
  const [isExporting, setIsExporting] = useState<string | null>(null);
  const currentJobIdRef = useRef(0);

  // Trigger profiling in background thread whenever query result updates
  useEffect(() => {
    if (!result || !result.columns || !result.rows || result.rows.length === 0) {
      setProfiling(null);
      setIsProfiling(false);
      return;
    }

    const jobId = ++currentJobIdRef.current;
    setIsProfiling(true);

    const worker = getWorker();

    const handleMessage = (event: MessageEvent) => {
      const { jobId: resJobId, type, profile } = event.data;
      if (resJobId === currentJobIdRef.current && type === "profileResult") {
        setProfiling(profile);
        setIsProfiling(false);
      }
    };

    worker.addEventListener("message", handleMessage);

    const payload: WorkerJobPayload = {
      jobId,
      type: "profile",
      columns: result.columns,
      rows: result.rows,
      databaseName,
    };

    worker.postMessage(payload);

    return () => {
      worker.removeEventListener("message", handleMessage);
    };
  }, [result, databaseName]);

  const exportCsv = async () => {
    if (!result || !result.columns || !result.rows) return;
    setIsExporting("csv");
    const jobId = ++currentJobIdRef.current;
    const worker = getWorker();

    return new Promise<void>((resolve) => {
      const handleMessage = (event: MessageEvent) => {
        const { jobId: resJobId, type, csvContent, filename } = event.data;
        if (resJobId === jobId && type === "exportCsvResult") {
          worker.removeEventListener("message", handleMessage);
          setIsExporting(null);
          downloadFile(filename, csvContent, "text/csv;charset=utf-8;");
          resolve();
        }
      };
      worker.addEventListener("message", handleMessage);
      worker.postMessage({
        jobId,
        type: "exportCsv",
        columns: result.columns,
        rows: result.rows,
        databaseName,
      });
    });
  };

  const exportJson = async () => {
    if (!result || !result.columns || !result.rows) return;
    setIsExporting("json");
    const jobId = ++currentJobIdRef.current;
    const worker = getWorker();

    return new Promise<void>((resolve) => {
      const handleMessage = (event: MessageEvent) => {
        const { jobId: resJobId, type, jsonContent, filename } = event.data;
        if (resJobId === jobId && type === "exportJsonResult") {
          worker.removeEventListener("message", handleMessage);
          setIsExporting(null);
          downloadFile(filename, jsonContent, "application/json");
          resolve();
        }
      };
      worker.addEventListener("message", handleMessage);
      worker.postMessage({
        jobId,
        type: "exportJson",
        columns: result.columns,
        rows: result.rows,
        databaseName,
      });
    });
  };

  const copyMarkdown = async (): Promise<boolean> => {
    if (!result || !result.columns || !result.rows) return false;
    setIsExporting("markdown");
    const jobId = ++currentJobIdRef.current;
    const worker = getWorker();

    return new Promise<boolean>((resolve) => {
      const handleMessage = async (event: MessageEvent) => {
        const { jobId: resJobId, type, markdownContent } = event.data;
        if (resJobId === jobId && type === "copyMarkdownResult") {
          worker.removeEventListener("message", handleMessage);
          setIsExporting(null);
          await copyToClipboard(markdownContent);
          resolve(true);
        }
      };
      worker.addEventListener("message", handleMessage);
      worker.postMessage({
        jobId,
        type: "copyMarkdown",
        columns: result.columns,
        rows: result.rows,
        databaseName,
      });
    });
  };

  return {
    profiling,
    isProfiling,
    isExporting,
    exportCsv,
    exportJson,
    copyMarkdown,
  };
}

function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    try {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      // already removed
    }
  }, 300);
}
