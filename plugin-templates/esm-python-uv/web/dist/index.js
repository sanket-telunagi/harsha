import { jsx, jsxs } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import {
  PluginBadge,
  PluginButton,
  PluginCard,
  PluginHeader,
  useHarshaPlugin,
} from "@harsha/plugin-sdk";

export default function PluginApp() {
  const { api, plugin, toast } = useHarshaPlugin();
  const [summary, setSummary] = useState(null);
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const refresh = async () => {
    setLoading(true);
    try {
      const data = await api.get("/summary");
      setSummary(data);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to load summary");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
  }, []);

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSubmitting(true);
    try {
      const res = await api.post("/items", { title, notes });
      if (!res.ok) {
        toast.error(res.error || "Failed to add item");
        return;
      }
      setSummary((prev) => (prev ? { ...prev, items: res.items } : prev));
      setTitle("");
      setNotes("");
      toast.success("Saved to isolated plugin_data");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Request failed");
    } finally {
      setSubmitting(false);
    }
  };

  return jsxs("div", {
    className: "hp-template-root",
    children: [
      jsx(PluginHeader, {
        title: plugin.name,
        subtitle: `Private Out-of-Tree Plugin (${plugin.id}@${plugin.version})`,
        right: jsx(PluginBadge, {
          children: summary ? `Python ${summary.runtime.python}` : "Connecting...",
        }),
      }),
      jsxs("div", {
        className: "hp-template-grid",
        children: [
          jsx(PluginCard, {
            title: "Authenticated Context & Isolated Worker",
            children: loading
              ? jsx("p", { className: "hp-muted", children: "Loading worker state..." })
              : summary
                ? jsxs("dl", {
                    className: "hp-kv",
                    children: [
                      jsxs("div", {
                        children: [
                          jsx("dt", { children: "User" }),
                          jsx("dd", { children: summary.user.email || summary.user.userId }),
                        ],
                      }),
                      jsxs("div", {
                        children: [
                          jsx("dt", { children: "Role" }),
                          jsx("dd", { children: summary.user.platformRole }),
                        ],
                      }),
                      jsxs("div", {
                        children: [
                          jsx("dt", { children: "Data Dir" }),
                          jsx("dd", { className: "hp-mono", children: summary.runtime.dataDir }),
                        ],
                      }),
                      jsxs("div", {
                        children: [
                          jsx("dt", { children: "PYTHONPATH Entries" }),
                          jsx("dd", { children: summary.runtime.pythonPathCount }),
                        ],
                      }),
                    ],
                  })
                : null,
          }),
          jsx(PluginCard, {
            title: "Add Item (Persisted in plugin_data)",
            children: jsxs("form", {
              onSubmit: handleCreate,
              className: "hp-form",
              children: [
                jsx("input", {
                  value: title,
                  onChange: (e) => setTitle(e.target.value),
                  placeholder: "Operation or item title...",
                  className: "hp-input",
                }),
                jsx("input", {
                  value: notes,
                  onChange: (e) => setNotes(e.target.value),
                  placeholder: "Optional notes...",
                  className: "hp-input",
                }),
                jsx(PluginButton, {
                  type: "submit",
                  disabled: submitting || !title.trim(),
                  children: submitting ? "Saving..." : "Save Item",
                }),
              ],
            }),
          }),
        ],
      }),
      jsx(PluginCard, {
        title: `Stored Items (${summary?.items?.length ?? 0})`,
        children:
          summary && summary.items.length > 0
            ? jsx("ul", {
                className: "hp-list",
                children: summary.items.map((item) =>
                  jsxs(
                    "li",
                    {
                      className: "hp-list-item",
                      children: [
                        jsxs("div", {
                          children: [
                            jsx("strong", { children: item.title }),
                            item.notes ? jsx("p", { className: "hp-muted", children: item.notes }) : null,
                          ],
                        }),
                        jsx("span", { className: "hp-mono", children: item.createdBy }),
                      ],
                    },
                    item.id,
                  ),
                ),
              })
            : jsx("p", { className: "hp-muted", children: "No items saved yet." }),
      }),
    ],
  });
}
