export default function LoadingSkeleton() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="kpi-grid">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="skeleton" style={{ height: 108 }} />
        ))}
      </div>
      <div className="skeleton" style={{ height: 320 }} />
      <div className="skeleton" style={{ height: 240 }} />
    </div>
  );
}
