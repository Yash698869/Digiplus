import json
from pathlib import Path
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
KPI_PATH = ROOT / "data" / "kpi_5min.csv"
CELLS_PATH = ROOT / "data" / "cells.csv"
MAINT_PATH = ROOT / "data" / "maintenance.csv"


def compute_a3(kpi: pd.DataFrame, maint: pd.DataFrame):
    downs = kpi[kpi["avail_sec"] == 0][["cell_id", "site_id", "ts_dt"]].copy()
    gap = downs.groupby("cell_id")["ts_dt"].diff()
    downs["run_id"] = (gap != pd.Timedelta(minutes=5)).groupby(downs["cell_id"]).cumsum()

    runs = (
        downs.groupby(["cell_id", "site_id", "run_id"], as_index=False)
        .agg(start=("ts_dt", "min"), last=("ts_dt", "max"), count=("ts_dt", "size"))
    )
    runs = runs[runs["count"] >= 2].copy()
    runs["end"] = runs["last"] + pd.Timedelta(minutes=5)

    # Merge overlapping spans per site (strict overlap: next.start < cur.end)
    merged = []
    for site_id, grp in runs.sort_values(["site_id", "start", "end"]).groupby("site_id"):
        cur_start = None
        cur_end = None
        for row in grp.itertuples(index=False):
            if cur_start is None:
                cur_start, cur_end = row.start, row.end
            elif row.start < cur_end:
                if row.end > cur_end:
                    cur_end = row.end
            else:
                merged.append((site_id, cur_start, cur_end))
                cur_start, cur_end = row.start, row.end
        if cur_start is not None:
            merged.append((site_id, cur_start, cur_end))

    # Parse maintenance windows from IST (UTC+05:30) to UTC
    m = maint.copy()
    ist_offset = pd.Timedelta(hours=5, minutes=30)
    m["win_start"] = (
        pd.to_datetime(m["start_ist"], format="%Y-%m-%d %H:%M") - ist_offset
    ).dt.tz_localize("UTC")
    m["win_end"] = (
        pd.to_datetime(m["end_ist"], format="%Y-%m-%d %H:%M") - ist_offset
    ).dt.tz_localize("UTC")

    planned = 0
    unplanned = 0
    for site_id, inc_start, inc_end in merged:
        site_wins = m[m["site_id"] == site_id]
        is_planned = bool(
            ((site_wins["win_start"] <= inc_start) & (inc_end <= site_wins["win_end"])).any()
        )
        if is_planned:
            planned += 1
        else:
            unplanned += 1

    return {"total": len(merged), "planned": planned, "unplanned": unplanned}


def compute_a5(kpi: pd.DataFrame):
    # Network median volume per interval
    net_med = kpi.groupby("ts_dt")["volume"].median()
    peak_med = net_med.max()
    busy_ts = set(net_med[net_med > 0.5 * peak_med].index)

    # Non-decommissioned cells during busy intervals
    busy = kpi[(kpi["status"] == "active") & (kpi["ts_dt"].isin(busy_ts))].copy()
    busy["cluster_med"] = busy.groupby(["cluster", "ts_dt"])["volume"].transform("median")
    busy["peer_ratio"] = busy["volume"] / busy["cluster_med"].replace(0, pd.NA)
    busy["day"] = busy["ts_dt"].dt.date
    busy["tod"] = busy["ts_dt"].dt.strftime("%H:%M:%S")

    days = sorted(busy["day"].unique())
    day1, day2 = days[0], days[1]

    d1_lookup = busy[busy["day"] == day1].set_index(["cell_id", "tod"])["peer_ratio"]
    d2 = busy[busy["day"] == day2].sort_values(["cell_id", "ts_dt"]).copy()

    suspects = []
    near_misses = []

    for cell_id, grp in d2.groupby("cell_id", sort=False):
        silent_mask = (grp["volume"] == 0) & (grp["avail_sec"] == 300)
        ts_vals = grp["ts_dt"].tolist()
        sil_vals = silent_mask.tolist()
        tod_vals = grp["tod"].tolist()

        best_len = 0
        best_start_idx = -1
        best_end_idx = -1
        cur_len = 0
        cur_start_idx = -1
        prev_ts = None

        for idx, (ts_val, is_sil) in enumerate(zip(ts_vals, sil_vals)):
            consecutive_5m = prev_ts is not None and (ts_val - prev_ts) == pd.Timedelta(minutes=5)
            if is_sil:
                if cur_len > 0 and consecutive_5m:
                    cur_len += 1
                else:
                    cur_len = 1
                    cur_start_idx = idx
                if cur_len > best_len:
                    best_len = cur_len
                    best_start_idx = cur_start_idx
                    best_end_idx = idx
            else:
                cur_len = 0
            prev_ts = ts_val

        if best_len >= 12:
            win_tods = tod_vals[best_start_idx : best_end_idx + 1]
            d1_ratios = [
                float(d1_lookup.loc[(cell_id, t)])
                for t in win_tods
                if (cell_id, t) in d1_lookup.index and pd.notna(d1_lookup.loc[(cell_id, t)])
            ]
            d1_mean_ratio = sum(d1_ratios) / len(d1_ratios) if d1_ratios else 0.0
            win_str = (
                f"{ts_vals[best_start_idx].strftime('%H:%M')}.."
                f"{(ts_vals[best_end_idx] + pd.Timedelta(minutes=5)).strftime('%H:%M')}"
            )
            entry = {
                "cell_id": cell_id,
                "run_len": best_len,
                "window_utc": win_str,
                "d1_mean_peer_ratio": round(d1_mean_ratio, 4),
            }
            if d1_mean_ratio >= 0.05:
                suspects.append(entry)
            else:
                near_misses.append(entry)
        elif best_len >= 3:
            near_misses.append(
                {
                    "cell_id": cell_id,
                    "run_len": best_len,
                    "window_utc": "-",
                    "d1_mean_peer_ratio": None,
                }
            )

    suspects.sort(key=lambda x: (-x["run_len"], x["cell_id"]))
    near_misses.sort(key=lambda x: (-x["run_len"], x["cell_id"]))
    return suspects, near_misses


def main():
    kpi = pd.read_csv(KPI_PATH)
    cells = pd.read_csv(CELLS_PATH, usecols=["cell_id", "site_id", "cluster", "vendor", "status"])
    maint = pd.read_csv(MAINT_PATH)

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
    kpi["volume"] = volume

    # Join cell metadata
    kpi = kpi.merge(cells, on="cell_id", how="left")

    # R7: PRB scaled by vendor (CHARLIE * 100), ignore NaN
    prb = kpi["prb_util"].astype("float64").copy()
    prb[kpi["vendor"] == "CHARLIE"] *= 100.0

    a1_rows = int(len(kpi))
    total_bytes = float(volume.sum())
    a2_gb_exact = total_bytes / 1e9
    a2_gb_2dp = f"{a2_gb_exact:.2f}"
    a4_prb_exact = float(prb.mean(skipna=True))
    a4_prb_2dp = f"{a4_prb_exact:.2f}"
    restarts = int(is_restart.sum())

    a3 = compute_a3(kpi, maint)
    a5_suspects, a5_near_misses = compute_a5(kpi)
    a5_ids = sorted(s["cell_id"] for s in a5_suspects)

    print("=== PANDAS ORACLE ===")
    print(f"A1 (row count)          : {a1_rows}")
    print(f"A2 (volume / 1e9, 2dp)  : {a2_gb_2dp} (exact bytes={total_bytes:.0f}, exact /1e9={a2_gb_exact:.12f})")
    print(f"A3 (incidents)          : total={a3['total']}, planned={a3['planned']}, unplanned={a3['unplanned']}")
    print(f"A4 (mean PRB, 2dp)      : {a4_prb_2dp} (exact={a4_prb_exact:.12f})")
    print(f"Restarts                : {restarts}")
    print(f"A5 suspects ({len(a5_suspects)})         : {a5_ids}")
    for s in a5_suspects:
        print(f"  - {s['cell_id']}: run={s['run_len']} ({s['window_utc']} UTC), d1_peer_ratio={s['d1_mean_peer_ratio']}")
    print(f"A5 near-misses ({len(a5_near_misses)})      :")
    for nm in a5_near_misses:
        print(f"  - {nm['cell_id']}: run={nm['run_len']} ({nm['window_utc']} UTC), d1_peer_ratio={nm['d1_mean_peer_ratio']}")

    print(
        "ORACLE_JSON="
        + json.dumps(
            {
                "a1": a1_rows,
                "a2_2dp": a2_gb_2dp,
                "a2_exact": a2_gb_exact,
                "total_bytes": total_bytes,
                "a3_total": a3["total"],
                "a3_planned": a3["planned"],
                "a3": a3["unplanned"],
                "a4_2dp": a4_prb_2dp,
                "a4_exact": a4_prb_exact,
                "restarts": restarts,
                "a5": a5_ids,
                "a5_suspects": a5_suspects,
                "a5_near_misses": a5_near_misses,
            }
        )
    )


if __name__ == "__main__":
    main()
