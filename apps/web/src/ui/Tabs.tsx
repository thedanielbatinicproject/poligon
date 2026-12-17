type Tab<K extends string> = { key: K; label: string; badge?: number };

export function Tabs<K extends string>({
  tabs,
  active,
  onChange,
  label,
}: {
  tabs: Tab<K>[];
  active: K;
  onChange: (key: K) => void;
  label: string;
}) {
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {tabs.map((tab) => (
        <button
          key={tab.key}
          role="tab"
          className="tab"
          aria-selected={tab.key === active}
          onClick={() => onChange(tab.key)}
        >
          {tab.label}
          {tab.badge ? (
            <span className="badge" style={{ marginLeft: 6 }}>
              {tab.badge}
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );
}
