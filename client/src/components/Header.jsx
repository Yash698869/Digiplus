export default function Header({ workers, onWorkersChange, onRerun, running, runNotice }) {
  return (
    <header className="top-header">
      <div className="header-title-group">
        <h1>Telecom RAN KPI Console</h1>
        <div className="feed-window">Feed window: 2026-12-07 00:00 to 2026-12-09 00:00 UTC</div>
      </div>

      <div className="header-controls">
        <label className="control-label">
          Workers
          <select
            className="select-input"
            value={workers}
            onChange={(e) => onWorkersChange(Number(e.target.value))}
            disabled={running}
          >
            <option value={1}>1</option>
            <option value={2}>2</option>
            <option value={4}>4</option>
          </select>
        </label>

        <button className="btn btn-primary" onClick={onRerun} disabled={running}>
          {running && <span className="spinner" />}
          {running ? 'Running...' : 'Re-run'}
        </button>
      </div>

      {runNotice && (
        <div className="banner-warn" style={{ width: '100%' }}>
          {runNotice}
        </div>
      )}
    </header>
  );
}
