import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { router } from "./app/router";
import "./styles.css";
import { installZeroKnowledgeGuards } from "@/features/databases/ephemeral/security";

installZeroKnowledgeGuards();

// Recover once if a tab holds a stale index.html referencing old hashed chunks after a rebuild/deploy.
window.addEventListener("vite:preloadError", (event) => {
  event.preventDefault();
  try {
    const key = "tester:chunk-reload-at";
    const last = Number(sessionStorage.getItem(key) || "0");
    if (Date.now() - last > 10_000) {
      sessionStorage.setItem(key, String(Date.now()));
      window.location.reload();
    }
  } catch {
    window.location.reload();
  }
});

const container = document.getElementById("root");
if (!container) throw new Error("Missing #root element");

createRoot(container).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
