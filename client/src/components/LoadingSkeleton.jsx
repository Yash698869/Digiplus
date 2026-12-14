export default function LoadingSkeleton() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24, paddingTop: 32 }}>
      <div className="skeleton-block" style={{ height: 140, maxWidth: '62ch' }} />
      <div className="skeleton-block" style={{ height: 420 }} />
      <div className="skeleton-block" style={{ height: 260 }} />
    </div>
  );
}
