export default function Header({ workers, onWorkersChange, onRerun, running, runNotice }) {
  return (
    <header className="top-bar">
      <div className="top-bar-left">
        <h1 className="product-name">Night-shift RAN handover</h1>
        <span className="feed-window">2026-12-07 00:00 to 2026-12-09 00:00 UTC</span>
      </div>

      <div className="top-bar-controls">
        <label className="control-field">
          Workers
          <select
            className="select-plain tabular"
            value={workers}
            onChange={(e) => onWorkersChange(Number(e.target.value))}
            disabled={running}
          >
            <option value={1}>1</option>
            <option value={2}>2</option>
            <option value={4}>4</option>
          </select>
        </label>

        <button type="button" className="btn-plain" onClick={onRerun} disabled={running}>
          {running ? 'Running' : 'Re-run'}
        </button>
      </div>

      {runNotice && <div className="notice-bar">{runNotice}</div>}
    </header>
  );
}
