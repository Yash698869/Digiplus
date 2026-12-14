import { useCallback, useEffect, useState } from 'react';
import {
  fetchCells,
  fetchGrid,
  fetchHourly,
  fetchIncidents,
  fetchSummary,
  fetchSuspects,
  triggerRun,
} from './api.js';
import Header from './components/Header.jsx';
import KpiTiles from './components/KpiTiles.jsx';
import LoadingSkeleton from './components/LoadingSkeleton.jsx';
import IncidentsTab from './components/IncidentsTab.jsx';
import NetworkMapTab from './components/NetworkMapTab.jsx';
import SleepingCellsTab from './components/SleepingCellsTab.jsx';

const TABS = [
  { id: 'incidents', label: 'Incidents' },
  { id: 'network', label: 'Network map' },
  { id: 'sleeping', label: 'Sleeping cells' },
];

export default function App() {
  const [activeTab, setActiveTab] = useState('incidents');
  const [workers, setWorkers] = useState(4);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);
  const [runNotice, setRunNotice] = useState('');

  const [summary, setSummary] = useState(null);
  const [hourly, setHourly] = useState([]);
  const [incidents, setIncidents] = useState([]);
  const [cells, setCells] = useState([]);
  const [grid, setGrid] = useState(null);
  const [suspects, setSuspects] = useState([]);

  const loadAll = useCallback(async () => {
    setError('');
    const [sumRes, hrRes, incRes, cellsRes, gridRes, supRes] = await Promise.all([
      fetchSummary(),
      fetchHourly(),
      fetchIncidents(),
      fetchCells(),
      fetchGrid(),
      fetchSuspects(),
    ]);
    setSummary(sumRes);
    setHourly(hrRes);
    setIncidents(incRes);
    setCells(cellsRes);
    setGrid(gridRes);
    setSuspects(supRes);
  }, []);

  useEffect(() => {
    setLoading(true);
    loadAll()
      .catch((err) => setError(err.message || 'Failed to load KPI console data'))
      .finally(() => setLoading(false));
  }, [loadAll]);

  async function handleRerun() {
    setRunning(true);
    setRunNotice('');
    try {
      await triggerRun(workers);
      await loadAll();
    } catch (err) {
      if (err.status === 409) {
        setRunNotice('Another pipeline run is already in progress (HTTP 409). Please wait and try again.');
      } else {
        setError(err.message || 'Pipeline re-run failed');
      }
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="app-shell">
      <Header
        workers={workers}
        onWorkersChange={setWorkers}
        onRerun={handleRerun}
        running={running}
        runNotice={runNotice}
      />

      {error && (
        <div className="banner-error">
          <span>{error}</span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setLoading(true);
              loadAll()
                .catch((err) => setError(err.message || 'Retry failed'))
                .finally(() => setLoading(false));
            }}
          >
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <LoadingSkeleton />
      ) : (
        <>
          <KpiTiles summary={summary} suspects={suspects} />

          <nav className="tab-bar" aria-label="Console Views">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`tab-btn ${activeTab === t.id ? 'active' : ''}`}
                onClick={() => setActiveTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </nav>

          {activeTab === 'incidents' && (
            <IncidentsTab hourly={hourly} incidents={incidents} cells={cells} grid={grid} />
          )}
          {activeTab === 'network' && <NetworkMapTab cells={cells} grid={grid} />}
          {activeTab === 'sleeping' && <SleepingCellsTab suspects={suspects} />}
        </>
      )}
    </div>
  );
}
