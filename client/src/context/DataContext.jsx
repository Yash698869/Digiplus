import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  fetchCells,
  fetchGrid,
  fetchHourly,
  fetchIncidents,
  fetchMaintenance,
  fetchQuality,
  fetchSummary,
  fetchSuspects,
  triggerRun,
} from '../api.js';

const DataContext = createContext(null);

export function DataProvider({ children }) {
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
  const [maintenance, setMaintenance] = useState([]);
  const [quality, setQuality] = useState(null);

  const loadAll = useCallback(async () => {
    setError('');
    const [sumRes, hrRes, incRes, cellsRes, gridRes, supRes, maintRes, qualRes] =
      await Promise.all([
        fetchSummary(),
        fetchHourly(),
        fetchIncidents(),
        fetchCells(),
        fetchGrid(),
        fetchSuspects(),
        fetchMaintenance().catch(() => []),
        fetchQuality().catch(() => null),
      ]);
    setSummary(sumRes);
    setHourly(hrRes);
    setIncidents(incRes);
    setCells(cellsRes);
    setGrid(gridRes);
    setSuspects(supRes);
    setMaintenance(maintRes);
    setQuality(qualRes);
  }, []);

  useEffect(() => {
    setLoading(true);
    loadAll()
      .catch(() =>
        setError('The server is not reachable. Start it with npm start, then reload.'),
      )
      .finally(() => setLoading(false));
  }, [loadAll]);

  const rerun = useCallback(
    async (selectedWorkers = workers) => {
      setRunning(true);
      setRunNotice('');
      try {
        await triggerRun(selectedWorkers);
        await loadAll();
      } catch (err) {
        if (err.status === 409) {
          setRunNotice(
            'Another pipeline run is already in progress. Wait for it to finish, then try again.',
          );
        } else {
          setError('The server is not reachable. Start it with npm start, then reload.');
        }
      } finally {
        setRunning(false);
      }
    },
    [workers, loadAll],
  );

  const retry = useCallback(() => {
    setLoading(true);
    loadAll()
      .catch(() =>
        setError('The server is not reachable. Start it with npm start, then reload.'),
      )
      .finally(() => setLoading(false));
  }, [loadAll]);

  return (
    <DataContext.Provider
      value={{
        workers,
        setWorkers,
        loading,
        error,
        running,
        runNotice,
        summary,
        hourly,
        incidents,
        cells,
        grid,
        suspects,
        maintenance,
        quality,
        rerun,
        retry,
      }}
    >
      {children}
    </DataContext.Provider>
  );
}

export function useData() {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error('useData must be used inside DataProvider');
  return ctx;
}
