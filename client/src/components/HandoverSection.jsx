import { useState } from 'react';
import { formatInt } from '../utils/time.js';

export default function HandoverSection({ summary, suspects }) {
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
      // Clipboard may be unavailable
    }
  }

  const formattedA2 = Number(summary.A2).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  return (
    <section className="handover-section" aria-labelledby="heading-handover">
      <h2 id="heading-handover" className="section-heading">
        1. Handover
      </h2>

      <p className="summary-lead">
        Overnight, <strong className="num-fault">{formatInt(summary.A3)}</strong> unplanned outages
        hit the network, <strong>{formatInt(summary.plannedIncidents)}</strong> more happened inside
        approved maintenance windows. The network carried{' '}
        <strong>{formattedA2} GB</strong> across{' '}
        <strong>{formatInt(summary.A1)}</strong> clean readings, with a mean PRB of{' '}
        <strong>{Number(summary.A4).toFixed(2)}%</strong>.{' '}
        <strong className="num-sleeping">{formatInt(summary.A5)}</strong> cells reported as
        available but carried no traffic.
      </p>

      <dl className="answers-dl">
        <div className="answer-row">
          <dt>A1 Clean readings (R1)</dt>
          <dd>
            {formatInt(summary.A1)} clean readings ({formatInt(summary.duplicates)} duplicates
            dropped by highest ingest sequence)
          </dd>
        </div>

        <div className="answer-row">
          <dt>A2 Traffic carried (R3)</dt>
          <dd>
            {formattedA2} GB across 48 hours ({formatInt(summary.restarts)}{' '}
            counter restarts handled)
          </dd>
        </div>

        <div className="answer-row">
          <dt>A3 Unplanned outages (R4–R6)</dt>
          <dd>
            {formatInt(summary.A3)} unplanned site incidents ({formatInt(summary.plannedIncidents)}{' '}
            planned inside maintenance windows, {formatInt(summary.totalIncidents)} total)
          </dd>
        </div>

        <div className="answer-row">
          <dt>A4 Mean PRB (R7)</dt>
          <dd>{Number(summary.A4).toFixed(2)}% (Charlie scaled by 100, empty PRB excluded)</dd>
        </div>

        <div className="answer-row">
          <dt>A5 Sleeping cells</dt>
          <dd>
            <div className="suspect-inline-list">
              <span>{suspectIds.join(', ')}</span>
              <button
                type="button"
                className="btn-subtle"
                onClick={handleCopy}
                disabled={!suspectIds.length}
              >
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          </dd>
        </div>
      </dl>

      <p className="bench-note">
        Pipeline throughput: 1 worker {w1Speed ? `${formatInt(w1Speed)} rows/s` : 'not measured yet'}
        ; 4 workers {w4Speed ? `${formatInt(w4Speed)} rows/s` : 'not measured yet'} (last run{' '}
        {summary.bench?.workers || 4} workers in {summary.bench?.elapsedMs ?? '—'} ms).
      </p>
    </section>
  );
}
