import json
from pathlib import Path
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
KPI_PATH = ROOT / "data" / "kpi_5min.csv"
CELLS_PATH = ROOT / "data" / "cells.csv"


def main():
    kpi = pd.read_csv(KPI_PATH)
    cells = pd.read_csv(CELLS_PATH, usecols=["cell_id", "vendor"])

    # R1: keep highest ingest_seq per (cell_id, ts)
    kpi = kpi.sort_values("ingest_seq", kind="mergesort")
    kpi = kpi.drop_duplicates(subset=["cell_id", "ts"], keep="last")

    # Sort by (cell_id, ts)
    kpi["ts_dt"] = pd.to_datetime(kpi["ts"], utc=True)
    kpi = kpi.sort_values(["cell_id", "ts_dt"], kind="mergesort").reset_index(drop=True)

    # R3: volume per cell
    diff = kpi.groupby("cell_id", sort=False)["dl_bytes_total"].diff()
    is_restart = diff < 0
    volume = diff.copy()
    volume[diff.isna()] = 0.0
    volume[is_restart] = kpi.loc[is_restart, "dl_bytes_total"].astype("float64")

    # R7: PRB scaled by vendor (CHARLIE * 100), ignore NaN
    kpi = kpi.merge(cells, on="cell_id", how="left")
    prb = kpi["prb_util"].astype("float64").copy()
    prb[kpi["vendor"] == "CHARLIE"] *= 100.0

    a1_rows = int(len(kpi))
    total_bytes = float(volume.sum())
    a2_gb_exact = total_bytes / 1e9
    a2_gb_2dp = f"{a2_gb_exact:.2f}"
    a4_prb_exact = float(prb.mean(skipna=True))
    a4_prb_2dp = f"{a4_prb_exact:.2f}"
    restarts = int(is_restart.sum())

    print("=== PANDAS ORACLE ===")
    print(f"A1 (row count)          : {a1_rows}")
    print(f"A2 (volume / 1e9, 2dp)  : {a2_gb_2dp} (exact bytes={total_bytes:.0f}, exact /1e9={a2_gb_exact:.12f})")
    print(f"A4 (mean PRB, 2dp)      : {a4_prb_2dp} (exact={a4_prb_exact:.12f})")
    print(f"Restarts                : {restarts}")
    print(
        "ORACLE_JSON="
        + json.dumps(
            {
                "a1": a1_rows,
                "a2_2dp": a2_gb_2dp,
                "a2_exact": a2_gb_exact,
                "total_bytes": total_bytes,
                "a4_2dp": a4_prb_2dp,
                "a4_exact": a4_prb_exact,
                "restarts": restarts,
            }
        )
    )


if __name__ == "__main__":
    main()
