import { useState } from 'react';
import { formatInt } from '../utils/time.js';

export default function KpiTiles({ summary, suspects }) {
  const [copied, setCopied] = useState(false);
  if (!summary) return null;

  const suspectIds = (suspects || []).map((s) => s.cellId);
  const benchByWorkers = summary.benchByWorkers || {};
  const w1Speed = benchByWorkers['1'];
  const w4Speed =
    benchByWorkers['4'] || (summary.bench?.workers === 4 ? summary.bench.rowsPerSec : null);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(suspectIds.join(', '));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  }

  return (
    <section className="kpi-grid" aria-label="KPI Summary">
      <div className="kpi-tile">
        <div className="kpi-label">A1 · Clean Readings</div>
        <div className="kpi-value">{formatInt(summary.A1)}</div>
        <div className="kpi-sub">
          Duplicates dropped: {formatInt(summary.duplicates)}
        </div>
        <div className="kpi-sub">
          {w1Speed ? `1w: ${formatInt(w1Speed)} rows/s` : '1w: —'} ·{' '}
          {w4Speed ? `4w: ${formatInt(w4Speed)} rows/s` : '4w: —'}
        </div>
      </div>

      <div className="kpi-tile">
        <div className="kpi-label">A2 · Total Traffic</div>
        <div className="kpi-value">{Number(summary.A2).toFixed(2)} GB</div>
        <div className="kpi-sub">Counter restarts: {formatInt(summary.restarts)}</div>
        <div className="kpi-sub">
          Last run: {summary.bench?.workers || 4}w in {summary.bench?.elapsedMs ?? '—'} ms
        </div>
      </div>

      <div className="kpi-tile">
        <div className="kpi-label">A3 · Unplanned Incidents</div>
        <div className="kpi-value">{formatInt(summary.A3)}</div>
        <div className="kpi-sub">
          Planned: {formatInt(summary.plannedIncidents)} · Total: {formatInt(summary.totalIncidents)}
        </div>
      </div>

      <div className="kpi-tile">
        <div className="kpi-label">A4 · Mean PRB Util</div>
        <div className="kpi-value">{Number(summary.A4).toFixed(2)}%</div>
        <div className="kpi-sub">CHARLIE normalized ×100; nulls excluded</div>
      </div>

      <div className="kpi-tile">
        <div className="kpi-label">
          <span>A5 · Sleeping Cells</span>
          <button type="button" className="btn btn-sm" onClick={handleCopy} disabled={!suspectIds.length}>
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
        <div className="kpi-value">{formatInt(summary.A5)}</div>
        <div className="suspect-pills">
          {suspectIds.map((id) => (
            <span key={id} className="pill pill-purple">
              {id}
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}
