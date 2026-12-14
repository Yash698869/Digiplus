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
import HandoverSection from './components/HandoverSection.jsx';
import NetworkMapSection from './components/NetworkMapSection.jsx';
import TrafficSection from './components/TrafficSection.jsx';
import IncidentsSection from './components/IncidentsSection.jsx';
import SleepingSection from './components/SleepingSection.jsx';
import LoadingSkeleton from './components/LoadingSkeleton.jsx';

export default function App() {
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
      .catch(() => setError('The server is not reachable. Start it with npm start, then reload.'))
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
        setRunNotice('Another pipeline run is already in progress. Wait for it to finish, then try again.');
      } else {
        setError('The server is not reachable. Start it with npm start, then reload.');
      }
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="page-shell">
      <Header
        workers={workers}
        onWorkersChange={setWorkers}
        onRerun={handleRerun}
        running={running}
        runNotice={runNotice}
      />

      {error && (
        <div className="error-bar" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="btn-subtle"
            onClick={() => {
              setLoading(true);
              loadAll()
                .catch(() =>
                  setError('The server is not reachable. Start it with npm start, then reload.'),
                )
                .finally(() => setLoading(false));
            }}
          >
            Reload
          </button>
        </div>
      )}

      {loading ? (
        <LoadingSkeleton />
      ) : (
        <main>
          <HandoverSection summary={summary} suspects={suspects} />
          <NetworkMapSection cells={cells} grid={grid} />
          <TrafficSection hourly={hourly} />
          <IncidentsSection incidents={incidents} cells={cells} grid={grid} />
          <SleepingSection suspects={suspects} />
        </main>
      )}
    </div>
  );
}
