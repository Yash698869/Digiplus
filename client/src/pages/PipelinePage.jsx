import { useData } from '../context/DataContext.jsx';
import { formatInt } from '../utils/time.js';

export default function PipelinePage() {
  const { summary, quality, workers, setWorkers, running, rerun } = useData();

  if (!summary) return null;

  const benchByWorkers = summary.benchByWorkers || {};
  const w1Speed = benchByWorkers['1'];
  const w4Speed =
    benchByWorkers['4'] || (summary.bench?.workers === 4 ? summary.bench.rowsPerSec : null);

  const rules = [
    {
      rule: 'R1',
      name: 'Deduplication',
      detail: 'Keep highest ingest_seq per (cell_id, ts).',
      count: `${formatInt(summary.duplicates)} duplicates dropped (${formatInt(summary.A1)} clean)`,
    },
    {
      rule: 'R2',
      name: 'Late-arriving watermark',
      detail: `Hold intervals in per-cell buffer until latest_ts >= t + ${summary.config?.WATERMARK_MIN ?? 125} min.`,
      count: quality ? `Max lateness ${quality.maxLatenessLabel} (${formatInt(quality.lateRowCount)} late rows)` : '125 min watermark',
    },
    {
      rule: 'R3',
      name: 'Counter delta & restarts',
      detail: 'Volume = reading - previous reading in ts order; if reading < previous, restart and volume = reading.',
      count: `${formatInt(summary.restarts)} restarts (${Number(summary.A2).toFixed(2)} GB total)`,
    },
    {
      rule: 'R4',
      name: 'Cell incidents',
      detail: `Run of ${summary.config?.INCIDENT_MIN_INTERVALS ?? 2}+ consecutive intervals with avail_sec == 0 (missing breaks streak).`,
      count: `${formatInt(summary.totalIncidents)} merged site incidents`,
    },
    {
      rule: 'R5–R6',
      name: 'Site merge & maintenance match',
      detail: 'Merge overlapping cell incidents per site; planned only if enclosed in one UTC-converted window.',
      count: `${formatInt(summary.A3)} unplanned, ${formatInt(summary.plannedIncidents)} planned`,
    },
    {
      rule: 'R7',
      name: 'Vendor PRB scaling & nulls',
      detail: 'Multiply CHARLIE by 100; keep ALPHA/BRAVO as percentages; exclude empty PRB from mean.',
      count: `${Number(summary.A4).toFixed(2)}% mean (${quality ? formatInt(quality.emptyPrbCount) : '—'} empty excluded)`,
    },
  ];

  const qualityRows = quality
    ? [
        {
          check: 'Duplicate (cell_id, ts) pairs',
          value: formatInt(quality.duplicates),
          note: `${formatInt(quality.differingDuplicates)} with differing counters, ${formatInt(quality.identicalDuplicates)} identical`,
        },
        {
          check: 'Counter restarts (post-dedup)',
          value: formatInt(quality.postDedupRestarts),
          note: `Across ${formatInt(quality.postDedupRestartCells)} cells (vs ${formatInt(quality.rawDecreases)} raw decreases before dedup)`,
        },
        {
          check: 'Max arrival lateness',
          value: quality.maxLatenessLabel,
          note: `${formatInt(quality.lateRowCount)} late rows; ${formatInt(quality.lateGt2hCount)} over 2 hours`,
        },
        {
          check: 'Partial-availability rows',
          value: formatInt(quality.availPartial),
          note: `0 < avail_sec < 300 (${formatInt(quality.availEq0)} down at 0, ${formatInt(quality.availEq300)} full at 300)`,
        },
        {
          check: 'Missing 5-minute intervals',
          value: formatInt(quality.missingIntervalsOwn),
          note: `Within active cell spans (${formatInt(quality.missingIntervalsGlobal)} across global 576-slot grid)`,
        },
        {
          check: 'Empty prb_util values',
          value: formatInt(quality.emptyPrbCount),
          note: 'Kept as clean readings (null PRB excluded from mean)',
        },
      ]
    : [];

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">Pipeline and data quality</h1>
        <p className="page-desc">
          Streaming multi-worker pipeline throughput, rule application counts, and audit findings from server/output/audit.json.
        </p>
      </div>

      <div className="panel" style={{ marginBottom: 16 }}>
        <div className="panel-head">
          <h2 className="panel-title">Run controls and worker throughput</h2>
          <div className="run-controls">
            <select
              aria-label="Worker count"
              className="ctrl-select tabular"
              value={workers}
              onChange={(e) => setWorkers(Number(e.target.value))}
              disabled={running}
            >
              <option value={1}>1 worker</option>
              <option value={2}>2 workers</option>
              <option value={4}>4 workers</option>
            </select>
            <button
              type="button"
              className="ctrl-btn ctrl-btn-primary"
              onClick={() => rerun(workers)}
              disabled={running}
            >
              {running ? 'Running' : 'Re-run pipeline'}
            </button>
          </div>
        </div>

        <div className="quality-strip">
          <div className="quality-stat">
            <div className="answer-label">1 worker throughput</div>
            <div className="quality-stat-num">
              {w1Speed ? `${formatInt(w1Speed)} rows/s` : 'Run with 1 worker to measure'}
            </div>
          </div>
          <div className="quality-stat">
            <div className="answer-label">4 workers throughput</div>
            <div className="quality-stat-num">
              {w4Speed ? `${formatInt(w4Speed)} rows/s` : 'Run with 4 workers to measure'}
            </div>
          </div>
          <div className="quality-stat">
            <div className="answer-label">Latest run</div>
            <div className="quality-stat-num">
              {summary.bench?.workers || 4} workers in {summary.bench?.elapsedMs ?? '—'} ms
            </div>
          </div>
        </div>
      </div>

      {summary.changeRequest?.applied && summary.changeRequest?.table && (
        <section className="panel" style={{ marginBottom: 16 }}>
          <div className="panel-head">
            <h2 className="panel-title">Change request applied</h2>
            <span className="tabular" style={{ fontSize: 13, color: 'var(--link)', fontWeight: 600 }}>
              {summary.changeRequest.lateFile} ({formatInt(summary.changeRequest.lateRows)} rows,{' '}
              {summary.changeRequest.dirtyCells} dirty cells) and rule ={' '}
              {summary.changeRequest.ruleMinIntervals} intervals
            </span>
          </div>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Metric</th>
                  <th>Base (min=2)</th>
                  <th>Late only (min=2)</th>
                  <th>Rule=3 only</th>
                  <th>Both (A6 / A7)</th>
                </tr>
              </thead>
              <tbody>
                {[
                  ['A1 (clean rows)', 'A1', (v) => formatInt(v)],
                  ['A2 / A6 (GB)', 'A2', (v) => Number(v).toFixed(2)],
                  ['A3 / A7 (unplanned)', 'A3', (v) => formatInt(v)],
                  ['A4 (mean PRB %)', 'A4', (v) => `${Number(v).toFixed(2)}%`],
                  ['A5 (sleeping cells)', 'A5', (v) => formatInt(v)],
                  ['Restarts', 'restarts', (v) => formatInt(v)],
                ].map(([label, key, fmt]) => {
                  const t = summary.changeRequest.table;
                  return (
                    <tr key={key}>
                      <td style={{ fontWeight: 600 }}>{label}</td>
                      <td>{fmt(t.base[key])}</td>
                      <td>{fmt(t.lateOnly[key])}</td>
                      <td>{fmt(t.ruleOnly[key])}</td>
                      <td style={{ fontWeight: 600 }}>{fmt(t.both[key])}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <div className="overview-mid-grid">
        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title">Pipeline rules (R1 to R7)</h2>
          </div>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Rule</th>
                  <th>How it was applied</th>
                  <th>Count</th>
                </tr>
              </thead>
              <tbody>
                {rules.map((r) => (
                  <tr key={r.rule}>
                    <td style={{ fontWeight: 600 }}>{r.rule} {r.name}</td>
                    <td style={{ color: 'var(--muted)' }}>{r.detail}</td>
                    <td>{r.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title">Data quality audit</h2>
          </div>
          {quality ? (
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Check</th>
                    <th>Count</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {qualityRows.map((row) => (
                    <tr key={row.check}>
                      <td style={{ fontWeight: 600 }}>{row.check}</td>
                      <td>{row.value}</td>
                      <td style={{ color: 'var(--muted)' }}>{row.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p style={{ margin: 0, color: 'var(--muted)' }}>
              Audit summary not loaded. Run <code>npm run audit</code> on the server, then reload.
            </p>
          )}
        </section>
      </div>

      <section className="panel">
        <div className="panel-head">
          <h2 className="panel-title">Vendor PRB scaling audit</h2>
        </div>

        <div className="banner-notice" style={{ borderLeftColor: 'var(--fault)' }}>
          Data dictionary says BRAVO sends a ratio. The data shows CHARLIE does.
        </div>

        {quality?.vendorPrb ? (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Vendor</th>
                  <th>Rows</th>
                  <th>Valid</th>
                  <th>Empty</th>
                  <th>Min</th>
                  <th>Max</th>
                  <th>Mean</th>
                  <th>Observed scale</th>
                </tr>
              </thead>
              <tbody>
                {quality.vendorPrb.map((v) => (
                  <tr key={v.vendor}>
                    <td style={{ fontWeight: 600 }}>{v.vendor}</td>
                    <td>{formatInt(v.rows)}</td>
                    <td>{formatInt(v.valid)}</td>
                    <td>{formatInt(v.empty)}</td>
                    <td>{v.min}</td>
                    <td>{v.max}</td>
                    <td>{v.mean}</td>
                    <td>{v.unit}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p style={{ margin: 0, color: 'var(--muted)' }}>Vendor PRB audit data unavailable.</p>
        )}
      </section>
    </div>
  );
}
