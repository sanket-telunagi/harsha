export interface SummaryListItem {
  id: string;
  title: string;
  detail: string;
}

export interface SummaryListProps {
  label: string;
  items: readonly SummaryListItem[];
  emptyMessage: string;
}

export function SummaryList({ label, items, emptyMessage }: SummaryListProps) {
  if (items.length === 0) {
    return (
      <div className="flex flex-col gap-6 rounded-control bg-subtle px-16 py-14">
        <p className="text-label-strong text-primary">{label}</p>
        <p className="text-caption text-secondary">{emptyMessage}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8 rounded-control bg-subtle px-16 py-14">
      <p className="text-label-strong text-primary">{label}</p>
      <ul className="flex flex-col gap-10">
        {items.map((item) => (
          <li key={item.id} className="flex flex-col gap-4">
            <p className="text-body text-primary">{item.title}</p>
            <p className="text-caption text-secondary">{item.detail}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
