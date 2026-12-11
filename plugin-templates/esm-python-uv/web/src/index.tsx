import { useEffect, useState } from "react";
import { useHarshaPlugin, PluginCard, PluginHeader, PluginBadge, PluginButton } from "@harsha/plugin-sdk";
import "./style.css";

interface SummaryData {
  pluginId: string;
  user: { userId?: string; email?: string; teamId?: string; platformRole?: string };
  runtime: { python: string; dataDir: string; pythonPathCount: number };
  items: { id: string; title: string; notes: string; createdBy: string }[];
}

export default function PluginApp() {
  const { api, plugin, toast } = useHarshaPlugin();
  const [summary, setSummary] = useState<SummaryData | null>(null);
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const refresh = async () => {
    setLoading(true);
    try {
      const data = await api.get<SummaryData>("/summary");
      setSummary(data);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to load summary");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSubmitting(true);
    try {
      const res = await api.post<{ ok: boolean; items: SummaryData["items"]; error?: string }>("/items", {
        title,
        notes,
      });
      if (!res.ok) {
        toast.error(res.error || "Failed to add item");
        return;
      }
      setSummary((prev) => (prev ? { ...prev, items: res.items } : prev));
      setTitle("");
      setNotes("");
      toast.success("Saved to isolated plugin_data");
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Request failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="hp-template-root">
      <PluginHeader
        title={plugin.name}
        subtitle={`Private Out-of-Tree Plugin (${plugin.id}@${plugin.version})`}
        right={<PluginBadge>{summary ? `Python ${summary.runtime.python}` : "Connecting..."}</PluginBadge>}
      />

      <div className="hp-template-grid">
        <PluginCard title="Authenticated Context & Isolated Worker">
          {loading ? (
            <p className="hp-muted">Loading worker state...</p>
          ) : summary ? (
            <dl className="hp-kv">
              <div><dt>User</dt><dd>{summary.user.email || summary.user.userId}</dd></div>
              <div><dt>Role</dt><dd>{summary.user.platformRole}</dd></div>
              <div><dt>Data Dir</dt><dd className="hp-mono">{summary.runtime.dataDir}</dd></div>
              <div><dt>PYTHONPATH Entries</dt><dd>{summary.runtime.pythonPathCount}</dd></div>
            </dl>
          ) : null}
        </PluginCard>

        <PluginCard title="Add Item (Persisted in plugin_data)">
          <form onSubmit={handleCreate} className="hp-form">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Operation or item title..."
              className="hp-input"
            />
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional notes..."
              className="hp-input"
            />
            <PluginButton type="submit" disabled={submitting || !title.trim()}>
              {submitting ? "Saving..." : "Save Item"}
            </PluginButton>
          </form>
        </PluginCard>
      </div>

      <PluginCard title={`Stored Items (${summary?.items.length ?? 0})`}>
        {summary && summary.items.length > 0 ? (
          <ul className="hp-list">
            {summary.items.map((item) => (
              <li key={item.id} className="hp-list-item">
                <div>
                  <strong>{item.title}</strong>
                  {item.notes ? <p className="hp-muted">{item.notes}</p> : null}
                </div>
                <span className="hp-mono">{item.createdBy}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="hp-muted">No items saved yet.</p>
        )}
      </PluginCard>
    </div>
  );
}
