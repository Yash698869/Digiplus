export function reduceWorkerResults(workerPayloads, cellsMeta) {
  let cleanReadingCount = 0;
  let totalBytes = 0;
  let prbSum = 0;
  let prbCount = 0;
  let restarts = 0;
  let duplicatesDropped = 0;

  const cells = new Map();

  for (const payload of workerPayloads) {
    cleanReadingCount += payload.cleanReadingCount;
    totalBytes += payload.totalBytes;
    prbSum += payload.prbSum;
    prbCount += payload.prbCount;
    restarts += payload.restarts;
    duplicatesDropped += payload.duplicatesDropped;

    for (const cell of payload.cells) {
      cells.set(cell.cellId, {
        ...cell,
        meta: cellsMeta.get(cell.cellId) || null,
      });
    }
  }

  return {
    cleanReadingCount,
    totalBytes,
    prbSum,
    prbCount,
    prbMean: prbCount > 0 ? prbSum / prbCount : null,
    restarts,
    duplicatesDropped,
    cells,
  };
}
